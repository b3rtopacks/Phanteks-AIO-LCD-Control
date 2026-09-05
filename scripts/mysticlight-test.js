'use strict';
/*
 * ONE reversible test write, to learn the colour mapping.
 *
 * Writes back the SAME feature report id we just read, with only the two
 * colour fields changed. Deliberately not probing unknown report ids: an
 * unknown id on an LED controller is how you find the firmware-update path by
 * accident. Run mysticlight-restore.js to undo.
 */
const HID = require('node-hid');

const ZONE_SIZE = 20;
const COLOUR1 = 5;   // offsets within a zone block
const COLOUR2 = 9;

const [r, g, b] = [0x00, 0xff, 0x00]; // green: unmistakable against the current red

const d = HID.devices().find((x) => x.vendorId === 0x0db0 && x.productId === 0x0076);
if (!d) { console.log('device not found'); process.exit(1); }
const h = new HID.HID(d.path);

const buf = Buffer.from(h.getFeatureReport(0x90, 761));
console.log(`read 0x90: ${buf.length} bytes`);

let zones = 0;
for (let off = 1; off + ZONE_SIZE <= buf.length; off += ZONE_SIZE) {
  for (const c of [COLOUR1, COLOUR2]) {
    buf[off + c] = r;
    buf[off + c + 1] = g;
    buf[off + c + 2] = b;
  }
  zones++;
}
console.log(`set ${zones} zones to rgb(${r},${g},${b})`);

try {
  h.sendFeatureReport(buf);
  console.log('write accepted by the device');
} catch (e) {
  console.log('write REFUSED:', e.message.split('\n')[0]);
}
h.close();
