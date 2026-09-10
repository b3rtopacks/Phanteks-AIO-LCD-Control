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

  console.log(`Current mode: ${originalMode}`);
  console.log('The lights will change while this runs; everything is put back at the end.\n');

  try {
    const accepted = [];
    for (let value = 0; value <= upTo; value++) {
      setMode(h, value);
      await wait(mode === 'walk' ? 4000 : 220);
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
