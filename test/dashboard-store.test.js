'use strict';
// Software only: temporary folders, no Electron, USB or HID.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../themes/_shared/dashboard-model');
const { DashboardStore } = require('../src/dashboards/store');
const { pack, unpack, readPackage } = require('../src/dashboards/package');
const { DashboardService, PANEL_PAGE } = require('../src/dashboards/service');
const { Settings } = require('../src/settings');
const { gaugeExample } = require('../themes/_shared/dashboard-examples');

const ICON = fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.png'));
const image = () => ({
  name: 'icon.png', width: 256, height: 256,
  data: `data:image/png;base64,${ICON.toString('base64')}`,
});

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-dash-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const assetFiles = (dir) => {
  try { return fs.readdirSync(path.join(dir, 'assets')); } catch { return []; }
};
const design = (name = 'Design') => {
  let d = M.addImage(M.createDashboard(name), image()).dashboard;
  d = M.addPreset(d, 'circle').dashboard;
  return M.addPreset(d, 'graph').dashboard;
};
const move = (d, x) => M.updateLayer(d, d.layers[1].id, { x });

test('a draft is kept apart from the saved version and survives a restart', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const saved = store.create(design());
  assert.deepStrictEqual(store.status(saved), { unsaved: false, lcd: 'none' });

  const edited = move(saved, 33);
  assert.ok(store.draft(edited));
  assert.strictEqual(store.status(edited).unsaved, true);
  store.flush(); // what quitting does

  const again = new DashboardStore(dir);
  assert.strictEqual(again.openId, saved.id);
  assert.strictEqual(again.load(saved.id).layers[1].x, 33);
  assert.strictEqual(again.revert(saved.id, 'saved').layers[1].x, saved.layers[1].x);
});

test('a draft is written by itself after a short delay', async (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir, { draftDelayMs: 10 });
  const saved = store.create(design());
  store.draft(move(saved, 71));
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(new DashboardStore(dir).load(saved.id).layers[1].x, 71);
});

test('undoing back to the saved design removes the draft', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const saved = store.create(design());
  store.draft(move(saved, 5));
  store.flush();
  store.draft(saved);
  store.flush();
  assert.ok(!fs.existsSync(path.join(dir, 'drafts', `${saved.id}.json`)));
});

test('what is on the LCD is separate from the draft and the saved copy', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const saved = store.create(design());
  const shown = move(saved, 100);
  store.apply(shown);
  assert.deepStrictEqual(store.status(shown), { unsaved: true, lcd: 'current' });

  const later = move(shown, 200);
  store.draft(later);
  assert.strictEqual(store.status(later).lcd, 'differs');
  assert.strictEqual(new DashboardStore(dir).applied().layers[1].x, 100);
  assert.strictEqual(store.revert(saved.id, 'applied').layers[1].x, 100);

  store.delete(saved.id);
  assert.deepStrictEqual(store.list(), []);
  assert.strictEqual(store.applied().layers[1].x, 100, 'the LCD copy must remain');
});

test('create, rename, duplicate and delete several dashboards', (t) => {
  const store = new DashboardStore(temp(t));
  const a = store.create(design('Alpha'));
  store.create(design('Beta'));
  store.save({ ...a, name: 'Gamma' });
  const copy = store.duplicate(a.id);
  assert.deepStrictEqual(store.list().map((d) => d.name), ['Beta', 'Gamma', 'Gamma copy']);
  assert.notStrictEqual(copy.id, a.id);
  store.delete(copy.id);
  assert.strictEqual(store.list().length, 2);
  assert.strictEqual(store.draft(copy), false, 'a deleted dashboard is not recreated');
});

test('images are copied once, at full resolution, whatever uses them', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const first = store.create(design('One'));
  store.create(design('Two'));
  store.duplicate(first.id);
  assert.strictEqual(assetFiles(dir).length, 1);
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, 'assets', assetFiles(dir)[0])), ICON);
  const records = fs.readdirSync(path.join(dir, 'profiles'));
  for (const f of records) {
    assert.ok(!fs.readFileSync(path.join(dir, 'profiles', f), 'utf8').includes('base64'));
  }
  assert.strictEqual(new DashboardStore(dir).load(first.id).layers[0].type, 'image');
  assert.strictEqual(Object.keys(new DashboardStore(dir).load(first.id).assets).length, 1);
});

test('a missing or damaged image does not lose the dashboard or its reference', (t) => {
  const dir = temp(t);
  const first = new DashboardStore(dir).create(design());
  const reference = first.layers[0].props.asset;
  const file = path.join(dir, 'assets', assetFiles(dir)[0]);

  for (const damage of [() => fs.writeFileSync(file, 'junk'), () => fs.rmSync(file)]) {
    damage();
    const store = new DashboardStore(dir);
    const loaded = store.load(first.id);
    assert.deepStrictEqual(loaded.assets, {});
    assert.strictEqual(loaded.layers[0].props.asset, reference);
    store.save(loaded);
    assert.strictEqual(store.load(first.id).layers[0].props.asset, reference);
  }
  // Importing the same picture again repairs it.
  new DashboardStore(dir).addAsset(image());
  assert.strictEqual(Object.keys(new DashboardStore(dir).load(first.id).assets).length, 1);
});

