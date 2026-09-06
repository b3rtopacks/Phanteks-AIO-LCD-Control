'use strict';
/* Screenshot one tab of the control window. AIO_TAB picks it. */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({
    width: 1080, height: 720, show: false, useContentSize: true,
    webPreferences: {
      preload: path.join(ROOT, 'scripts', 'stub-control-preload.js'),
      contextIsolation: true, sandbox: false,
    },
  });

  // Surface renderer errors: a throw during boot silently leaves half the UI
  // unwired, which looks like a layout bug rather than a crash.
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[renderer] ' + message);
  });

  await win.loadFile(path.join(ROOT, 'src', 'control', 'index.html'));
  await wait(1200);

  const tab = process.env.AIO_TAB || 'rgb';
  const clicked = await win.webContents.executeJavaScript(
    `(() => {
       const t = document.querySelector('.tab[data-tab="${tab}"]');
       if (!t) return 'no such tab';
       t.click();
       const active = document.querySelector('.tabpanel.active');
       return active ? active.dataset.panel : 'none active';
     })()`
  );
  console.log('after click, active panel:', clicked);

  await wait(900);
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, process.env.AIO_SHOT_NAME || `tab-${tab}.png`), img.toPNG());
  console.log('wrote', process.env.AIO_SHOT_NAME || `tab-${tab}.png`);
  win.destroy();
  app.quit();
});
