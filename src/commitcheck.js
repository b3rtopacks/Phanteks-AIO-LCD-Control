'use strict';
/**
 * One question, one answer: does re-sending the CONFIG commit a new image?
 *
 * An image alone never appears on the panel. Selecting the layout definitely
 * commits it but re-composites, which flickers on a stream. If the config
 * commits instead, the app can stream smoothly.
 *
 * This alternates two solid full-screen colours, committing only with config.
 * If the panel alternates, config commits. If it freezes on the first colour,
 * it does not. Nothing subtle to judge.
 *
 * SAFETY: uses only LcdImage (40), LcdDetail (42) and LcdInfo (48), with the
 * framing and value ranges NexLinq itself uses.
 */

const jpeg = require('jpeg-js');
const { LcdDevice } = require('./device');
const P = require('./protocol');

const WIDTH = P.DEFAULT_SCREEN_HEIGHT; // 1480
const HEIGHT = P.SCREEN_WIDTH; // 720
const DIRECTION = 0;
const SWAPS = 8;
const HOLD_MS = 1200;

function solid(r, g, b) {
  const data = Buffer.alloc(WIDTH * HEIGHT * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return jpeg.encode({ data, width: WIDTH, height: HEIGHT }, 70).data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const config = (device) =>
  device.setConfig({ power: 1, brightness: 100, bgMode: 0, direction: DIRECTION });

async function main() {
  console.log('Encoding two solid colours...');
  const colours = [
    { name: 'RED', image: solid(210, 30, 30) },
    { name: 'BLUE', image: solid(30, 70, 220) },
  ];

  const device = new LcdDevice();
  device.open();

  try {
    // Establish background-image mode with a layout commit, once.
    await config(device);
    await device.sendImage(colours[0].image, P.BG_SLOT);
    await device.setLayout(P.LAYOUT_FULLSCREEN, 200);
    console.log('\nPanel should now be RED (committed with the layout).');
    await sleep(1500);

    console.log('\nNow alternating RED and BLUE, committing with CONFIG only.');
    console.log('Watch the panel for about 10 seconds.\n');

    for (let i = 0; i < SWAPS; i++) {
      const colour = colours[(i + 1) % 2];
      await device.sendImage(colour.image, P.BG_SLOT);
      await config(device);
      console.log(`  sent ${colour.name}`);
      await sleep(HOLD_MS);
    }

    console.log('\nDid the panel ALTERNATE between red and blue?');
    console.log('  yes -> config commits, and streaming will be smooth');
    console.log('  no (stuck on red) -> only the layout commits');
  } finally {
    device.close();
  }
}

main()
  .catch((err) => {
    console.error('\nFAILED:', err.message);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