test('unused images are removed, but not while a record is unreadable', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const d = store.create(design());
  fs.writeFileSync(path.join(dir, 'profiles', 'broken.json'), '{');
  store.delete(d.id);
  assert.strictEqual(store.collectGarbage(), 0);
  fs.rmSync(path.join(dir, 'profiles', 'broken.json'));
  assert.strictEqual(store.collectGarbage(), 1);
  assert.deepStrictEqual(assetFiles(dir), []);
});

test('a corrupt record is skipped rather than breaking the list', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const good = store.create(design('Good'));
  fs.writeFileSync(path.join(dir, 'profiles', 'dash-bad.json'), 'not json');
  fs.writeFileSync(path.join(dir, 'applied.json'), '{"dashboard":{"layers":5}}');
  assert.deepStrictEqual(store.list().map((d) => d.id), [good.id]);
  assert.strictEqual(store.load('dash-bad'), null);
  assert.strictEqual(store.applied(), null);
  assert.throws(() => store.load('..\\..\\settings'), /bad dashboard id/);
});

test('a package round-trips configuration, layers, bindings and images', (t) => {
  const store = new DashboardStore(temp(t));
  let d = store.create(design('Portable'));
  d = M.updateLayer(d, d.layers[1].id, {
    locked: true, props: { sensor: 'sensor:/amdcpu/0/temperature/2', thickness: 77 },
  });
  const result = unpack(pack(d, '0.3.0'));
  assert.ok(result.ok, result.error);
  assert.notStrictEqual(result.dashboard.id, d.id);
  assert.deepStrictEqual({ ...result.dashboard, id: d.id }, d);

  const other = new DashboardStore(temp(t));
  const imported = other.create(result.dashboard);
  assert.deepStrictEqual(imported.layers, d.layers);
  assert.deepStrictEqual(imported.assets, d.assets);
});

test('invalid, hostile and corrupted packages are refused', (t) => {
  const d = new DashboardStore(temp(t)).create(design());
  const good = JSON.parse(pack(d));
  const [id] = Object.keys(d.assets);
  const withAsset = (key, asset) => ({
    ...good, dashboard: { ...good.dashboard, assets: { [key]: asset } },
  });
  const bad = [
    'not json',
    pack(d).slice(0, 200),
    '[]',
    JSON.stringify({ ...good, format: 'other' }),
    JSON.stringify({ ...good, formatVersion: 2 }),
    JSON.stringify({ ...good, dashboard: null }),
    JSON.stringify({ ...good, dashboard: { ...good.dashboard, schemaVersion: 9 } }),
    JSON.stringify({ ...good, dashboard: { ...good.dashboard, layers: [{ id: 'a', type: 'web' }] } }),
    JSON.stringify(withAsset('../../evil', d.assets[id])),
    JSON.stringify(withAsset(id, { ...d.assets[id], data: 'file:///C:/Windows/win.ini' })),
    JSON.stringify(withAsset(id, { ...d.assets[id], data: 'data:text/html;base64,PGI+' })),
  ];
  for (const text of bad) {
    const result = unpack(text);
    assert.strictEqual(result.ok, false, text.slice(0, 120));
    assert.ok(result.error);
  }
  const dir = temp(t);
  const big = path.join(dir, 'big.aiodash');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, 81 * 1024 * 1024);
  assert.match(readPackage(big).error, /too large/);
  assert.strictEqual(readPackage(path.join(dir, 'none')).ok, false);
});

/* ---------- the app side, with fake windows ---------- */

function service(t, dir, { mode = 'theme', sensors = [] } = {}) {
  const state = { mode, shown: 0, reloads: 0, panel: [], studio: [], studioVisible: false, load: 10 };
  const s = new DashboardService({
    dir,
    version: '0.3.0',
    log: () => {},
    source: () => ({
      reading: { cpu: { tempC: 50, usagePct: state.load }, memory: {}, custom: {} },
      sensors, units: 'C', clock24: false,
    }),
    panel: () => ({ send: (channel, data) => state.panel.push([channel, data]) }),
    studio: () => ({
      isVisible: () => state.studioVisible,
      webContents: { send: (c, d) => state.studio.push([c, d]) },
    }),
    isStudioMode: () => state.mode === 'studio',
    reload: () => state.reloads++,
    showOnPanel: async () => { state.mode = 'studio'; state.shown++; },
  });
  t.after(() => s.close());
  return { s, state };
}
const loadGraph = (d) => M.updateLayer(d, d.layers[2].id, { props: { sensor: 'slot:cpuLoad' } });

test('apply switches the panel to the dashboard; editing afterwards does not', async (t) => {
  const { s, state } = service(t, temp(t));
  const opened = s.open();
  const first = s.create(design()).dashboard;
  assert.notStrictEqual(first.id, opened.dashboard.id);
  const result = await s.apply(first);
  assert.deepStrictEqual([state.mode, state.shown, result.status.lcd], ['studio', 1, 'current']);
  const edited = move(first, 300);
  assert.strictEqual(s.draft(edited).status.lcd, 'differs');
  assert.strictEqual(s.panelState().dashboard.layers[1].x, first.layers[1].x);
});

