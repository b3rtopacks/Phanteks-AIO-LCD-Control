'use strict';
/*
 * End-to-end test of the real app with a stand-in for the LCD.
 *
 *   npm run test:app
 *
 * Runs src/main.js twice on a temporary profile (the second run is the
 * "restart"). The display module is replaced by a recorder, the USB and HID
 * libraries are blocked outright, and the login item is left alone, so nothing
 * can reach the panel or change this PC's startup settings. Sensors are read
 * as the app normally reads them. A Studio window appears briefly.
 *
 * Set AIO_FRAME to a .jpg path to keep the last frame of the first run, and
 * AIO_IMAGE to a picture to build the example dashboard on it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

if (!process.versions.electron) throw new Error('run with electron');

const phase = process.env.AIO_APPTEST_PHASE;

if (!phase) {
  /* ---------- driver: one temporary profile, two launches ---------- */
  const { app } = require('electron');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-apptest-'));
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
    startMinimised: true, theme: 'split', sleep: { enabled: false },
  }));
  let failed = false;
  for (const name of ['first', 'second']) {
    const run = spawnSync(process.execPath, [__filename], {
      env: { ...process.env, AIO_APPTEST_PHASE: name, AIO_APPTEST_PROFILE: profile },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 90000,
      encoding: 'utf8',
    });
    const lines = (run.stdout || '').split('\n').filter((l) => /^(PASS|FAIL|INFO|\s|[+-]|actual|expected)/.test(l));
    console.log(`--- ${name} launch ---\n${lines.join('\n')}`);
    if (run.status !== 0) {
      failed = true;
      console.log(`${name} launch exited with ${run.status}\n${(run.stderr || '').slice(-1500)}`);
      break;
    }
  }
  fs.rmSync(profile, { recursive: true, force: true });
  console.log(failed ? 'App test FAILED' : 'App test passed');
  app.exit(failed ? 1 : 0);
} else {
  runPhase().catch((err) => {
    console.log('FAIL', err.stack);
    require('electron').app.exit(1);
  });
}

