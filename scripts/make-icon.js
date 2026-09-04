'use strict';
/**
 * Generate assets/icon.png - the tray and installer icon.
 *
 * Written as a generator rather than a committed binary so the icon stays
 * editable in code and matches the theme's accent colour. PNG is simple enough
 * to emit directly: signature, IHDR, one zlib-compressed IDAT, IEND.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;
const BG = [14, 19, 28, 255];
const ACCENT = [53, 224, 208, 255];

/** CRC32, using the built-in where available. */
const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

/** Rounded-square badge with a gauge ring, echoing the default theme. */
function drawPixels() {
  const rows = [];
  const cx = SIZE / 2;
  const cy = SIZE / 2;
  const radiusOuter = SIZE * 0.34;
  const ringWidth = SIZE * 0.075;
  const corner = SIZE * 0.22;

  for (let y = 0; y < SIZE; y++) {
    const row = Buffer.alloc(1 + SIZE * 4); // filter byte + RGBA
    for (let x = 0; x < SIZE; x++) {
      // Rounded-rectangle mask.
      const dx = Math.max(corner - x, x - (SIZE - 1 - corner), 0);
      const dy = Math.max(corner - y, y - (SIZE - 1 - corner), 0);
      const inside = Math.hypot(dx, dy) <= corner;

      let px = [0, 0, 0, 0];
      if (inside) {
        px = BG;
        const d = Math.hypot(x - cx, y - cy);
        // Ring, open at the bottom like a gauge.
        const angle = Math.atan2(y - cy, x - cx);
        const openBottom = angle > Math.PI * 0.25 && angle < Math.PI * 0.75;
        if (Math.abs(d - radiusOuter) < ringWidth / 2 && !openBottom) px = ACCENT;
      }

      const o = 1 + x * 4;
      row[o] = px[0];
      row[o + 1] = px[1];
      row[o + 2] = px[2];
      row[o + 3] = px[3];
    }
    rows.push(row);
  }
  return Buffer.concat(rows);
}

function main() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(drawPixels(), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);

  const out = path.join(__dirname, '..', 'assets', 'icon.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, png);
  console.log(`Wrote ${out} (${png.length} bytes, ${SIZE}x${SIZE})`);
}

main();