test('live preview is off by default, borrows the panel, then gives it back', async (t) => {
  const { s, state } = service(t, temp(t));
  const first = s.create(design()).dashboard;
  assert.strictEqual(s.live, false);
  assert.strictEqual(s.showing, false);
  s.setLive(true);
  assert.deepStrictEqual([s.showing, state.mode, state.reloads], [true, 'theme', 1]);
  s.panelState();
  s.draft(move(first, 123));
  await new Promise((r) => setTimeout(r, 300));
  const [channel, data] = state.panel.at(-1);
  assert.strictEqual(channel, 'studio:dashboard');
  assert.strictEqual(data.dashboard.layers[1].x, 123);
  assert.deepStrictEqual(data.dashboard.assets, {}, 'images already sent are not resent');
  s.setLive(false);
  assert.deepStrictEqual([s.showing, state.reloads, s.applied], [false, 2, null]);
  assert.deepStrictEqual(state.studio.at(-1), ['studio:live', false]);
});

test('graph history is collected with the Studio closed and nothing shown', async (t) => {
  const dir = temp(t);
  const { s, state } = service(t, dir);
  await s.apply(loadGraph(s.create(design()).dashboard));
  s.create(M.createDashboard('Something else'));
  for (const v of [11, 22, 33]) { state.load = v; s.tick(); }
  assert.strictEqual(state.studio.length, 0);
  assert.deepStrictEqual(s.panelFeed().history['slot:cpuLoad'], [11, 22, 33]);
});

test('the applied dashboard and the draft come back after an app restart', async (t) => {
  const dir = temp(t);
  const first = service(t, dir).s;
  const d = first.create(design('Kept')).dashboard;
  await first.apply(d);
  first.draft(move(d, 444));
  first.close();

  const { s, state } = service(t, dir, { mode: 'studio' });
  assert.strictEqual(s.showing, true);
  assert.strictEqual(s.panelState().dashboard.layers[1].x, d.layers[1].x);
  assert.strictEqual(Object.keys(s.panelState().dashboard.assets).length, 1);
  assert.strictEqual(s.open().dashboard.layers[1].x, 444);
  s.tick();
  assert.strictEqual(state.panel.at(-1)[0], 'studio:data');
});

test('the panel is sent only the sensors its design reads; a missing one stays bound', async (t) => {
  const sensors = [
    { key: '/a', value: 1, unit: '%', name: 'a', type: 'Load' },
    { key: '/b', value: 2, unit: '%', name: 'b', type: 'Load' },
  ];
  const { s } = service(t, temp(t), { sensors });
  let d = s.create(design()).dashboard;
  d = M.updateLayer(d, d.layers[1].id, { props: { sensor: 'sensor:/a' } });
  d = M.updateLayer(d, d.layers[2].id, { props: { sensor: 'sensor:/gone' } });
  await s.apply(d);
  assert.deepStrictEqual(s.panelFeed().sensors.map((x) => x.key), ['/a']);
  assert.strictEqual(s.applied.layers[2].props.sensor, 'sensor:/gone');
  s.tick();
  assert.deepStrictEqual(s.panelFeed().history['sensor:/gone'], [null]);
});

test('older settings load unchanged and studio is just another mode', (t) => {
  const dir = temp(t);
  const old = {
    mode: 'media', theme: 'split', units: 'F',
    media: { path: 'x.png', fit: 'contain' },
    overlay: { enabled: true, widgets: ['clock', 'ram'] },
    sensorSources: { cpuTemp: '/amdcpu/0/temperature/2' },
  };
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(old));
  const settings = new Settings(dir);
  settings.load();
  assert.deepStrictEqual(
    [settings.values.mode, settings.values.theme, settings.values.overlay.widgets],
    ['media', 'split', ['clock', 'ram']]);
  settings.update({ mode: 'studio' });
  const again = new Settings(dir);
  again.load();
  assert.deepStrictEqual(
    [again.values.mode, again.values.theme, again.values.media.path,
      again.values.sensorSources.cpuTemp],
    ['studio', 'split', 'x.png', '/amdcpu/0/temperature/2']);
});

test('the panel page loads the shared renderer and no editor code', () => {
  const html = fs.readFileSync(PANEL_PAGE, 'utf8');
  assert.ok(html.includes('../_shared/dashboard-render.js'));
  assert.ok(!/studio\.(js|css)|dashboard-examples|dashboard-model/.test(html));
});

test('the Eagles layout saves with its picture in managed storage', (t) => {
  const dir = temp(t);
  const store = new DashboardStore(dir);
  const id = store.addAsset({ ...image(), width: 1480, height: 720 });
  const saved = store.create(gaugeExample(M, { ...image(), id, width: 1480, height: 720 }));
  assert.strictEqual(saved.layers[0].props.asset, id);
  assert.strictEqual(saved.layers.at(-1).props.sensor, 'slot:cpuTemp');
});