async function runPhase() {
  const Module = require('module');
  const { app, BrowserWindow, dialog } = require('electron');

  // The system file dialogs are answered by the test.
  const exported = path.join(process.env.AIO_APPTEST_PROFILE, 'export.aiodash');
  let importFrom = exported;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: exported });
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [importFrom] });

  /* ---------- nothing may reach hardware or the system ---------- */
  const load = Module._load;
  const blocked = (name) => new Proxy(function () {}, {
    get() { throw new Error(`${name} is blocked in the app test`); },
  });
  Module._load = function (request, ...rest) {
    if (request === 'usb' || request === 'node-hid') return blocked(request);
    return load.call(this, request, ...rest);
  };

  const frames = [];
  let configured = 0;
  class FakeDisplay {
    open() {}
    async configure() { configured++; }
    async showEncoded(jpeg) { frames.push({ at: Date.now(), jpeg }); return jpeg.length; }
    invalidateLayout() {}
    async resetMedia() {}
    async playVideo() {}
    close() {}
  }
  const displayPath = path.join(ROOT, 'src', 'display.js');
  require.cache[displayPath] = {
    id: displayPath, filename: displayPath, loaded: true,
    exports: { LcdDisplay: FakeDisplay, WIDTH: 1480, HEIGHT: 720 },
  };

  app.setPath('userData', process.env.AIO_APPTEST_PROFILE);
  app.setLoginItemSettings = () => {};
  require(path.join(ROOT, 'src', 'main.js'));

  /* ---------- helpers ---------- */
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (what, fn, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await fn();
      if (value) return value;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await wait(150);
    }
  };
  const page = (fragment) => BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w.webContents.getURL().replace(/\\/g, '/').includes(fragment));
  const js = (win, code) => win.webContents.executeJavaScript(code);
  const settings = () => JSON.parse(
    fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
  const ok = (text) => console.log('PASS', text);

  const openStudio = async () => {
    const control = await until('the main window', () => page('src/control/index.html'));
    await until('its bridge', () => js(control, '!!window.control').catch(() => false));
    await wait(500);
    await js(page('src/control/index.html'), 'document.getElementById("btn-studio").click(); 0');
    const studio = await until('the Studio', () => page('src/studio/index.html'));
    await until('a loaded dashboard', () =>
      js(studio, 'document.getElementById("dash-list").options.length > 0').catch(() => false));
    return studio;
  };
  const panel = () => page('themes/studio/index.html');
  const panelStage = () => js(panel(),
    'document.getElementById("stage").innerHTML.replace(/ data-locked=""/g, "")');
  const studioStage = (studio) => js(studio,
    'document.getElementById("stage").innerHTML.replace(/ data-locked=""/g, "")');
  const click = (studio, id) => js(studio, `document.getElementById("${id}").click(); 0`);
  const badge = (studio, id) => js(studio, `document.getElementById("${id}").textContent`);
  const preset = (studio, label) => js(studio, `[...document.querySelectorAll('#add-buttons button')]
    .find((b) => b.textContent === '${label}').click(); 0`);
  const setField = (studio, key, value) => js(studio, `(() => {
    const i = document.querySelector('[data-key="${key}"]'); i.value = '${value}';
    i.dispatchEvent(new Event('input', { bubbles: true })); })(); 0`);
  const selected = (studio) => js(studio,
    'JSON.parse(JSON.stringify(studio.dashboard.layers.find((l) => l.id === studio.selected)))');

  /** Private memory by process; working sets would count shared pages twice. */
  const report = (when) => {
    const parts = app.getAppMetrics().map((m) => [m.type, Math.round(m.memory.privateBytes / 1024)]);
    const total = parts.reduce((sum, [, mb]) => sum + mb, 0);
    console.log(`INFO private memory, ${when}: ${total} MB (${parts.map((p) => p.join(' ')).join(', ')})`);
  };

  const problems = [];
  app.on('web-contents-created', (_e, contents) => {
    contents.on('console-message', (e) => {
      if (e.level === 'error') problems.push(e.message);
    });
  });
  await app.whenReady();

  if (phase === 'first') {
    await until('the theme to reach the panel', () => frames.length > 0);
    ok('the saved theme is on the panel at startup, as before');
    await wait(4000);
    report('built-in theme, as before');

    const studio = await openStudio();
    ok('the Studio opens from the main window with a dashboard');

    // A static design: one picture and one line of text.
    const picture = fs.readFileSync(process.env.AIO_IMAGE || path.join(ROOT, 'assets', 'icon.png'));
    await js(studio, `(() => {
      document.getElementById('btn-example').click();
      const bytes = Uint8Array.from(atob('${picture.toString('base64')}'), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'picture.png', { type: 'image/png' }));
      const input = document.getElementById('image-file');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    })(); 0`);
    await until('the example', () => js(studio, 'studio.dashboard.name === "CPU temperature"'));
    ok('the example is created from an imported picture');

    assert.ok(!['studio'].includes(settings().mode), 'studio mode before Apply');
    await click(studio, 'btn-apply');
    await until('the dashboard page', panel);
    await until('studio mode', () => settings().mode === 'studio');
    await wait(3500);
    assert.strictEqual(await badge(studio, 'badge-lcd'), 'On the LCD');
    const size = await js(panel(), '[innerWidth, innerHeight]');
    assert.deepStrictEqual(size, [1480, 720]);
    assert.strictEqual(await js(panel(), 'document.querySelectorAll(".handle, .selection").length'), 0);
    assert.strictEqual(await js(panel(), 'document.querySelectorAll("#stage img").length'), 1);
    ok('Apply puts it on the panel at 1480x720 with no editing controls');

    // Same renderer, same data: compare between two sensor ticks.
    // A minimised Studio is sent no readings, so make sure it is on screen.
    await until('matching markup', async () => {
      if (studio.isMinimized()) studio.restore();
      return (await panelStage()) === (await studioStage(studio));
    }, 8000)
      .catch(async (err) => {
        const x = (await panelStage()).replace(/base64,[^"&]+/g, 'B');
        const y = (await studioStage(studio)).replace(/base64,[^"&]+/g, 'B');
        let i = 0; while (x[i] === y[i] && i < x.length) i++;
        console.log('INFO panel : ' + x.slice(i - 150, i + 200));
        console.log('INFO studio: ' + y.slice(i - 150, i + 200));
        throw err;
      });
    ok('panel markup is identical to the Studio preview');

    if (process.env.AIO_FRAME) {
      fs.writeFileSync(process.env.AIO_FRAME, frames[frames.length - 1].jpeg);
    }

    studio.close();
    const before = frames.length;
    const shownBefore = await panelStage();
    await until('a live update', async () =>
      frames.length > before && (await panelStage()) !== shownBefore, 20000);
    ok('with the Studio closed the dashboard keeps updating');

    // Make it static: hide the gauge, apply, and nothing should be resent.
    const again = await openStudio();
    await preset(again, 'Line graph');
    const graph = await selected(again);
    await setField(again, 'props.sensor', 'slot:cpuLoad');
    await click(again, 'btn-apply');
    again.close();
    await wait(6000);
    const points = await js(panel(),
      `document.querySelector('[data-layer="${graph.id}"] polyline').getAttribute('points').split(' ').length`);
    assert.ok(points >= 4, `graph has ${points} points`);
    ok(`graph history grows with the Studio closed (${points} points)`);

    const third = await openStudio();
    for (const name of ['CPU temperature', 'Line graph']) {
      await js(third, `[...document.querySelectorAll('#layers li')]
        .find((li) => li.querySelector('.label').textContent === '${name}')
        .querySelector('button').click(); 0`);
    }
    await click(third, 'btn-apply');
    await wait(3000);
    const settled = frames.length;
    await wait(5000);
    assert.strictEqual(frames.length - settled, 0, 'a static design was retransmitted');
    ok('a static dashboard sends no further frames');

    // Leave an unapplied edit, then close and quit.
    await preset(third, 'Text');
    await setField(third, 'props.text', 'UNAPPLIED');
    await wait(100);
    assert.strictEqual(await badge(third, 'badge-lcd'), 'LCD shows an older version');
    assert.ok(!(await panelStage()).includes('UNAPPLIED'));
    ok('an edit stays a draft until applied');
    third.close();

    report('static dashboard, Studio closed');
    app.getAppMetrics(); // first call primes the CPU figures
    await wait(5000);
    const cpu = app.getAppMetrics().reduce((sum, m) => sum + m.cpu.percentCPUUsage, 0);
    console.log(`INFO CPU with a static dashboard: ${cpu.toFixed(1)}% of one core`);
  } else {
    await until('the dashboard page', panel);
    await until('a frame', () => frames.length > 0);
    assert.ok(configured > 0);
    await wait(1500);
    assert.strictEqual(await js(panel(), 'document.querySelectorAll("#stage img").length'), 1);
    assert.ok(!(await panelStage()).includes('UNAPPLIED'));
    ok('after a restart the applied dashboard returns to the panel by itself');

    const studio = await openStudio();
    assert.ok((await studioStage(studio)).includes('UNAPPLIED'));
    assert.strictEqual(await badge(studio, 'badge-lcd'), 'LCD shows an older version');
    ok('the unapplied draft is restored in the Studio');

    await js(studio, 'window.confirm = () => true; 0');
    await click(studio, 'btn-revert-lcd');
    await until('the revert', async () => !(await studioStage(studio)).includes('UNAPPLIED'));
    assert.strictEqual(await badge(studio, 'badge-lcd'), 'On the LCD');
    ok('Revert to LCD discards the draft');

    await preset(studio, 'Text');
    await setField(studio, 'props.text', 'LIVE');
    await click(studio, 'live');
    await until('live preview', async () => (await panelStage()).includes('LIVE'));
    studio.close();
    await until('the applied design back', async () =>
      !!panel() && !(await panelStage().catch(() => 'LIVE')).includes('LIVE'));
    ok('live preview shows edits and closing the Studio restores the applied design');

    const manage = await openStudio();
    await js(manage, 'window.confirm = () => true; 0');
    assert.strictEqual(await js(manage, 'document.getElementById("live").checked'), false);
    const options = () => js(manage,
      '[...document.getElementById("dash-list").options].map((o) => o.text)');
    const current = () => js(manage, 'studio.dashboard.name');
    const count = (await options()).length;

    await click(manage, 'btn-save');
    await until('saved', async () => (await badge(manage, 'badge-saved')) === 'Saved');
    await click(manage, 'btn-duplicate');
    await until('the copy', async () => (await current()) === 'CPU temperature copy');
    assert.strictEqual((await options()).length, count + 1);
    await js(manage, `(() => { const n = document.getElementById('dash-name');
      n.focus(); n.value = 'Renamed'; n.dispatchEvent(new Event('input')); n.blur(); })(); 0`);
    await until('the new name', async () => (await options()).includes('Renamed'));
    await click(manage, 'btn-delete');
    await until('the delete', async () => (await options()).length === count);
    assert.ok(!(await options()).includes('Renamed'));
    ok('save, duplicate, rename and delete work from the toolbar');

    await click(manage, 'btn-export');
    await until('the file', () => fs.existsSync(exported));
    const pack = JSON.parse(fs.readFileSync(exported, 'utf8'));
    assert.ok(Object.values(pack.dashboard.assets)[0].data.startsWith('data:image/'));
    pack.dashboard.name = 'From another PC';
    pack.dashboard.layers.find((l) => l.type === 'gauge').props.sensor = 'sensor:/not/here/0';
    importFrom = path.join(process.env.AIO_APPTEST_PROFILE, 'other.aiodash');
    fs.writeFileSync(importFrom, JSON.stringify(pack));
    await click(manage, 'btn-import');
    await until('the import', async () => (await current()) === 'From another PC');
    await until('the reassign list', () => js(manage, '!document.getElementById("missing").hidden'));
    await js(manage, 'document.querySelector("#missing-list button").click(); 0');
    await js(manage, `(() => { const s = document.querySelector('[data-key="props.sensor"]');
      s.value = 'slot:cpuTemp'; s.dispatchEvent(new Event('input')); })(); 0`);
    await until('reassigned', () => js(manage, 'document.getElementById("missing").hidden'));
    ok('export and import work, and a missing sensor can be reassigned');

    fs.writeFileSync(importFrom, '{"format":"aio-lcd-dashboard"');
    await click(manage, 'btn-import');
    await until('the refusal', async () => /damaged/.test(await badge(manage, 'notice')));
    assert.strictEqual(await current(), 'From another PC');
    ok('a damaged package is refused without changing anything');
    manage.close();
  }

  assert.deepStrictEqual(problems, []);
  ok('no console errors');
  app.quit();
  setTimeout(() => app.exit(0), 3000);
}
