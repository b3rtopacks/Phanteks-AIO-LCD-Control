'use strict';
/**
 * Render the control window and the panel theme to PNGs.
 *
 * Useful for reviewing the design without a cooler attached, and for checking
 * layout changes without staring at a 6-inch screen across the desk.
 *
 *   npx electron scripts/screenshots.js
 */

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'screenshots');

const SHOTS = [
  {
    name: 'control.png',
    page: path.join(ROOT, 'src', 'control', 'index.html'),
    preload: path.join(__dirname, 'stub-control-preload.js'),
    width: 1080,
    height: 720,
  },
  ...['default', 'clock', 'dashboard', 'minimal', 'alarm', 'split', 'media'].map((theme) => ({
    name: `theme-${theme}.png`,
    page: path.join(ROOT, 'themes', theme, 'index.html'),
    preload: path.join(__dirname, 'stub-theme-preload.js'),
    width: 1480,
    height: 720,
  })),
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function capture(shot) {
  const win = new BrowserWindow({
    width: shot.width,
    height: shot.height,
    useContentSize: true,
    show: false,
    frame: false,
    backgroundColor: '#0b0e14',
    webPreferences: {
      preload: shot.preload,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  try {
    await win.loadFile(shot.page);
    // Let fonts settle and the stubbed data land.
    await wait(700);

    const image = await win.webContents.capturePage();
    const out = path.join(OUT_DIR, shot.name);
    fs.writeFileSync(out, image.toPNG());
    console.log(`${shot.name}  ${shot.width}x${shot.height}`);
  } catch (err) {
    console.error(`${shot.name} FAILED: ${err.message}`);
  } finally {
    win.destroy();
    // Tearing a window down while the next one loads can abort that load.
    await wait(400);
  }
}

// Destroying one window between captures leaves zero windows open, and the
// default response to that is to quit - which would end the run after the
// first shot.
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const shot of SHOTS) {
    await capture(shot);
  }
  app.quit();
});
