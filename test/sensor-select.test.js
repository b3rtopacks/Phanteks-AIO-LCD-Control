'use strict';
// Software only: no network, USB or HID.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SLOTS, listSensors, autoSensor, applySelections } = require('../src/sensor-select');
const { Settings, DEFAULTS, PRESET_KEYS } = require('../src/settings');

const sensor = (SensorId, Type, Text, Value) => ({ SensorId, Type, Text, Value, Children: [] });
const hardware = (HardwareId, Text, ...Children) => ({ HardwareId, Text, Children });
const tree = (...Children) => ({ Text: 'Sensor', Children });

// Shaped like the tree from a B650 board with a 9800X3D and an RTX 4090.
const board = hardware(
  '/lpc/nct6799d/0', 'Nuvoton NCT6799D',
  sensor('/lpc/nct6799d/0/temperature/3', 'Temperature', 'CPU Package', '81.0 °C'),
  sensor('/lpc/nct6799d/0/temperature/22', 'Temperature', 'CPU', '41.0 °C'),
  sensor('/lpc/nct6799d/0/fan/1', 'Fan', 'CPU Fan', '0 RPM'),
  sensor('/lpc/nct6799d/0/fan/0', 'Fan', 'Chassis Fan #1', '845 RPM'),
  sensor('/lpc/nct6799d/0/fan/2', 'Fan', 'Chassis Fan #2', '850 RPM')
);
const amd = hardware(
  '/amdcpu/0', 'AMD Ryzen 7 9800X3D',
  sensor('/amdcpu/0/temperature/3', 'Temperature', 'CCD1 (Tdie)', '45.5 °C'),
  sensor('/amdcpu/0/temperature/2', 'Temperature', 'Core (Tctl/Tdie)', '51.9 °C'),
  sensor('/amdcpu/0/clock/1', 'Clock', 'Core #1', '5225.0 MHz')
);
const gpu = hardware(
  '/gpu-nvidia/0', 'NVIDIA GeForce RTX 4090',
  sensor('/gpu-nvidia/0/temperature/0', 'Temperature', 'GPU Core', '38.0 °C'),
  sensor('/gpu-nvidia/0/clock/0', 'Clock', 'GPU Core', '8000.0 MHz'),
  sensor('/gpu-nvidia/0/load/3', 'Load', 'GPU Memory', '13.3 %'),
  sensor('/gpu-nvidia/0/load/3', 'Load', 'GPU Bus', '0.0 %')
);
const intel = hardware(
  '/intelcpu/0', 'Intel Core i7',
  sensor('/intelcpu/0/temperature/0', 'Temperature', 'Core Max', '70.0 °C'),
  sensor('/intelcpu/0/temperature/9', 'Temperature', 'CPU Package', '64.0 °C')
);

const full = listSensors(tree(board, amd, gpu));
const reading = () => ({
  cpu: { usagePct: 12, tempC: null, clockMHz: null },
  gpu: { name: 'RTX', tempC: 39, usagePct: 20, powerW: 90 },
  memory: { usagePct: 50, usedGB: 16, totalGB: 32 },
});

test('every sensor gets a unique key, even where LHM repeats an id', () => {
  const keys = full.map((s) => s.key);
  assert.strictEqual(new Set(keys).size, keys.length);
  assert.ok(keys.includes('/gpu-nvidia/0/load/3|GPU Memory'));
  assert.ok(keys.includes('/amdcpu/0/temperature/2'));
});

test('AMD: the processor sensor beats the motherboard "CPU Package"', () => {
  assert.strictEqual(autoSensor('cpuTemp', full).key, '/amdcpu/0/temperature/2');
});

test('Intel: CPU Package on the processor', () => {
  const s = listSensors(tree(board, intel));
  assert.strictEqual(autoSensor('cpuTemp', s).key, '/intelcpu/0/temperature/9');
});

test('the motherboard is only a fallback', () => {
  assert.strictEqual(
    autoSensor('cpuTemp', listSensors(tree(board))).key,
    '/lpc/nct6799d/0/temperature/3'
  );
  assert.strictEqual(autoSensor('cpuTemp', listSensors(tree(gpu))), null);
});

test('CPU clock never comes from the GPU', () => {
  assert.strictEqual(applySelections(reading(), full).cpu.clockMHz, 5225);
});

test('automatic fans skip empty headers', () => {
  const out = applySelections(reading(), full);
  assert.strictEqual(out.custom.fan1.name, 'Chassis Fan #1');
  assert.strictEqual(out.custom.fan2.name, 'Chassis Fan #2');
});

