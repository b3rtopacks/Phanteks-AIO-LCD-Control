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
 * CPU TEMPERATURE is not available. Windows exposes no usable source on this
 * machine (MSAcpi_ThermalZoneTemperature reports "Not supported", and
 * Win32_TemperatureProbe has no instances). Reading it needs a kernel-level
 * helper such as LibreHardwareMonitor, which also wants admin rights. Until
 * one is wired up, cpu.tempC stays null and themes should render a placeholder.
 */

const os = require('os');
const { execFile } = require('child_process');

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
  constructor() {
    this._lastCpu = cpuTimes();
    this._gpuMissing = false;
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

  readMemory() {
    const total = os.totalmem();
    const free = os.freemem();
    return {
      totalGB: total / 1024 ** 3,
      usedGB: (total - free) / 1024 ** 3,
      usagePct: ((total - free) / total) * 100,
    };
  }

  /** One full reading. Never throws. */
  async read() {
    const [gpu] = await Promise.all([this.readGpu()]);
    return {
      time: new Date(),
      cpu: this.readCpu(),
      gpu,
      memory: this.readMemory(),
    };
  }
}

module.exports = { Sensors };
