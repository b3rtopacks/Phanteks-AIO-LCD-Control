'use strict';
/*
 * Is the panel accepting and displaying frames right now?
 *
 * Bypasses the whole app: opens the device, sends three solid colours a second
 * apart, closes. If the screen changes colour the transport and the panel are
 * both fine and the fault is in what the app is choosing to send. If it does
 * not, the fault is below the app.
 *
 * Read-only apart from the frames themselves - no forbidden commands, nothing
 * persistent, and the next thing the app sends replaces it.
 */

const jpeg = require('jpeg-js');
const { LcdDisplay, WIDTH, HEIGHT } = require('../src/display');

function solid(r, g, b) {
  const data = Buffer.alloc(WIDTH * HEIGHT * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return jpeg.encode({ data, width: WIDTH, height: HEIGHT }, 80).data;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const d = new LcdDisplay();
  d.open();
  console.log('opened, _videoMode =', d._videoMode, '(null = unknown, correct)');
  await d.configure({ brightness: 100, flipped: false });

  const steps = [
    ['RED', solid(220, 0, 0)],
    ['GREEN', solid(0, 180, 0)],
    ['BLUE', solid(0, 60, 230)],
  ];

  for (const [name, frame] of steps) {
    const t = Date.now();
    try {
      await d.showEncoded(frame);
      console.log(`  ${name.padEnd(6)} accepted in ${Date.now() - t}ms`);
    } catch (err) {
      console.log(`  ${name.padEnd(6)} FAILED: ${err.message.split('\n')[0]}`);
    }
    await wait(1500);
  }

  d.close();
  console.log('closed. The panel should have gone red, then green, then blue.');
})().catch((e) => {
  console.log('COULD NOT OPEN THE PANEL:', e.message.split('\n')[0]);
  process.exit(1);
});
