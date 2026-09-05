'use strict';
/*
 * Read-only discovery of the MSI Mystic Light HID interface. NO WRITES.
 *
 * Windows reports FeatureReportByteLength = 761 for this controller
 * (VID 0DB0 / PID 0076 on an MS-7E70 board), which does not match either of
 * the documented 162/185-byte Mystic Light generations - so the shape has to
 * be read from the device rather than assumed.
 */
const HID = require('node-hid');

const d = HID.devices().find((x) => x.vendorId === 0x0db0 && x.productId === 0x0076);
if (!d) { console.log('device not found'); process.exit(0); }

const h = new HID.HID(d.path);
console.log('opened:', d.manufacturer, d.product);

const FEATURE_LEN = 761;
for (const id of [0x52, 0x53, 0x50, 0x51, 0x01, 0x02, 0x0b, 0x00]) {
  try {
    const r = h.getFeatureReport(id, FEATURE_LEN);
    if (r && r.length) {
      const b = Buffer.from(r);
      const nonZero = b.filter((x) => x !== 0).length;
      console.log(`\nHIT report id 0x${id.toString(16)} -> ${b.length} bytes, ${nonZero} non-zero`);
      console.log('first 96 bytes:');
      for (let i = 0; i < 96; i += 32) {
        console.log(`  ${String(i).padStart(3)}: ${b.slice(i, i + 32).toString('hex')}`);
      }
      break;
    }
  } catch (e) {
    console.log(`id 0x${id.toString(16)}: ${e.message.split('\n')[0].slice(0, 70)}`);
  }
}
h.close();
console.log('\nclosed');
