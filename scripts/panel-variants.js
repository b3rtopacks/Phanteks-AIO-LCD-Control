'use strict';
/*
 * Which commit sequence actually makes the panel redraw?
 *
 * The panel is acknowledging frames but showing an old one, so a transfer
 * succeeding tells us nothing. Three variants, each a distinct colour, ten
 * seconds apart so they can be told apart by eye:
 *
 *   RED    background image only, no media widget touched  (behaviour before
 *          the "establish the mode" change)
 *   GREEN  media widget set to mode 0 first                (current behaviour)
 *   BLUE   media widget set to mode 255 first              ("no media", per the
 *          protocol note in buildMediaWidgetPacket)
 *
 * Whichever colour appears is the sequence that works.
 */

const jpeg = require('jpeg-js');
const { LcdDisplay, WIDTH, HEIGHT } = require('../src/display');
const P = require('../src/protocol');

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
  await d.configure({ brightness: 100, flipped: false });
  console.log('opened and configured\n');

  // --- RED: no media widget at all ---
  d._videoMode = false; // skip resetMedia
  console.log('A) RED  - background only, media widget untouched');
  await d.showEncoded(solid(220, 0, 0));
  console.log('   sent. watch the panel for 10s');
  await wait(10000);

  // --- GREEN: media widget mode 0 (what the app does now) ---
  console.log('B) GREEN - media widget mode 0, then background');
  await d.device.setMediaWidget(
    { layoutIndex: P.LAYOUT_FULLSCREEN, index: 0, count: 1, mode: 0 }, 200
  );
  d._videoMode = false;
  d._layoutSelected = false;
  await d.showEncoded(solid(0, 180, 0));
  console.log('   sent. watch the panel for 10s');
  await wait(10000);

  // --- BLUE: media widget mode 255 ("no media") ---
  console.log('C) BLUE - media widget mode 255, then background');
  await d.device.setMediaWidget(
    { layoutIndex: P.LAYOUT_FULLSCREEN, index: 0, count: 1, mode: 255 }, 200
  );
  d._videoMode = false;
  d._layoutSelected = false;
  await d.showEncoded(solid(0, 60, 230));
  console.log('   sent. watch the panel for 10s');
  await wait(10000);

  d.close();
  console.log('\ndone. Which colours appeared, and in what order?');
})().catch((e) => {
  console.log('FAILED:', e.message.split('\n')[0]);
  process.exit(1);
});
