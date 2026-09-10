'use strict';
/*
 * Watch what MSI Center actually changes, byte for byte.
 *
 * MSI Center can set this board's lighting and this app cannot, which means
 * the fault is in what we write rather than in the hardware. Rather than guess
 * at the format again, snapshot every readable feature report, wait for MSI
 * Center to change the colour, snapshot again, and print the difference.
 *
 * Whatever bytes move are the ones that matter. Anything we are not already
 * writing is the bug.
 *
 * READ-ONLY. This never writes to the controller.
 */
const HID = require('node-hid');

const VENDOR_ID = 0x0db0;
const PRODUCT_ID = 0x0076;
const REPORTS = [0x50, 0x51, 0x90, 0x91, 0x92, 0x93, 0xb0, 0xb1, 0xb2, 0xb3];
const POLL_MS = 1000;
const GIVE_UP_MS = 180000;

const hex = (b) => Buffer.from(b).toString('hex');

function snapshot() {
  const device = HID.devices().find(
    (d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID
  );
  if (!device) throw new Error('Mystic Light controller not found');

  const handle = new HID.HID(device.path);
  const out = {};
  try {
    for (const id of REPORTS) {
      try {
        const r = handle.getFeatureReport(id, 761);
        if (r && r.length) out[id] = Buffer.from(r);
      } catch { /* not readable, skip */ }
    }
  } finally {
    try { handle.close(); } catch { /* already gone */ }
  }
  return out;
}

/** Byte positions where two buffers differ. */
function changedBytes(a, b) {
  const diffs = [];
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) diffs.push({ at: i, from: a[i], to: b[i] });
  }
  return diffs;
}

/** Which 20-byte zone block a byte at `at` falls in, for report 0x90's layout. */
function locate(at) {
  if (at === 0) return 'report id';
  const zone = Math.floor((at - 1) / 20);
  const off = (at - 1) % 20;
  const FIELDS = {
    0: 'unknown[0]', 1: 'unknown[1]', 2: 'unknown[2]', 3: 'unknown[3]',
    4: 'MODE', 5: 'colour1.r', 6: 'colour1.g', 7: 'colour1.b', 8: 'colour1.pad',
    9: 'colour2.r', 10: 'colour2.g', 11: 'colour2.b', 12: 'colour2.pad',
    13: 'unknown[13]', 14: 'unknown[14]', 15: 'unknown[15]', 16: 'unknown[16]',
    17: 'unknown[17]', 18: 'SPEED', 19: 'unknown[19]',
  };
  return `zone ${zone} byte ${off} (${FIELDS[off] || '?'})`;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('Reading the controller...\n');
  const before = snapshot();
  for (const [id, buf] of Object.entries(before)) {
    console.log(`  report 0x${Number(id).toString(16)}  ${buf.length} bytes`);
  }

  console.log('\n' + '='.repeat(62));
  console.log('NOW: change the lighting colour in MSI Center.');
  console.log('Pick something obvious - bright green or blue, not red.');
  console.log('='.repeat(62));
  console.log('\nWatching for a change (up to 3 minutes)...\n');

  const startedAt = Date.now();
  while (Date.now() - startedAt < GIVE_UP_MS) {
    await wait(POLL_MS);

    let after;
    try {
      after = snapshot();
    } catch {
      continue; // MSI Center may hold the device briefly while writing
    }

    const moved = [];
    for (const id of Object.keys(before)) {
      if (!after[id]) continue;
      const diffs = changedBytes(before[id], after[id]);
      if (diffs.length) moved.push({ id: Number(id), diffs });
    }
    if (!moved.length) continue;

    console.log('CHANGED.\n');
    for (const { id, diffs } of moved) {
      console.log(`report 0x${id.toString(16)} - ${diffs.length} bytes changed`);
      // Only 0x90's zone layout is known; annotate that one.
      const annotate = id === 0x90;
      for (const d of diffs.slice(0, 40)) {
        const where = annotate ? locate(d.at) : `byte ${d.at}`;
        console.log(
          `   ${String(d.at).padStart(4)}  ${d.from.toString(16).padStart(2, '0')}` +
          ` -> ${d.to.toString(16).padStart(2, '0')}   ${where}`
        );
      }
      if (diffs.length > 40) console.log(`   ... and ${diffs.length - 40} more`);
      console.log();
    }

    if (before[0x90] && after[0x90]) {
      console.log('Report 0x90, zone 0, before and after:');
      console.log('  before: ' + hex(before[0x90].slice(1, 21)).replace(/(..)/g, '$1 '));
      console.log('  after:  ' + hex(after[0x90].slice(1, 21)).replace(/(..)/g, '$1 '));
    }
    return;
  }

  console.log('No change seen in 3 minutes.');
  console.log('If MSI Center did change the colour, it is writing somewhere');
  console.log('these feature reports do not reflect.');
})().catch((e) => {
  console.log('FAILED:', e.message.split('\n')[0]);
  process.exitCode = 1;
});
