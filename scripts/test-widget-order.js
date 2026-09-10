'use strict';
/**
 * Exercise the widget order list: drag, keyboard, remove, and the tick
 * handler's promise not to re-sort.
 *
 * Runs the real control page against the stub bridge, so this covers the
 * actual event wiring rather than a reimplementation of it.
 */
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
process.env.AIO_MODE = 'media';

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1080, height: 820, show: false,
    webPreferences: {
      preload: path.join(ROOT, 'scripts', 'stub-control-preload.js'),
      contextIsolation: true, sandbox: false,
    },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[renderer] ' + message);
  });
  await win.loadFile(path.join(ROOT, 'src', 'control', 'index.html'));
  await wait(1400);

  const results = await win.webContents.executeJavaScript(`(async () => {
    const out = [];
    const order = () => [...document.querySelectorAll('#widget-order .wchip .wchip-name')]
      .map((n) => n.textContent);
    const chips = () => [...document.querySelectorAll('#widget-order .wchip')];
    const settle = () => new Promise((r) => setTimeout(r, 220));

    out.push(['initial', order().join(' | ')]);

    // --- keyboard: move the first chip one to the right
    const before = order();
    chips()[0].focus();
    chips()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
    const afterKey = order();
    out.push(['ArrowRight on #1', afterKey.join(' | ')]);
    out.push(['swapped first two?', String(afterKey[0] === before[1] && afterKey[1] === before[0])]);

    // --- keyboard: cannot walk off the left edge
    chips()[0].focus();
    chips()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await settle();
    out.push(['ArrowLeft at edge is a no-op', String(order().join('|') === afterKey.join('|'))]);

    // --- drag: last chip onto the first slot
    const dt = new DataTransfer();
    const list = chips();
    const last = list.length - 1;
    const lastName = order()[last];
    list[last].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    list[0].dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    list[0].dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    await settle();
    out.push(['dragged last to front', order().join(' | ')]);
    out.push(['last is now first?', String(order()[0] === lastName)]);

    // --- ticking a new widget appends rather than re-sorting
    const custom = order();
    const box = [...document.querySelectorAll('#widget-list input[type=checkbox]')]
      .find((b) => !b.checked);
    const boxName = box.parentElement.querySelector('span').childNodes[0].textContent.trim();
    box.click();
    await settle();
    const afterTick = order();
    out.push(['ticked "' + boxName + '"', afterTick.join(' | ')]);
    out.push(['custom order preserved?', String(
      afterTick.slice(0, custom.length).join('|') === custom.join('|')
    )]);
    out.push(['new one appended at end?', String(afterTick.length === custom.length + 1)]);

    // --- the x button removes
    const removing = order()[0];
    document.querySelector('#widget-order .wchip .wchip-x').click();
    await settle();
    out.push(['removed "' + removing + '"', order().join(' | ')]);
    out.push(['gone?', String(!order().includes(removing))]);

    // ---------------- placement presets ----------------
    const cards = () => [...document.querySelectorAll('#overlay-presets .preset')];
    const named = (n) => cards().find((c) => c.textContent.includes(n));
    const sel = (id) => document.getElementById(id).value;

    named('Right rail').click();
    await settle();
    out.push(['Right rail sets the controls',
      [sel('overlay-layout'), sel('overlay-position'), sel('overlay-align')].join('/')]);
    out.push(['applied rail/middle/right?', String(
      sel('overlay-layout') === 'rail' &&
      sel('overlay-position') === 'middle' &&
      sel('overlay-align') === 'right'
    )]);
    out.push(['Right rail card is active?', String(named('Right rail').classList.contains('active'))]);
    out.push(['only one card active?', String(cards().filter((c) => c.classList.contains('active')).length === 1)]);

    // Nudging a control by hand must un-highlight the preset rather than
    // keep claiming the panel still looks like it.
    const pos = document.getElementById('overlay-position');
    pos.value = 'top';
    pos.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    out.push(['nudge un-highlights that card?',
      String(!named('Right rail').classList.contains('active'))]);
    out.push(['no card claims to be active?', String(
      cards().filter((c) => c.classList.contains('active')).length === 0
    )]);

    // Big dials switches style as well as placement.
    named('Big dials').click();
    await settle();
    out.push(['Big dials sets style/size', sel('overlay-style') + '/' + sel('overlay-size')]);
    out.push(['ring + large?', String(sel('overlay-style') === 'ring' && sel('overlay-size') === 'large')]);

    return out;
  })()`);

  let failed = 0;
  for (const [label, value] of results) {
    if (value === 'false') failed++;
    console.log(`${value === 'false' ? 'FAIL' : '    '}  ${label}: ${value}`);
  }
  console.log(failed ? `\n${failed} FAILED` : '\nall assertions passed');

  win.destroy();
  app.quit();
  process.exitCode = failed ? 1 : 0;
});
