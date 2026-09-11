'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');
// Relative to this file, so the repo works wherever it is cloned.
const ROOT = require('path').join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1080, height: 720, show: false, useContentSize: true,
    webPreferences: { preload: path.join(ROOT, 'scripts', 'stub-control-preload.js'), contextIsolation: true, sandbox: false },
  });
  await win.loadFile(path.join(ROOT, 'src', 'control', 'index.html'));
  await wait(800);
  await win.webContents.executeJavaScript(`document.querySelector('.tab[data-tab="rgb"]').click();`);
  await wait(700);
  const clicked = await win.webContents.executeJavaScript(
    `(async () => { const b = document.getElementById('btn-rgb-apply'); b.click(); await new Promise(r=>setTimeout(r,600));
      const n = document.getElementById('rgb-blocked');
      return { hidden: n.hidden, len: n.innerHTML.length, btn: b.textContent }; })()`
  );
  console.log('after apply:', JSON.stringify(clicked));
  await wait(300);
  fs.writeFileSync(path.join(ROOT, 'screenshots', 'tab-rgb-blocked.png'), (await win.webContents.capturePage()).toPNG());
  console.log('wrote tab-rgb-blocked.png');
  win.destroy(); app.quit();
});
