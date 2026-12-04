'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../themes/_shared/dashboard-model');

const build = (...types) => {
  let dashboard = M.createDashboard('Test');
  const ids = types.map((type) => {
    const added = M.addLayer(dashboard, type);
    dashboard = added.dashboard;
    return added.id;
  });
  return { dashboard, ids };
};
const order = (d) => d.layers.map((l) => l.id);

test('a new dashboard is versioned, native size and valid', () => {
  const d = M.createDashboard();
  assert.strictEqual(d.schemaVersion, M.SCHEMA_VERSION);
  assert.deepStrictEqual([d.canvas.width, d.canvas.height], [1480, 720]);
  assert.ok(M.validate(d).ok);
});

test('a dashboard survives a JSON round trip unchanged', () => {
  const { dashboard } = build('rect', 'ellipse', 'text');
  const result = M.validate(JSON.parse(JSON.stringify(dashboard)));
  assert.ok(result.ok);
  assert.deepStrictEqual(result.dashboard, dashboard);
});

test('validation refuses structural damage', () => {
  const { dashboard } = build('rect');
  const layer = dashboard.layers[0];
  const bad = [
    null,
    [],
    { layers: [] },
    { ...dashboard, schemaVersion: M.SCHEMA_VERSION + 1 },
    { ...dashboard, layers: 'none' },
    { ...dashboard, layers: [null] },
    { ...dashboard, layers: [{ ...layer, type: 'script' }] },
    { ...dashboard, layers: [{ ...layer, type: 'toString' }] },
    { ...dashboard, layers: [{ ...layer, id: '' }] },
    { ...dashboard, layers: [layer, layer] },
  ];
  for (const data of bad) assert.strictEqual(M.validate(data).ok, false, JSON.stringify(data));
});

test('validation repairs bad values and drops unknown ones', () => {
  const result = M.validate({
    schemaVersion: 1,
    canvas: { width: 5, background: 'url(x)' },
    layers: [{
      id: 'a', type: 'rect', x: 'abc', width: -50, opacity: 9, extra: 1,
      props: { fill: 'red;}', radius: 99999, onload: 'x' },
    }],
  });
  assert.ok(result.ok);
  const [layer] = result.dashboard.layers;
  assert.deepStrictEqual([layer.x, layer.width, layer.opacity], [0, M.MIN_SIZE, 1]);
  assert.deepStrictEqual([layer.props.fill, layer.props.radius], ['#004c54', 720]);
  assert.ok(!('extra' in layer) && !('onload' in layer.props));
  assert.strictEqual(result.dashboard.canvas.width, 1480);
  assert.strictEqual(result.dashboard.canvas.background, '#07090d');
});

test('new layers are centred, on top and uniquely named', () => {
  const { dashboard } = build('rect', 'rect');
  const [first, second] = dashboard.layers;
  assert.deepStrictEqual([first.x, first.y], [580, 260]);
  assert.deepStrictEqual([first.name, second.name], ['Rectangle', 'Rectangle 2']);
});

test('position, size and properties update without touching the input', () => {
  const { dashboard, ids } = build('text');
  const next = M.updateLayer(dashboard, ids[0], {
    x: 10, y: -20, width: 300, rotation: 45, opacity: 0.5,
    props: { text: 'CPU', fontSize: '96', color: 'nonsense' },
  });
  const l = M.find(next, ids[0]);
  assert.deepStrictEqual([l.x, l.y, l.width, l.rotation, l.opacity], [10, -20, 300, 45, 0.5]);
  assert.deepStrictEqual([l.props.text, l.props.fontSize, l.props.color], ['CPU', 96, '#ffffff']);
  assert.strictEqual(M.find(dashboard, ids[0]).props.text, 'Text');
  // A half-typed number field must not move the element.
  assert.strictEqual(M.find(M.updateLayer(next, ids[0], { x: '' }), ids[0]).x, 10);
});

test('resizing keeps the opposite corner still', () => {
  const frame = { x: 100, y: 100, width: 200, height: 100, rotation: 0 };
  assert.deepStrictEqual(M.resizeFrame(frame, 1, 1, 50, 30), {
    x: 100, y: 100, width: 250, height: 130,
  });
  assert.deepStrictEqual(M.resizeFrame(frame, -1, -1, 50, 30), {
    x: 150, y: 130, width: 150, height: 70,
  });
  assert.deepStrictEqual(M.resizeFrame(frame, 1, 0, 40, 999), {
    x: 100, y: 100, width: 240, height: 100,
  });
  const tiny = M.resizeFrame(frame, -1, 0, 5000, 0);
  assert.strictEqual(tiny.width, M.MIN_SIZE);
  assert.strictEqual(tiny.x + tiny.width, 300);
});

test('resizing a rotated box follows its own axes', () => {
  const frame = { x: 100, y: 100, width: 200, height: 100, rotation: 90 };
  // Rotated a quarter turn, the right-hand handle points down the screen.
  const r = M.resizeFrame(frame, 1, 0, 0, 40);
  assert.deepStrictEqual([r.width, r.height], [240, 100]);
  // The left edge (now at the top) has not moved.
  assert.strictEqual(r.y + r.height / 2 - r.width / 2, 50);
  assert.strictEqual(r.x + r.width / 2, 200);
});

test('layers reorder, with out-of-range targets clamped', () => {
  const { dashboard, ids: [a, b, c] } = build('rect', 'ellipse', 'text');
  assert.deepStrictEqual(order(M.moveLayer(dashboard, a, 2)), [b, c, a]);
  assert.deepStrictEqual(order(M.moveLayer(dashboard, c, -5)), [c, a, b]);
  assert.deepStrictEqual(order(M.moveLayer(dashboard, a, 99)), [b, c, a]);
  assert.strictEqual(M.moveLayer(dashboard, 'missing', 0), dashboard);
});

test('duplicate sits above its source and delete removes only one', () => {
  const { dashboard, ids: [a, b] } = build('rect', 'text');
  const locked = M.updateLayer(dashboard, a, { locked: true, name: 'Card' });
  const dup = M.duplicateLayer(locked, a);
  assert.deepStrictEqual(order(dup.dashboard), [a, dup.id, b]);
  const copy = M.find(dup.dashboard, dup.id);
  assert.deepStrictEqual([copy.name, copy.locked], ['Card copy', false]);
  copy.props.fill = '#000000';
  assert.strictEqual(M.find(dup.dashboard, a).props.fill, '#004c54');
  assert.deepStrictEqual(order(M.removeLayer(dup.dashboard, a)), [dup.id, b]);
});

test('the layer limit is enforced', () => {
  let d = M.createDashboard();
  for (let i = 0; i < M.MAX_LAYERS + 5; i++) d = M.addLayer(d, 'rect').dashboard;
  assert.strictEqual(d.layers.length, M.MAX_LAYERS);
});
