'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../themes/_shared/dashboard-model');
const D = require('../themes/_shared/dashboard-data');
const { gaugeExample } = require('../themes/_shared/dashboard-examples');
const { listSensors, applySelections } = require('../src/sensor-select');

// A 1x1 PNG.
const PNG = {
  name: 'dot.png', width: 1, height: 1,
  data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
};
const close = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

const sensor = (SensorId, Type, Text, Value) => ({ SensorId, Type, Text, Value, Children: [] });
const hardware = (HardwareId, Text, ...Children) => ({ HardwareId, Text, Children });
const catalogue = listSensors({ Children: [
  hardware('/lpc/nct6799d/0', 'Nuvoton',
    sensor('/lpc/nct6799d/0/temperature/3', 'Temperature', 'CPU Package', '81.0 °C')),
  hardware('/amdcpu/0', 'AMD Ryzen 7 9800X3D',
    sensor('/amdcpu/0/temperature/2', 'Temperature', 'Core (Tctl/Tdie)', '52.4 °C')),
] });
const base = {
  cpu: { usagePct: 12, tempC: null, clockMHz: null },
  gpu: null,
  memory: { usagePct: 40 },
};
const feedFor = (choices) => ({
  reading: applySelections(base, catalogue, choices), sensors: catalogue,
});

test('every preset builds a valid element with its own sensor binding', () => {
  let d = M.createDashboard();
  for (const preset of M.PRESETS) {
    const added = M.addPreset(d, preset.id);
    assert.ok(added.id, preset.id);
    d = added.dashboard;
  }
  assert.ok(M.validate(JSON.parse(JSON.stringify(d))).ok);
  const gauges = d.layers.filter((l) => l.type === 'gauge');
  const next = M.updateLayer(d, gauges[0].id, { props: { sensor: 'slot:gpuTemp' } });
  assert.strictEqual(M.find(next, gauges[0].id).props.sensor, 'slot:gpuTemp');
  assert.strictEqual(M.find(next, gauges[1].id).props.sensor, 'slot:cpuTemp');
});

test('automatic CPU temperature is Tctl/Tdie, and a sensor can be pinned', () => {
  const feed = feedFor();
  assert.strictEqual(D.resolve('slot:cpuTemp', feed).value, 52.4);
  const pinned = D.resolve('sensor:/lpc/nct6799d/0/temperature/3', feed);
  assert.deepStrictEqual([pinned.value, pinned.label, pinned.unit], [81, 'CPU Package', '°C']);
  const chosen = feedFor({ cpuTemp: '/lpc/nct6799d/0/temperature/3' });
  assert.strictEqual(D.resolve('slot:cpuTemp', chosen).value, 81);
});

test('missing sensors and no feed read as unavailable', () => {
  for (const binding of ['sensor:/gone', 'slot:nothing', 'slot:toString', 'slot:gpuTemp', '', null]) {
    const r = D.resolve(binding, feedFor());
    assert.strictEqual(r.value, null, String(binding));
    assert.deepStrictEqual(D.format(r, 1, 'F'), { value: '--', unit: '' });
  }
  assert.strictEqual(D.resolve('slot:cpuTemp', null).value, null);
});

test('formatting converts temperatures only, with the chosen precision', () => {
  assert.deepStrictEqual(D.format({ value: 50, unit: '°C' }, 1, 'F'), { value: '122.0', unit: '°F' });
  assert.deepStrictEqual(D.format({ value: 50.6, unit: '%' }, 0, 'F'), { value: '51', unit: '%' });
});

test('gauge arithmetic: fraction, sweep and colours', () => {
  assert.strictEqual(D.fraction(60, 20, 100), 0.5);
  assert.deepStrictEqual([D.fraction(-5, 0, 100), D.fraction(500, 0, 100)], [0, 1]);
  assert.deepStrictEqual([D.fraction(null, 0, 100), D.fraction(5, 10, 10)], [0, 0]);
  assert.strictEqual(D.sweepOf(-135, 135), 270);
  assert.strictEqual(D.sweepOf(135, -135), 90);
  assert.deepStrictEqual([D.sweepOf(0, 360), D.sweepOf(45, 45)], [360, 360]);
  assert.strictEqual(D.mix('#000000', '#ff8040', 0.5), '#804020');
  const p = { colorMode: 'temperature', color: 'a', warnAt: 75, warnColor: 'b', hotAt: 90, hotColor: 'c' };
  assert.deepStrictEqual([50, 75, 95, null].map((v) => D.fillColour(p, v)), ['a', 'b', 'c', 'a']);
});