test('automatic keeps the OS and nvidia-smi figures', () => {
  const out = applySelections(reading(), full);
  assert.strictEqual(out.cpu.usagePct, 12);
  assert.strictEqual(out.gpu.tempC, 39);
  assert.strictEqual(out.memory.usagePct, 50);
});

test('without nvidia-smi the GPU figures come from LHM', () => {
  const out = applySelections({ ...reading(), gpu: null }, full);
  assert.strictEqual(out.gpu.tempC, 38);
  assert.strictEqual(out.gpu.name, 'NVIDIA GeForce RTX 4090');
  assert.strictEqual(applySelections({ ...reading(), gpu: null }, []).gpu, null);
});

test('a manual choice overrides automatic and does not mutate the input', () => {
  const input = reading();
  const out = applySelections(input, full, {
    cpuTemp: '/lpc/nct6799d/0/temperature/3',
    custom1: '/amdcpu/0/temperature/3',
  });
  assert.strictEqual(out.cpu.tempC, 81);
  assert.strictEqual(out.custom.custom1.value, 45.5);
  assert.strictEqual(input.cpu.tempC, null);
});

test('a missing chosen sensor reads null, never a substitute', () => {
  const out = applySelections(reading(), full, {
    cpuTemp: '/gone', gpuTemp: '/gone', ramLoad: '/gone', fan1: '/gone',
  });
  assert.strictEqual(out.cpu.tempC, null);
  assert.strictEqual(out.gpu.tempC, null);
  assert.strictEqual(out.memory.usagePct, null);
  assert.strictEqual(out.custom.fan1.value, null);
});

test('LHM not running leaves OS figures and nulls, without throwing', () => {
  const out = applySelections(reading(), [], { custom2: '' });
  assert.strictEqual(out.cpu.tempC, null);
  assert.strictEqual(out.cpu.usagePct, 12);
  assert.deepStrictEqual(out.custom, {});
});

test('unreadable values, Fahrenheit and markup are handled', () => {
  const s = listSensors(tree(hardware(
    '/x/0', '<b>x</b>',
    sensor('/x/0/temperature/0', 'Temperature', 'a', '212.0 °F'),
    sensor('/x/0/temperature/1', 'Temperature', 'b', '-'),
    sensor('/x/0/temperature/2', 'Temperature', 'c', '999.0 °C')
  )));
  assert.strictEqual(s[0].value, 100);
  assert.deepStrictEqual([s[1].value, s[2].value], [null, null]);
  assert.strictEqual(s[0].hardwareName, 'bx/b');
});

test('every slot has a persisted default of automatic', () => {
  assert.deepStrictEqual(Object.keys(DEFAULTS.sensorSources), SLOTS.map((s) => s.id));
  assert.ok(Object.values(DEFAULTS.sensorSources).every((v) => v === ''));
  assert.ok(!PRESET_KEYS.includes('sensorSources'));
});

test('selections survive a restart and leave other settings alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-sensors-'));
  try {
    // A settings file from before this feature.
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme: 'split', units: 'F' }));
    const first = new Settings(dir);
    first.load();
    assert.strictEqual(first.values.sensorSources.cpuTemp, '');
    first.update({
      sensorSources: { ...first.values.sensorSources, cpuTemp: '/amdcpu/0/temperature/3' },
    });
    first.update({ brightness: 60 });

    const second = new Settings(dir);
    second.load();
    assert.strictEqual(second.values.sensorSources.cpuTemp, '/amdcpu/0/temperature/3');
    assert.strictEqual(second.values.theme, 'split');
    assert.strictEqual(second.values.units, 'F');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fan and custom widgets draw the chosen sensor, or a dash', () => {
  const window = {};
  const source = fs.readFileSync(path.join(__dirname, '../themes/_shared/widget-defs.js'), 'utf8');
  new Function('window', source)(window);
  const build = (id, custom, units = 'C') =>
    window.WidgetDefs.get(id).build({ sensors: { custom }, settings: { units } });

  const fan = build('fan1', { fan1: { name: 'CPU Fan', type: 'Fan', value: 845.4, unit: 'RPM' } });
  assert.deepStrictEqual([fan.label, fan.value, fan.unit], ['CPU Fan', '845', 'RPM']);
  const hot = { name: 'CCD1', type: 'Temperature', value: 50, unit: '°C' };
  assert.strictEqual(build('custom1', { custom1: hot }, 'F').value, '122');
  assert.strictEqual(build('fan2', { fan2: { name: 'Unavailable', value: null } }).value, '--');
  assert.strictEqual(build('custom2', {}), null);
});
