'use strict';
/* Put the controller back exactly as the backup found it. */
const HID = require('node-hid');
const fs = require('fs');
const path = require('path');

const FILE = path.join(process.env.APPDATA, 'aio-lcd', 'mysticlight-backup.json');
const snap = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const d = HID.devices().find((x) => x.vendorId === 0x0db0 && x.productId === 0x0076);
if (!d) { console.log('device not found'); process.exit(1); }
const h = new HID.HID(d.path);

// Only the config reports are written back. The aliased 0xb0-0xb3 views are
// skipped: they mirror 0x93 rather than being state of their own.
for (const id of [0x90, 0x91, 0x92, 0x93]) {
  const hex = snap.reports[id];
  if (!hex) continue;
  try {
    h.sendFeatureReport(Buffer.from(hex, 'hex'));
    console.log(`restored 0x${id.toString(16)}`);
  } catch (e) {
    console.log(`0x${id.toString(16)} failed: ${e.message.split('\n')[0]}`);
  }
}
h.close();
console.log('done');
