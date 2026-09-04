'use strict';
/**
 * Inspect a rendered element in a theme.
 *   npx electron scripts/inspect-el.js <theme> <elementId>
 */

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
app.on('window-all-closed', () => {});

const theme = process.argv[2] || 'clock';
const id = process.argv[3] || 'cpu-bar';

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

  await win.loadFile(path.join(ROOT, 'themes', theme, 'index.html'));
  await new Promise((r) => setTimeout(r, 900));

  const result = await win.webContents.executeJavaScript(`
    (() => {
      const el = document.getElementById(${JSON.stringify(id)});
      if (!el) return { error: 'not found: ' + ${JSON.stringify(id)} };
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        inlineWidth: el.style.width || '(none)',
        computedWidth: cs.width,
        computedBackground: cs.backgroundColor || cs.background,
        rect: { w: Math.round(r.width), h: Math.round(r.height) },
        parentRect: (() => { const p = el.parentElement.getBoundingClientRect();
                             return { w: Math.round(p.width), h: Math.round(p.height) }; })(),
        parentClass: el.parentElement.className,
      };
    })()
  `);

  console.log(JSON.stringify(result, null, 2));

  // Crop tightly around the element so small details are actually visible.
  const box = await win.webContents.executeJavaScript(`(() => { const e = document.getElementById(${JSON.stringify(id)}); const r = e.parentElement.getBoundingClientRect(); return { x: Math.max(0, Math.round(r.x) - 10), y: Math.max(0, Math.round(r.y) - 30), width: Math.round(r.width) + 20, height: Math.round(r.height) + 60 }; })()`);
  const img = await win.webContents.capturePage(box);
  fs.writeFileSync(path.join(ROOT, "screenshots", "el-crop.png"), img.toPNG());
  console.log("wrote screenshots/el-crop.png", JSON.stringify(box));
  win.destroy();
  app.quit();
});
