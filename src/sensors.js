'use strict';
/**
 * Sensor feed.
 *
 * Providers are pluggable and independently fallible - a provider that cannot
 * read returns nulls rather than throwing, so one missing source never blanks
 * the whole panel.
 *
 * Currently available with no extra install:
 *   - GPU  : nvidia-smi (temperature, load, memory, power)
 *   - CPU  : per-core usage from os.cpus() deltas
 *   - RAM  : os.totalmem/freemem
 *
 * CPU TEMPERATURE needs ring-0 access, and Windows exposes no usable userland
 * source (MSAcpi_ThermalZoneTemperature reports "Not supported";
 * Win32_TemperatureProbe has no instances). It is read from LibreHardwareMonitor
 * over loopback instead - see lhm.js. That is entirely optional: with LHM not
 * running, cpu.tempC is null and themes render a placeholder.
 *
 * This app itself loads no kernel driver and requires no elevation.
 */

const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { LibreHardwareMonitor } = require('./lhm');
const { SLOTS, autoSensor, applySelections } = require('./sensor-select');

const NVIDIA_SMI = 'nvidia-smi';
const NVIDIA_FIELDS = [
  'name',
  'temperature.gpu',
  'utilization.gpu',
  'memory.used',
  'memory.total',
  'power.draw',
];

/** Snapshot of cumulative CPU times, for delta-based usage. */
function cpuTimes() {
  return os.cpus().map((c) => {
    const t = c.times;
    return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq };
  });
}

const run = (cmd, args, timeout = 5000) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout)
    );
  });

class Sensors {
  constructor(options = {}) {
    this._lastCpu = cpuTimes();
    this._gpuMissing = false;
    // Optional: supplies CPU temperature when the user runs it. Absent is fine.
    this.lhm = new LibreHardwareMonitor(options.lhm || {});
    /** Every sensor from the last read, for the picker. */
    this.catalogue = [];
    /** The last reading before any manual choice, i.e. what automatic gives. */
    this.automatic = null;
  }

  /** CPU usage percentage since the previous call. */
  readCpu() {
    const now = cpuTimes();
    const prev = this._lastCpu;
    this._lastCpu = now;

    let idleDelta = 0;
    let totalDelta = 0;
    for (let i = 0; i < now.length && i < prev.length; i++) {
      idleDelta += now[i].idle - prev[i].idle;
      totalDelta += now[i].total - prev[i].total;
    }

    const usage = totalDelta > 0 ? (1 - idleDelta / totalDelta) * 100 : 0;
    const cpus = os.cpus();
    return {
      model: cpus[0] ? cpus[0].model.trim() : 'CPU',
      cores: cpus.length,
      usagePct: Math.max(0, Math.min(100, usage)),
      tempC: null, // see module header
    };
  }

  /** GPU stats via nvidia-smi. Returns nulls if unavailable. */
  async readGpu() {
    if (this._gpuMissing) return null;

    const out = await run(NVIDIA_SMI, [
      `--query-gpu=${NVIDIA_FIELDS.join(',')}`,
      '--format=csv,noheader,nounits',
    ]);
    if (!out) {
      // Absent or failing - stop retrying every tick.
      this._gpuMissing = true;
      return null;
    }

    const line = out.trim().split(/\r?\n/)[0];
    if (!line) return null;
    const [name, temp, util, memUsed, memTotal, power] = line
      .split(',')
      .map((s) => s.trim());

    const num = (v) => {
      const n = Number.parseFloat(v);
      return Number.isFinite(n) ? n : null;
    };

    return {
      name,
      tempC: num(temp),
      usagePct: num(util),
      memUsedMB: num(memUsed),
      memTotalMB: num(memTotal),
      powerW: num(power),
    };
  }

  /**
   * System drive usage. statfsSync avoids shelling out, so this is cheap
   * enough to poll every tick.
   */
  readDisk(mount = process.env.SystemDrive ? `${process.env.SystemDrive}\\` : 'C:\\') {
    try {
      const s = fs.statfsSync(mount);
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      if (!Number.isFinite(total) || total <= 0) return null;
      return {
        mount,
        totalGB: total / 1024 ** 3,
        usedGB: (total - free) / 1024 ** 3,
        freeGB: free / 1024 ** 3,
        usagePct: ((total - free) / total) * 100,
      };
    } catch {
      return null; // one dead source must never blank the panel
    }
  }

  readMemory() {
    const total = os.totalmem();
    const free = os.freemem();
    return {
      totalGB: total / 1024 ** 3,
      usedGB: (total - free) / 1024 ** 3,
      freeGB: free / 1024 ** 3,
      usagePct: ((total - free) / total) * 100,
    };
  }

  /** The picker's view: every sensor, and what automatic mode uses now. */
  describe() {
    const base = this.automatic;
    const own = (name, value, unit) => value != null && { name, value, unit };
    // The OS and nvidia-smi lead where they exist; LHM fills the rest.
    const builtIn = base
      ? {
          cpuLoad: own('Windows', base.cpu.usagePct, '%'),
          ramLoad: own('Windows', base.memory.usagePct, '%'),
        }
      : {};
    if (base && base.gpu && !this._gpuMissing) {
      builtIn.gpuTemp = own('nvidia-smi', base.gpu.tempC, '°C');
      builtIn.gpuLoad = own('nvidia-smi', base.gpu.usagePct, '%');
      builtIn.gpuPower = own('nvidia-smi', base.gpu.powerW, 'W');
    }

    const automatic = {};
    for (const { id } of SLOTS) {
      if (builtIn[id]) {
        automatic[id] = builtIn[id];
        continue;
      }
      const hit = autoSensor(id, this.catalogue);
      if (hit) {
        const { hardwareName, name, value, unit } = hit;
        automatic[id] = { name: `${hardwareName} › ${name}`, value, unit };
      }
    }
    return { slots: SLOTS, sensors: this.catalogue, automatic };
  }

  /**
   * One full reading. Never throws.
   * @param choices settings.sensorSources: { slotId: sensorKey | '' }
   */
  async read(choices = {}) {
    const [gpu, lhm] = await Promise.all([this.readGpu(), this.lhm.read()]);
    this.catalogue = lhm.sensors;

    const cpu = this.readCpu();
    cpu.clockMHz = null;

    const raw = {
      time: new Date(),
      cpu,
      gpu,
      memory: this.readMemory(),
      disk: this.readDisk(),
      network: lhm.network || { downKBs: null, upKBs: null },
      /** Seconds since boot. Free from the OS; no provider needed. */
      uptimeSec: os.uptime(),
      lhmAvailable: lhm.available,
    };
    this.automatic = applySelections(raw, lhm.sensors);
    return applySelections(raw, lhm.sensors, choices);
  }
}

module.exports = { Sensors };
