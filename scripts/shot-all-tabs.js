'use strict';
/**
 * Screenshot every tab of the control window in one run.
 *
 * One Electron launch rather than five, and a longer settle before each
 * capture: capturePage can return the previous frame if it is called too soon
 * after a tab switch, which produced a screenshot of the Content tab labelled
 * as the App tab and cost a round of confusion.
 */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const TABS = ['content', 'readouts', 'display', 'rgb', 'app'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({
    width: 1080, height: 820, show: false, useContentSize: true,
    webPreferences: {
      preload: path.join(ROOT, 'scripts', 'stub-control-preload.js'),
      contextIsolation: true, sandbox: false,
    },
  });

  // A throw during boot leaves half the UI unwired, which reads as a layout
  // bug rather than a crash. Surface it.
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[renderer] ' + message);
  });

  await win.loadFile(path.join(ROOT, 'src', 'control', 'index.html'));
  await wait(1500);

  for (const tab of TABS) {
    const active = await win.webContents.executeJavaScript(
      `(() => {
         const t = document.querySelector('.tab[data-tab="${tab}"]');
         if (!t) return 'no such tab';
         t.click();
         const p = document.querySelector('.tabpanel.active');
         return p ? p.dataset.panel : 'none';
       })()`
    );
    await wait(1600);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, `tab-${tab}.png`), img.toPNG());
    console.log(`${tab}: active=${active} -> tab-${tab}.png`);
  }

  win.destroy();
  app.quit();
});
