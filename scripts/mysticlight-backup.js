'use strict';
/*
 * Snapshot every readable Mystic Light feature report to disk.
 *
 * Taken BEFORE any write, so whatever we do to the controller can be undone
 * byte for byte. This is the motherboard's LED controller, not our own device,
 * and the user asked us not to break their hardware - a restore path is the
 * minimum price of writing to it at all.
 */
const HID = require('node-hid');
const fs = require('fs');
const path = require('path');

const OUT = path.join(process.env.APPDATA, 'aio-lcd', 'mysticlight-backup.json');

const d = HID.devices().find((x) => x.vendorId === 0x0db0 && x.productId === 0x0076);
if (!d) { console.log('device not found'); process.exit(1); }

const h = new HID.HID(d.path);
const snapshot = { takenAt: new Date().toISOString(), device: d.product, reports: {} };

for (const id of [0x50, 0x51, 0x90, 0x91, 0x92, 0x93, 0xb0, 0xb1, 0xb2, 0xb3]) {
  try {
    const r = h.getFeatureReport(id, 761);
    if (r && r.length) snapshot.reports[id] = Buffer.from(r).toString('hex');
  } catch { /* not readable */ }
}
h.close();

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(snapshot, null, 2));
console.log(`saved ${Object.keys(snapshot.reports).length} reports to:\n  ${OUT}`);
