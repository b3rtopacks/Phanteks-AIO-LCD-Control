'use strict';
/*
 * Find out which lighting modes this controller actually has.
 *
 * The live block's first byte is a mode selector - it reads 05 with the board
 * doing plain static colour. What the other values mean is not documented, and
 * the community mappings for Mystic Light vary by board, so rather than borrow
 * a table and label guesses as facts, ask the hardware.
 *
 *   probe  (default)  write each value, read it back, keep the ones that stick.
 *                     Fast, and needs nobody watching.
 *   walk              hold each accepted mode for a few seconds so it can be
 *                     named by looking at the board.
 *
 * The original mode and colours are written back at the end, including on
 * Ctrl-C. Nothing here is persistent anyway - the controller returns to
 * firmware state at boot.
 */
const HID = require('node-hid');

const VENDOR_ID = 0x0db0;
const PRODUCT_ID = 0x0076;
const REPORT = 0x50;
const BLOCK_AT = 273;
const OFF_MODE = 0;
const LEN = 761;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function open() {
  const d = HID.devices().find((x) => x.vendorId === VENDOR_ID && x.productId === PRODUCT_ID);
  if (!d) throw new Error('Mystic Light controller not found');
  return new HID.HID(d.path);
}

const readReport = (h) => Buffer.from(h.getFeatureReport(REPORT, LEN));

function setMode(h, value) {
  const out = readReport(h);
  out[BLOCK_AT + OFF_MODE] = value;
  h.sendFeatureReport(out);
}

const OFF_COLOURS = 1;
const ZONES = 3;

/** Paint all three zones one colour, leaving mode and everything else alone. */
function setColour(h, rgb) {
  const out = readReport(h);
  for (let i = 0; i < ZONES; i++) {
    const at = BLOCK_AT + OFF_COLOURS + i * 3;
    out[at] = rgb[0];
    out[at + 1] = rgb[1];
    out[at + 2] = rgb[2];
  }
  h.sendFeatureReport(out);
}

/**
 * Blink the mode number onto the board before showing it.
 *
 * Whoever is watching the lights is not watching this console, so counting
 * four-second intervals would be the only way to tell which mode is on screen.
 * Blinking `value + 1` times first removes the guesswork: count the flashes,
 * and mode 0 is one flash. Held at a known static mode so an animated one
 * cannot swallow the blinks.
 */
async function announce(h, value) {
  setMode(h, 5);
  await wait(150);
  for (let i = 0; i <= value; i++) {
    setColour(h, [255, 255, 255]);
    await wait(180);
    setColour(h, [0, 0, 0]);
    await wait(240);
  }
  await wait(500);
}

(async () => {
  const mode = (process.argv[2] || 'probe').toLowerCase();
  const upTo = Number(process.argv[3] || 31);

  const h = open();
  const original = readReport(h);
  const originalMode = original[BLOCK_AT + OFF_MODE];

  const restore = () => {
    try { h.sendFeatureReport(Buffer.from(original)); } catch { /* closing anyway */ }
  };
  process.on('SIGINT', () => {
    console.log('\ninterrupted - restoring');
    restore();
    try { h.close(); } catch { /* already gone */ }
    process.exit(130);
  });

  /*
   * One mode, held long enough to actually watch.
   *
   * Five seconds is enough to notice that something is moving and not enough
   * to describe how - a slow pulse and a slow fade look identical over one
   * cycle.
   */
  if (mode === 'show') {
    const which = Number(process.argv[3]);
    const seconds = Number(process.argv[4] || 20);
    if (!Number.isInteger(which)) {
      console.log('usage: node rgb-modes.js show <mode> [seconds]');
      restore();
      try { h.close(); } catch { /* already gone */ }
      return;
    }
    console.log(`Mode ${which}, held for ${seconds}s. Counting it in now...
`);
    await announce(h, which);
    setMode(h, which);
    setColour(h, [255, 40, 0]);
    for (let left = seconds; left > 0; left--) {
      process.stdout.write(`  ${left}s remaining   `);
      await wait(1000);
    }
    console.log('\n');
    restore();
    console.log(`Restored mode ${originalMode} and the original colours.`);
    try { h.close(); } catch { /* already gone */ }
    return;
  }

  console.log(`Current mode: ${originalMode}`);
  console.log('The lights will change while this runs; everything is put back at the end.\n');

  try {
    if (mode === 'walk') {
      console.log('Each mode is introduced by white flashes: count them.');
      console.log('One flash = mode 0, two = mode 1, and so on. Then watch what');
      console.log('the board does for the five seconds after.'+String.fromCharCode(10));
    }

    const accepted = [];
    for (let value = 0; value <= upTo; value++) {
      if (mode === 'walk') await announce(h, value);
      setMode(h, value);
      if (mode === 'walk') setColour(h, [255, 40, 0]); // a colour that shows motion
      await wait(mode === 'walk' ? 5000 : 220);
      const got = readReport(h)[BLOCK_AT + OFF_MODE];

      if (got === value) {
        accepted.push(value);
        console.log(
          `  mode ${String(value).padStart(2)}  accepted` +
          (mode === 'walk' ? '   <-- what is the board doing?' : '')
        );
      } else {
        console.log(`  mode ${String(value).padStart(2)}  rejected (read back as ${got})`);
      }
    }

    console.log(`\n${accepted.length} of ${upTo + 1} values accepted: ${accepted.join(', ')}`);
    if (mode !== 'walk') {
      console.log('\nTo see what each one looks like, hold each for four seconds:');
      console.log('  node "' + __filename + '" walk');
    }
  } finally {
    restore();
    console.log(`\nRestored mode ${originalMode} and the original colours.`);
    try { h.close(); } catch { /* already gone */ }
  }
})().catch((e) => {
  console.log('FAILED:', e.message.split('\n')[0]);
  process.exitCode = 1;
});
