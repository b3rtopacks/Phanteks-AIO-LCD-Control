'use strict';
/*
 * Try the write path MSI Center actually uses.
 *
 * Report 0x90 - which this project has read and written all along - does not
 * reflect the lighting: MSI Center set the LEDs green and 0x90 still read red.
 * The live colour is in report 0x50/0x51 at offset 274, three RGB triplets,
 * inside a 16-byte block whose mode byte reads 05.
 *
 * This changes ONLY those nine bytes, leaving every other byte exactly as read,
 * then reads back to see whether it took. The full report is saved first and
 * restored on request, and the colours are volatile anyway - a reboot returns
 * whatever the firmware holds.
 */
const HID = require('node-hid');
const fs = require('fs');
const path = require('path');

const VENDOR_ID = 0x0db0;
const PRODUCT_ID = 0x0076;
const LIVE_REPORTS = [0x50, 0x51];
const COLOUR_AT = 274;
const TRIPLETS = 3;

const BACKUP = path.join(process.env.APPDATA, 'aio-lcd', 'mysticlight-0x50-before.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (b, at) => b.slice(at, at + TRIPLETS * 3).toString('hex').replace(/(..)/g, '$1 ');

function open() {
  const d = HID.devices().find((x) => x.vendorId === VENDOR_ID && x.productId === PRODUCT_ID);
  if (!d) throw new Error('Mystic Light controller not found');
  return new HID.HID(d.path);
}

/** Write `rgb` into every triplet of `report`, leaving all else untouched. */
function writeColour(handle, report, rgb) {
  const before = Buffer.from(handle.getFeatureReport(report, 761));
  const out = Buffer.from(before); // exact copy: change nothing but the colour
  for (let t = 0; t < TRIPLETS; t++) {
    out[COLOUR_AT + t * 3] = rgb[0];
    out[COLOUR_AT + t * 3 + 1] = rgb[1];
    out[COLOUR_AT + t * 3 + 2] = rgb[2];
  }
  handle.sendFeatureReport(out);
  return before;
}

(async () => {
  const target = process.argv[2] || '#1e6fff';
  const m = /^#?([0-9a-f]{6})$/i.exec(target);
  if (!m) { console.log('usage: node rgb-write-test.js [#rrggbb]'); process.exitCode = 1; return; }
  const rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));

  const handle = open();
  try {
    const saved = {};
    for (const id of LIVE_REPORTS) {
      saved[id] = Buffer.from(handle.getFeatureReport(id, 761)).toString('hex');
    }
    fs.mkdirSync(path.dirname(BACKUP), { recursive: true });
    fs.writeFileSync(BACKUP, JSON.stringify({ takenAt: new Date().toISOString(), reports: saved }, null, 2));
    console.log('backed up 0x50/0x51 to:\n  ' + BACKUP + '\n');

    for (const id of LIVE_REPORTS) {
      const label = '0x' + id.toString(16);
      const before = writeColour(handle, id, rgb);
      await wait(400);
      const after = Buffer.from(handle.getFeatureReport(id, 761));

      const want = Buffer.from([rgb[0], rgb[1], rgb[2]]);
      const stuck = after.slice(COLOUR_AT, COLOUR_AT + 3).equals(want);

      console.log(`report ${label}`);
      console.log('  before: ' + show(before, COLOUR_AT));
      console.log('  after:  ' + show(after, COLOUR_AT));
      console.log('  ' + (stuck ? '*** COLOUR STUCK ***' : 'unchanged - write ignored'));
      console.log();
      if (stuck) {
        console.log('The write path is report ' + label + ', offset ' + COLOUR_AT + '.');
        return;
      }
    }

    console.log('Neither live report took the write.');
  } finally {
    try { handle.close(); } catch { /* already gone */ }
  }
})().catch((e) => {
  console.log('FAILED:', e.message.split('\n')[0]);
  process.exitCode = 1;
});
