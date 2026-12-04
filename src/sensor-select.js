'use strict';
/**
 * Which hardware sensor feeds which readout.
 *
 * Pure functions over LibreHardwareMonitor's tree: no sockets, no Electron.
 *
 * Sensors are identified by LHM's SensorId ('/amdcpu/0/temperature/2'), never
 * by display name alone - a motherboard chip and the processor can both publish
 * something called "CPU Package" and mean different measurements.
 */

/** A slot is one value the user can point at a sensor. '' means automatic. */
const SLOTS = [
  { id: 'cpuTemp', label: 'CPU temperature', types: ['Temperature'] },
  { id: 'cpuLoad', label: 'CPU load', types: ['Load'] },
  { id: 'cpuClock', label: 'CPU clock', types: ['Clock'] },
  { id: 'gpuTemp', label: 'GPU temperature', types: ['Temperature'] },
  { id: 'gpuLoad', label: 'GPU load', types: ['Load'] },
  { id: 'gpuPower', label: 'GPU power', types: ['Power'] },
  { id: 'ramLoad', label: 'Memory usage', types: ['Load'] },
  { id: 'fan1', label: 'Fan speed 1', types: ['Fan'] },
  { id: 'fan2', label: 'Fan speed 2', types: ['Fan'] },
  { id: 'custom1', label: 'Custom sensor 1', types: null },
  { id: 'custom2', label: 'Custom sensor 2', types: null },
];

/** Where each overriding slot lands in the reading that themes consume. */
const TARGETS = {
  cpuTemp: ['cpu', 'tempC'],
  cpuLoad: ['cpu', 'usagePct'],
  cpuClock: ['cpu', 'clockMHz'],
  gpuTemp: ['gpu', 'tempC'],
  gpuLoad: ['gpu', 'usagePct'],
  gpuPower: ['gpu', 'powerW'],
  ramLoad: ['memory', 'usagePct'],
};

/** Slots with no field of their own; published under reading.custom. */
const EXTRA = ['fan1', 'fan2', 'custom1', 'custom2'];

