'use strict';
/**
 * Pin down the rotation offset, using one unambiguous cue.
 *
 * direction 3 with a 720x1480 render already produces a ROUND circle, so the
 * aspect ratio is correct and only the rotation is unresolved. A corner square
 * is symmetric and easy to misread; an arrow is not.
 *
 * All four steps use the same direction and render size, and differ only in
 * which way the arrow is drawn in the source image. Whichever one LOOKS like it
 * points up the panel tells us the rotation to bake into the renderer - no
 * geometry reasoning required, and no resampling to muddy the result.
 */

const { LcdDevice } = require('./device');
const { buildOrientationPattern } = require('./pattern');
const P = require('./protocol');

const WIDTH = P.SCREEN_WIDTH; // 720
const HEIGHT = P.DEFAULT_SCREEN_HEIGHT; // 1480
const DIRECTION = 3; // the setting that rendered a round circle
const HOLD_MS = 8000;

const VARIANTS = [
  { colour: 'red', arrow: 'up' },
  { colour: 'green', arrow: 'right' },
  { colour: 'purple', arrow: 'down' },
  { colour: 'orange', arrow: 'left' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log('Encoding arrow patterns...');
  for (const v of VARIANTS) {
    v.image = buildOrientationPattern(WIDTH, HEIGHT, v.colour, v.arrow);
  }

  const device = new LcdDevice();
  device.open();

  console.log(`\nAll four use direction=${DIRECTION}, render ${WIDTH}x${HEIGHT}.`);
  console.log('Only the arrow direction in the source image changes.\n');
  console.log('ONE question: which colour has the arrow pointing UP the panel,');
  console.log('toward the top as you look at it?\n');

  try {
    await device.setConfig({
      power: 1,
      brightness: 100,
      bgMode: 0,
      direction: DIRECTION,
    });

    for (const [i, v] of VARIANTS.entries()) {
      console.log(
        `[${i + 1}/4] ${v.colour.toUpperCase().padEnd(7)} arrow drawn pointing ${v.arrow.toUpperCase()}`
      );
      await device.sendImage(v.image, P.BG_SLOT);
      await device.setLayout(P.LAYOUT_FULLSCREEN);
      await sleep(HOLD_MS);
    }

    console.log('\nDone. Which colour looked like it pointed UP?');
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