test('the arc is fitted to its box, whatever its angles', () => {
  const ring = D.arcGeometry({ width: 400, height: 400, startAngle: 0, endAngle: 360, thickness: 40, radius: 0 });
  close(ring.r, 180);
  close(ring.cx, 200);
  close(ring.cy, 200);
  const half = D.arcGeometry({ width: 440, height: 240, startAngle: -90, endAngle: 90, thickness: 40, radius: 0 });
  close(half.r, 200);
  close(half.cy, 220);
  const fixed = D.arcGeometry({ width: 400, height: 400, startAngle: 0, endAngle: 360, thickness: 10, radius: 900 });
  assert.strictEqual(fixed.r, 900);
  assert.strictEqual(D.arcPath(0, 0, 10, 0, 360).match(/A /g).length, 4);
});

test('history keeps one bounded series per binding, gaps included', () => {
  const h = new D.History(3);
  const bindings = ['slot:cpuLoad', 'slot:cpuLoad', 'slot:gpuTemp'];
  for (let i = 0; i < 5; i++) h.sample(bindings, feedFor());
  assert.deepStrictEqual(h.last('slot:cpuLoad', 10), [12, 12, 12]);
  assert.deepStrictEqual(h.last('slot:gpuTemp', 2), [null, null]);
  h.sample([], feedFor());
  assert.deepStrictEqual(h.last('slot:cpuLoad', 10), []);
});

test('widget properties are validated', () => {
  const added = M.addPreset(M.createDashboard(), 'circle');
  const set = (props) => M.find(M.updateLayer(added.dashboard, added.id, { props }), added.id).props;
  const p = set({
    sensor: 'javascript:x', showUnit: 'yes', thickness: 5000, cap: 'square',
    colorMode: 'gradient', valueColor: '#ABCDEF', decimals: -2, startAngle: '90',
  });
  assert.strictEqual(p.sensor, 'slot:cpuTemp');
  assert.strictEqual(p.showUnit, true);
  assert.deepStrictEqual([p.thickness, p.cap, p.colorMode], [400, 'round', 'gradient']);
  assert.deepStrictEqual([p.valueColor, p.decimals, p.startAngle], ['#abcdef', 0, 90]);
  assert.strictEqual(set({ sensor: 'sensor:/amdcpu/0/load/0' }).sensor, 'sensor:/amdcpu/0/load/0');
});

test('images keep their original bytes; other content is refused', () => {
  const added = M.addImage(M.createDashboard(), PNG);
  const layer = M.find(added.dashboard, added.id);
  assert.strictEqual(added.dashboard.assets[layer.props.asset].data, PNG.data);
  const bad = [
    { ...PNG, data: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { ...PNG, data: PNG.data.replace('image/png', 'image/jpeg') },
    { ...PNG, data: 'file:///C:/secret.png' },
    { ...PNG, data: 'data:image/png;base64,iVBORw0KGgo")' },
    { ...PNG, width: 0 },
    null,
  ];
  for (const asset of bad) assert.strictEqual(M.checkAsset(asset), null);
  assert.ok(M.checkAsset({ ...PNG, data: 'data:image/webp;base64,UklGRiIAAABXRUJQ' }));
});

test('a large picture is shrunk to the canvas, not resampled', () => {
  const added = M.addImage(M.createDashboard(), { ...PNG, width: 5920, height: 1440 });
  const layer = M.find(added.dashboard, added.id);
  assert.deepStrictEqual([layer.width, layer.height], [1480, 360]);
  assert.strictEqual(added.dashboard.assets[layer.props.asset].width, 5920);
});

test('assets survive a round trip and unused ones are dropped', () => {
  const added = M.addImage(M.createDashboard(), PNG);
  const spare = M.addAsset(added.dashboard, PNG).dashboard;
  const loaded = M.validate(JSON.parse(JSON.stringify(spare))).dashboard;
  assert.deepStrictEqual(Object.keys(loaded.assets), Object.keys(added.dashboard.assets));
});

test('a 2A dashboard without assets still loads', () => {
  const old = M.addLayer(M.createDashboard(), 'text').dashboard;
  delete old.assets;
  const result = M.validate(old);
  assert.ok(result.ok);
  assert.deepStrictEqual(result.dashboard.assets, {});
});

test('the example is a locked background with an editable CPU gauge', () => {
  const d = gaugeExample(M, { ...PNG, width: 1480, height: 720 });
  const [background] = d.layers;
  assert.deepStrictEqual(
    [background.type, background.locked, background.width, background.height],
    ['image', true, 1480, 720]
  );
  const gauge = d.layers.find((l) => l.type === 'gauge');
  assert.strictEqual(gauge.props.sensor, 'slot:cpuTemp');
  assert.ok(!gauge.locked && gauge.x >= 740 && gauge.width >= 500);
  assert.ok(M.validate(d).ok);
});