// Names reach theme pages that build markup, and they arrive over a socket.
const clean = (text) => String(text).replace(/[<>&"']/g, '').slice(0, 80);

function parseReading(text, type) {
  if (typeof text !== 'string') return null;
  const m = text.match(/^\s*(-?\d+(?:[.,]\d+)?)\s*(.*)$/);
  if (!m) return null;
  let value = Number.parseFloat(m[1].replace(',', '.'));
  let unit = clean(m[2].trim());
  if (!Number.isFinite(value)) return null;
  if (type === 'Temperature') {
    // LHM can be set to Fahrenheit; everything downstream expects Celsius.
    if (unit === '°F') {
      value = ((value - 32) * 5) / 9;
      unit = '°C';
    }
    if (value <= -50 || value >= 150) return null;
  }
  return { value, unit };
}

/** Flatten LHM's tree into one entry per sensor. */
function listSensors(tree) {
  const out = [];
  (function walk(node, hardware, depth) {
    if (!node || typeof node !== 'object' || depth > 12) return;
    if (typeof node.HardwareId === 'string') {
      hardware = { id: node.HardwareId, name: clean(node.Text) };
    }
    if (typeof node.SensorId === 'string' && typeof node.Type === 'string') {
      const reading = parseReading(node.Value, node.Type);
      out.push({
        key: node.SensorId,
        hardwareId: hardware ? hardware.id : '',
        hardwareName: hardware ? hardware.name : '',
        name: clean(node.Text),
        type: clean(node.Type),
        value: reading ? reading.value : null,
        unit: reading ? reading.unit : '',
      });
    }
    if (Array.isArray(node.Children)) {
      for (const child of node.Children) walk(child, hardware, depth + 1);
    }
  })(tree, null, 0);

  // LHM has been seen to give two sensors the same id (an RTX 4090's
  // "GPU Memory" and "GPU Bus" loads), so those carry the name as well.
  const seen = new Map();
  for (const s of out) seen.set(s.key, (seen.get(s.key) || 0) + 1);
  for (const s of out) if (seen.get(s.key) > 1) s.key = `${s.key}|${s.name}`;
  return out;
}

/** First sensor of `type` on matching hardware, trying names best first. */
function first(sensors, hardware, type, names) {
  const pool = sensors.filter(
    (s) => s.type === type && s.value !== null && hardware.test(s.hardwareId)
  );
  for (const name of names) {
    const hit = pool.find((s) => name.test(s.name));
    if (hit) return hit;
  }
  return null;
}

const AMD_CPU = /^\/amdcpu\//;
const INTEL_CPU = /^\/intelcpu\//;
const ANY_CPU = /^\/(amd|intel)cpu\//;
const BOARD = /^\/(lpc|motherboard)(\/|$)/;
const GPUS = [/^\/gpu-nvidia\//, /^\/gpu-amd\//, /^\/gpu-intel/];

function autoCpuTemp(sensors) {
  return (
    first(sensors, AMD_CPU, 'Temperature', [
      /^core \(tctl\/tdie\)$/i,
      /^core \(tdie\)$/i,
      /^core \(tctl\)$/i,
      /^cpu die \(average\)$/i,
      /^ccds average \(tdie\)$/i,
      /^ccd1 \(tdie\)$/i,
    ]) ||
    first(sensors, INTEL_CPU, 'Temperature', [/^cpu package$/i, /^core average$/i, /^core max$/i]) ||
    // Only when the processor publishes nothing: the board's own idea of it.
    first(sensors, BOARD, 'Temperature', [/^cpu package$/i, /^cpu$/i, /^cpu core$/i])
  );
}

/** Highest core clock on the processor itself - never the GPU's "GPU Core". */
function autoCpuClock(sensors) {
  const clocks = sensors.filter(
    (s) =>
      s.type === 'Clock' && ANY_CPU.test(s.hardwareId) && /core #\d+$/i.test(s.name) &&
      s.value > 200 && s.value < 10000
  );
  return clocks.sort((a, b) => b.value - a.value)[0] || null;
}

/** A discrete card is preferred over integrated graphics. */
function autoGpu(sensors, type, names) {
  for (const hardware of GPUS) {
    const hit = first(sensors, hardware, type, names);
    if (hit) return hit;
  }
  return null;
}

/** A spinning fan beats an empty header reporting 0 RPM. */
function autoFan(sensors, index) {
  const fans = sensors.filter((s) => s.type === 'Fan' && s.value !== null);
  const spinning = fans.filter((s) => s.value > 0);
  return (spinning.length ? spinning : fans)[index] || null;
}

/**
 * The sensor automatic mode would use for a slot, or null where automatic
 * means something other than an LHM sensor (OS figures, nvidia-smi).
 */
function autoSensor(slot, sensors) {
  switch (slot) {
    case 'cpuTemp': return autoCpuTemp(sensors);
    case 'cpuClock': return autoCpuClock(sensors);
    case 'gpuTemp': return autoGpu(sensors, 'Temperature', [/^gpu core$/i, /^gpu/i]);
    case 'gpuLoad': return autoGpu(sensors, 'Load', [/^gpu core$/i, /^d3d 3d$/i]);
    case 'gpuPower': return autoGpu(sensors, 'Power', [/^gpu package$/i, /^gpu/i]);
    case 'fan1': return autoFan(sensors, 0);
    case 'fan2': return autoFan(sensors, 1);
    default: return null;
  }
}

/**
 * Lay the user's choices over a reading.
 *
 * A manual choice that is missing reads null. It is never swapped for another
 * sensor: a plausible number from the wrong source is worse than a dash.
 *
 * @param reading  { cpu, gpu, memory, ... } with the OS / nvidia-smi figures
 * @param sensors  output of listSensors()
 * @param choices  { slotId: sensorKey | '' }
 */
function applySelections(reading, sensors, choices = {}) {
  const byKey = new Map(sensors.map((s) => [s.key, s]));
  const out = {
    ...reading,
    cpu: { ...reading.cpu },
    gpu: reading.gpu ? { ...reading.gpu } : null,
    memory: { ...reading.memory },
    custom: {},
  };
  // With no nvidia-smi, automatic GPU figures come from LHM instead.
  const gpuFromLhm = !reading.gpu;

  const ensureGpu = (sensor) => {
    if (!out.gpu) {
      out.gpu = {
        name: sensor ? sensor.hardwareName : 'GPU',
        tempC: null, usagePct: null, powerW: null, memUsedMB: null, memTotalMB: null,
      };
    }
  };

  for (const [slot, [group, field]] of Object.entries(TARGETS)) {
    const key = choices[slot];
    if (key) {
      const sensor = byKey.get(key) || null;
      if (group === 'gpu') ensureGpu(sensor);
      out[group][field] = sensor ? sensor.value : null;
      continue;
    }
    const automatic =
      slot === 'cpuTemp' || slot === 'cpuClock' || (group === 'gpu' && gpuFromLhm);
    if (!automatic) continue;
    const sensor = autoSensor(slot, sensors);
    if (group === 'gpu') {
      if (!sensor) continue;
      ensureGpu(sensor);
    }
    out[group][field] = sensor ? sensor.value : null;
  }

  for (const slot of EXTRA) {
    const key = choices[slot];
    const sensor = key ? byKey.get(key) : autoSensor(slot, sensors);
    if (sensor) {
      const { name, type, value, unit } = sensor;
      out.custom[slot] = { name, type, value, unit };
    } else if (key) {
      out.custom[slot] = { name: 'Unavailable', type: '', value: null, unit: '' };
    }
  }

  return out;
}

module.exports = { SLOTS, listSensors, autoSensor, applySelections };
