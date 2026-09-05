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
  await win.loadFile(path.join(ROOT, 'src', 'control', 'index.html'));
  await wait(700);
  const tab = process.env.AIO_TAB || 'rgb';
  await win.webContents.executeJavaScript(
    `document.querySelector('.tab[data-tab="${tab}"]').click();`
  );
  await wait(900);
  // Also exercise the rejected-write path, since that is the state the user
  // will actually meet until the controller accepts writes again.
  if (process.env.AIO_TAB_APPLY === '1') {
    await win.webContents.executeJavaScript(`document.getElementById('btn-rgb-apply').click();`);
    await wait(900);
  }
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, process.env.AIO_SHOT_NAME || `tab-${tab}.png`), img.toPNG());
  console.log('wrote', process.env.AIO_SHOT_NAME || `tab-${tab}.png`);
  win.destroy();
  app.quit();
});
