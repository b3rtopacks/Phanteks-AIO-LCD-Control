'use strict';
/*
 * Dashboard Studio UI test: drives the real page with real mouse and keyboard
 * input in an offscreen window. Opens no USB or HID handle.
 *
 *   npm run test:studio
 *
 * Set AIO_SHOT to a .png path to keep a screenshot of the finished state.
 */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { app, BrowserWindow } = require('electron');

const PAGE = path.join(__dirname, '..', 'src', 'studio', 'index.html');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440, height: 860, show: false, useContentSize: true,
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true },
  });
  const problems = [];
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 'warning') problems.push(e.message);
  });
  await win.loadFile(PAGE);
  await wait(600);

  const js = (code) => win.webContents.executeJavaScript(code);
  const input = (event) => win.webContents.sendInputEvent(event);
  const studio = () => js('JSON.parse(JSON.stringify({d: studio.dashboard, s: studio.selected, z: studio.zoom}))');
  const selected = async () => {
    const { d, s } = await studio();
    return d.layers.find((l) => l.id === s);
  };
  const centre = (selector) =>
    js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);

  async function click(point, clickCount = 1) {
    input({ type: 'mouseDown', ...point, button: 'left', clickCount });
    input({ type: 'mouseUp', ...point, button: 'left', clickCount });
    await wait(80);
  }
  const press = async (selector) => click(await centre(selector));
  async function dragBy(from, dx, dy) {
    input({ type: 'mouseDown', ...from, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 4; i++) {
      input({ type: 'mouseMove', x: Math.round(from.x + (dx * i) / 4),
        y: Math.round(from.y + (dy * i) / 4), button: 'left', modifiers: ['leftButtonDown'] });
      await wait(30);
    }
    input({ type: 'mouseUp', x: from.x + dx, y: from.y + dy, button: 'left', clickCount: 1 });
    await wait(80);
  }
  const set = (key, value) =>
    js(`(() => { const i = document.querySelector('[data-key="${key}"]');
        i.focus(); i.value = ${JSON.stringify(String(value))};
        i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); })()`);
  const near = (actual, expected, what) =>
    assert.ok(Math.abs(actual - expected) <= 3, `${what}: ${actual}, expected about ${expected}`);
  const names = async () => (await studio()).d.layers.map((l) => l.name);
  const addButton = (i) => `#add-buttons button:nth-child(${i})`;
  const row = (name) => js(`(() => {
      const li = [...document.querySelectorAll('#layers li')].find(
        (n) => n.querySelector('.label').textContent === ${JSON.stringify(name)});
      return li.dataset.id; })()`);

  const results = [];
  async function step(name, fn) {
    try {
      await fn();
      results.push(true);
      console.log('PASS', name);
    } catch (err) {
      results.push(false);
      console.log('FAIL', name, '-', err.message);
    }
  }

  await step('three panels and a 1480x720 stage at the right aspect', async () => {
    const info = await js(`({ panes: document.querySelectorAll('.panes > *').length,
      w: document.getElementById('stage').offsetWidth, h: document.getElementById('stage').offsetHeight,
      board: document.getElementById('board').getBoundingClientRect().toJSON(),
      view: document.getElementById('viewport').getBoundingClientRect().toJSON() })`);
    assert.deepStrictEqual([info.panes, info.w, info.h], [3, 1480, 720]);
    assert.ok(Math.abs(info.board.width / info.board.height - 1480 / 720) < 0.01);
    assert.ok(info.board.width <= info.view.width && info.board.height <= info.view.height);
  });

  await step('adding elements creates selected layers', async () => {
    for (const i of [1, 2, 3]) await press(addButton(i));
    assert.deepStrictEqual(await names(), ['Rectangle', 'Ellipse', 'Text']);
    assert.strictEqual((await selected()).name, 'Text');
  });

  await step('dragging moves an element by panel pixels', async () => {
    const before = await selected();
    const { z } = await studio();
    await dragBy(await centre(`[data-layer="${before.id}"]`), -120, -60);
    const after = await selected();
    near(after.x, before.x - 120 / z, 'x');
    near(after.y, before.y - 60 / z, 'y');
  });

  await step('a corner handle resizes and the opposite corner stays', async () => {
    const before = await selected();
    const { z } = await studio();
    await dragBy(await centre('.handle[data-hx="1"][data-hy="1"]'), 60, 30);
    const after = await selected();
    near(after.width, before.width + 60 / z, 'width');
    near(after.height, before.height + 30 / z, 'height');
    assert.deepStrictEqual([after.x, after.y], [before.x, before.y]);
  });

  await step('property fields change position, rotation, opacity and text', async () => {
    for (const [key, value] of [['x', 60], ['y', 40], ['width', 600], ['height', 160],
      ['rotation', 15], ['opacity', 0.8], ['props.text', 'EAGLES'],
      ['props.fontSize', 110], ['props.color', '#00b5b8']]) await set(key, value);
    const l = await selected();
    assert.deepStrictEqual([l.x, l.y, l.width, l.height, l.rotation, l.opacity], [60, 40, 600, 160, 15, 0.8]);
    assert.deepStrictEqual([l.props.text, l.props.fontSize, l.props.color], ['EAGLES', 110, '#00b5b8']);
    assert.strictEqual(await js(`document.querySelector('#stage [data-layer="${l.id}"]').textContent`), 'EAGLES');
  });

  await step('layers reorder, duplicate, hide and delete from the list', async () => {
    const ellipse = await row('Ellipse');
    const button = (title) => `#layers li[data-id="${ellipse}"] button[title="${title}"]`;
    await press(button('Bring forward'));
    assert.deepStrictEqual(await names(), ['Rectangle', 'Text', 'Ellipse']);
    await press(button('Duplicate'));
    assert.deepStrictEqual(await names(), ['Rectangle', 'Text', 'Ellipse', 'Ellipse copy']);
    await press(`#layers li[data-id="${await row('Ellipse copy')}"] button[title="Delete"]`);
    await press(button('Hide'));
    assert.strictEqual(await js(`document.querySelector('#stage [data-layer="${ellipse}"]')`), null);
    await press(button('Show'));
    assert.deepStrictEqual(await names(), ['Rectangle', 'Text', 'Ellipse']);
  });

  await step('double-clicking a name renames the layer', async () => {
    const id = await row('Rectangle');
    const at = await centre(`#layers li[data-id="${id}"] .label`);
    await click(at, 1);
    await click(at, 2);
    assert.ok(await js(`!!document.querySelector('#layers input')`), 'no rename box');
    await js(`document.querySelector('#layers input').value = 'Card'`);
    input({ type: 'keyDown', keyCode: 'Enter' });
    await wait(120);
    assert.ok((await names()).includes('Card'));
    assert.strictEqual(await js(`document.querySelectorAll('#layers input').length`), 0, 'box left open');
  });

  await step('a locked layer cannot be dragged or edited', async () => {
    const id = await row('Card');
    await press(`#layers li[data-id="${id}"] button[title="Lock"]`);
    await press(`#layers li[data-id="${id}"] .label`);
    const before = await selected();
    assert.strictEqual(await js(`document.querySelectorAll('.handle').length`), 0);
    assert.ok(await js(`document.querySelector('[data-key="x"]').disabled`));
    // A corner of the card that nothing else covers.
    const at = await js(`(() => { const r = document.querySelector('#stage [data-layer="${id}"]')
      .getBoundingClientRect(); return { x: Math.round(r.x + 12), y: Math.round(r.bottom - 12) }; })()`);
    await dragBy(at, 80, 50);
    const { d } = await studio();
    const after = d.layers.find((l) => l.id === id);
    assert.deepStrictEqual([after.x, after.y], [before.x, before.y]);
    await press(`#layers li[data-id="${id}"] button[title="Unlock"]`);
  });

  await step('centring buttons centre the element', async () => {
    await press(`#layers li[data-id="${await row('Card')}"] .label`);
    await js(`[...document.querySelectorAll('.actions button')].slice(0, 2).forEach((b) => b.click())`);
    const l = await selected();
    assert.deepStrictEqual([l.x, l.y], [(1480 - l.width) / 2, (720 - l.height) / 2]);
  });

  await step('zoom, 1:1 and fit keep the design coordinates', async () => {
    const before = JSON.stringify((await studio()).d);
    const fitted = (await studio()).z;
    await press('#btn-zoom-in');
    assert.ok((await studio()).z > fitted);
    await press('#btn-actual');
    assert.strictEqual((await studio()).z, 1);
    await press('#btn-fit');
    near((await studio()).z * 1000, fitted * 1000, 'fit zoom');
    assert.strictEqual(JSON.stringify((await studio()).d), before);
  });

  await step('no editing chrome inside the stage; preview hides it', async () => {
    assert.strictEqual(await js(`document.querySelectorAll('#stage .selection, #stage .handle').length`), 0);
    assert.strictEqual(await js(`document.querySelectorAll('.handle').length`), 8);
    await press('#btn-preview');
    assert.strictEqual(await js(`getComputedStyle(document.getElementById('chrome')).display`), 'none');
    await press('#btn-preview');
  });

  const PNG = fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.png')).toString('base64');
  const feed = (cpu) => ({
    reading: { cpu: { tempC: cpu, usagePct: 30, clockMHz: 5225 }, memory: { usagePct: 40 }, custom: {} },
    sensors: [{ key: '/x/fan/0', hardwareName: 'Board', name: 'Pump', type: 'Fan', value: 1500, unit: 'RPM' }],
    units: 'C',
  });
  const send = async (cpu) => { await js(`studio.setFeed(${JSON.stringify(feed(cpu))})`); await wait(80); };
  const inLayer = async (code) => {
    const { s } = await studio();
    return js(`(() => { const n = document.querySelector('#stage [data-layer="${s}"]'); return ${code}; })()`);
  };
  const part = (name) => inLayer(`(n.querySelector('[data-part="${name}"]') || {}).textContent`);
  const preset = (label) => js(`[...document.querySelectorAll('#add-buttons button')]
      .find((b) => b.textContent === '${label}').click()`);

  await step('every widget preset renders', async () => {
    await js('window.confirm = () => true; 0');
    await press('#btn-new');
    await send(52);
    for (const label of ['Circular gauge', 'Semicircle gauge', 'Digital readout', 'Horizontal bar',
      'Vertical bar', 'Line graph', 'Clock', 'Date']) {
      await preset(label);
      assert.ok(await inLayer('n.textContent.length > 0 || n.querySelector("svg, [data-part]") !== null'), label);
    }
    assert.strictEqual((await studio()).d.layers.length, 8);
  });

  await step('a gauge shows live data and a dash when it goes missing', async () => {
    await press('#btn-new');
    await preset('Circular gauge');
    await send(52);
    assert.deepStrictEqual([await part('value'), await part('unit')], ['52', '°C']);
    const short = await inLayer(`n.querySelectorAll('[data-part="fill"]').length`);
    assert.strictEqual(short, 1);
    await send(null);
    assert.strictEqual(await part('value'), '--');
    assert.strictEqual(await inLayer(`n.querySelectorAll('[data-part="fill"]').length`), 0);
    await send(52);
  });

  await step('each widget binds its own sensor', async () => {
    await set('props.sensor', 'sensor:/x/fan/0');
    assert.deepStrictEqual([await part('value'), await part('unit')], ['1500', 'RPM']);
    await preset('Digital readout');
    assert.strictEqual(await part('value'), '52°C');
    await set('props.sensor', 'slot:cpuLoad');
    assert.strictEqual(await part('value'), '30%');
  });

  await step('HEX, slider, toggle and conditional gauge controls work', async () => {
    await press('#btn-new');
    await preset('Circular gauge');
    await js(`(() => { const h = document.querySelector('[data-for="props.color"]');
      h.focus(); h.value = '#112233'; h.dispatchEvent(new Event('input')); h.blur(); })()`);
    assert.strictEqual((await selected()).props.color, '#112233');
    await js(`(() => { const r = document.querySelector('[data-for="props.thickness"]');
      r.value = 80; r.dispatchEvent(new Event('input')); })()`);
    assert.strictEqual((await selected()).props.thickness, 80);
    assert.strictEqual(await js(`document.querySelector('[data-key="props.color2"]')`), null);
    await set('props.colorMode', 'gradient');
    assert.ok(await js(`!!document.querySelector('[data-key="props.color2"]')`));
    assert.ok(await inLayer(`n.querySelectorAll('[data-part="fill"]').length > 10`));
    await js(`document.querySelector('[data-key="props.showUnit"]').click()`);
    assert.strictEqual(await part('unit'), undefined);
    assert.ok(await js(`document.querySelectorAll('#props details').length >= 7`));
  });

  await step('a graph draws a line from successive readings', async () => {
    await preset('Line graph');
    for (const v of [40, 50, 60]) await send(v);
    const points = await inLayer(`n.querySelector('polyline').getAttribute('points').split(' ').length`);
    assert.strictEqual(points, 3);
  });

  await step('an image imports through the file input at full resolution', async () => {
    await js(`(() => {
      const bytes = Uint8Array.from(atob('${PNG}'), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'logo.png', { type: 'image/png' }));
      const input = document.getElementById('image-file');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await wait(400);
    const l = await selected();
    const { d } = await studio();
    assert.strictEqual(l.type, 'image');
    assert.strictEqual(d.assets[l.props.asset].data, 'data:image/png;base64,' + PNG);
    assert.strictEqual(await inLayer(`n.querySelector('img').naturalWidth`), d.assets[l.props.asset].width);
    await js(`[...document.querySelectorAll('.actions button')]
      .find((b) => b.textContent === 'Set as background').click()`);
    const after = (await studio()).d.layers[0];
    assert.deepStrictEqual([after.id, after.locked, after.width], [l.id, true, 1480]);
  });

  await step('a sensor tick leaves unchanged elements alone', async () => {
    await js('window.kept = document.querySelector("#stage img"); 0');
    await send(70);
    assert.ok(await js('window.kept === document.querySelector("#stage img")'));
  });

  await step('no console errors or warnings', async () => {
    assert.deepStrictEqual(problems, []);
  });

  if (process.env.AIO_SHOT) {
    await press(`#layers li[data-id="${await row('Text')}"] .label`);
    await wait(300);
    fs.writeFileSync(process.env.AIO_SHOT, (await win.webContents.capturePage()).toPNG());
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`${results.length - failed}/${results.length} UI checks passed`);
  app.exit(failed ? 1 : 0);
});
