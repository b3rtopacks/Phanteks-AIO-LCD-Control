'use strict';
/** Diagnose why the gauge rings render empty. */

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1480,
    height: 720,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'stub-theme-preload.js'),
      contextIsolation: true,
    },
  });

  await win.loadFile(path.join(ROOT, 'themes', 'dashboard', 'index.html'));
  await new Promise((r) => setTimeout(r, 900));

  const result = await win.webContents.executeJavaScript(`
    (() => {
      const fill = document.getElementById('ring-cpu');
      if (!fill) return { error: 'ring-cpu not found' };
      const cs = getComputedStyle(fill);
      return {
        inlineDashoffset: fill.style.strokeDashoffset || '(none)',
        computedDasharray: cs.strokeDasharray,
        computedDashoffset: cs.strokeDashoffset,
        computedStroke: cs.stroke,
        strokeWidth: cs.strokeWidth,
        totalLength: fill.getTotalLength ? fill.getTotalLength().toFixed(2) : 'n/a',
        bbox: JSON.stringify(fill.getBoundingClientRect()),
        panelDefined: typeof window.Panel,
      };
    })()
  `);

  console.log(JSON.stringify(result, null, 2));

  // Crop the CPU gauge so the arc can be seen at a useful size.
  const img = await win.webContents.capturePage({ x: 100, y: 310, width: 210, height: 210 });
  fs.writeFileSync(path.join(ROOT, "screenshots", "ring-crop.png"), img.toPNG());
  console.log("wrote screenshots/ring-crop.png");
  win.destroy();
  app.quit();
});
