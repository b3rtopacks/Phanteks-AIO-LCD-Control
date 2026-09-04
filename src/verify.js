'use strict';
/**
 * Confirm the display layer renders upright in natural coordinates.
 *
 * Everything here is drawn in plain 1480x720 visible space - top-left is
 * top-left, up is up. If the rotation handling in display.js is right, the
 * panel shows exactly this, unrotated and undistorted.
 */

const { LcdDisplay } = require('./display');

function drawFrame(width, height) {
  const data = Buffer.alloc(width * height * 4);
  const put = (x, y, r, g, b) => {
    const i = (y * width + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };

  const cx = width / 2;
  const cy = height / 2;
  const radius = height * 0.34;
  const ring = 6;
  const corner = Math.round(height * 0.14);

  // Arrow: solid black triangle pointing at the top edge.
  const tipY = height * 0.12;
  const baseY = height * 0.46;
  const half = height * 0.16;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Horizontal gradient so left/right is distinguishable too.
      const t = x / (width - 1);
      let r = Math.round(20 + 30 * (1 - t));
      let g = Math.round(30 + 60 * (1 - t));
      let b = Math.round(70 + 150 * (1 - t));

      // Circle outline - round means correct aspect.
      if (Math.abs(Math.hypot(x - cx, y - cy) - radius) < ring) {
        [r, g, b] = [255, 255, 255];
      }

      // Arrow pointing up.
      if (y >= tipY && y <= baseY) {
        const k = (y - tipY) / (baseY - tipY);
        if (Math.abs(x - cx) < half * k) [r, g, b] = [0, 0, 0];
      }

      // Corner blocks: TL red, TR green, BL blue, BR white.
      const top = y < corner;
      const bottom = y >= height - corner;
      const left = x < corner;
      const right = x >= width - corner;
      if (top && left) [r, g, b] = [230, 40, 40];
      else if (top && right) [r, g, b] = [40, 210, 90];
      else if (bottom && left) [r, g, b] = [50, 110, 255];
      else if (bottom && right) [r, g, b] = [245, 245, 245];

      // 2px white border to expose cropping.
      if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) {
        [r, g, b] = [255, 255, 255];
      }

      put(x, y, r, g, b);
    }
  }
  return data;
}

async function main() {
  const display = new LcdDisplay();
  console.log(`Drawing in visible space: ${display.width}x${display.height}`);

  const frame = drawFrame(display.width, display.height);

  display.open();
  try {
    const started = Date.now();
    const bytes = await display.show(frame);
    const ms = Date.now() - started;
    console.log(`Sent ${bytes} bytes in ${ms}ms.\n`);
    console.log('Expected on the panel, read naturally:');
    console.log('  - BLACK ARROW pointing UP');
    console.log('  - a ROUND circle (not an oval)');
    console.log('  - corners: TL red, TR green, BL blue, BR white');
    console.log('  - white border visible on all four edges');
    console.log('  - background brighter on the LEFT');
  } finally {
    display.close();
  }
}

main()
  .catch((err) => {
    console.error('\nFAILED:', err.message);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
