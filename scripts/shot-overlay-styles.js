'use strict';
/*
 * Render the media overlay once, in the style given by env vars.
 *
 * One window per run: creating and destroying several in a row raced the
 * loader and failed with ERR_FAILED on the second.
 */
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
    width: 1480, height: 720, show: false, useContentSize: true,
    webPreferences: {
      preload: path.join(ROOT, 'scripts', 'stub-theme-preload.js'),
      contextIsolation: true, sandbox: false,
    },
  });
  await win.loadFile(path.join(ROOT, 'themes', 'media', 'index.html'));
  await wait(1500);
  const img = await win.webContents.capturePage();
  const name = process.env.AIO_SHOT_NAME || 'overlay.png';
  fs.writeFileSync(path.join(OUT, name), img.toPNG());
  console.log('wrote', name);
  win.destroy();
  app.quit();
});
