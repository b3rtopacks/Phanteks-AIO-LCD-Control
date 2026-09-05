'use strict';
/* Full read-only sweep of the Mystic Light report surface. NO WRITES. */
const HID = require('node-hid');

const d = HID.devices().find((x) => x.vendorId === 0x0db0 && x.productId === 0x0076);
if (!d) { console.log('device not found'); process.exit(0); }
const h = new HID.HID(d.path);

const hits = [];
for (let id = 0x00; id <= 0xff; id++) {
  try {
    const r = h.getFeatureReport(id, 761);
    if (r && r.length) hits.push({ id, buf: Buffer.from(r) });
  } catch { /* wrong id, expected */ }
}

console.log(`readable feature reports: ${hits.length}\n`);
for (const { id, buf } of hits) {
  const nz = buf.filter((x) => x !== 0).length;
  console.log(`id 0x${id.toString(16).padStart(2, '0')}  len ${buf.length}  nonzero ${nz}`);
  const end = Math.min(buf.length, 80);
  for (let i = 0; i < end; i += 40) {
    console.log(`   ${String(i).padStart(3)}: ${buf.slice(i, i + 40).toString('hex')}`);
  }
  console.log('');
}
h.close();
