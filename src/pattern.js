'use strict';
/**
 * Test-pattern generator.
 *
 * Each pattern is a flat tint with a single white corner marker, so a glance at
 * the panel answers two questions at once: which variant produced it (colour),
 * and how the image is oriented (where the white square landed).
 */

const jpeg = require('jpeg-js');

const TINTS = {
  red: [200, 40, 40],
  green: [40, 180, 70],
  purple: [140, 60, 200],
  orange: [230, 140, 30],
  blue: [40, 90, 220],
};

/**
 * @param {number} width
 * @param {number} height
 * @param {string} tint  key of TINTS
 * @param {number} [quality]
 * @returns {Buffer} encoded JPEG
 */
function buildPattern(width, height, tint = 'blue', quality = 85) {
  const [tr, tg, tb] = TINTS[tint] || TINTS.blue;
  const data = Buffer.alloc(width * height * 4);
  const marker = Math.round(Math.min(width, height) * 0.18);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = tr;
      let g = tg;
      let b = tb;

      // White marker block in the TOP-LEFT corner - reveals rotation/mirroring.
      if (x < marker && y < marker) [r, g, b] = [255, 255, 255];

      // Darken toward the bottom so "up" is unambiguous even if the marker is
      // cropped out by an unexpected aspect ratio.
      const shade = 1 - 0.55 * (y / (height - 1));
      const i = (y * width + x) * 4;
      data[i] = Math.round(r * shade);
      data[i + 1] = Math.round(g * shade);
      data[i + 2] = Math.round(b * shade);
      data[i + 3] = 255;
    }
  }

  return jpeg.encode({ data, width, height }, quality).data;
}

module.exports = { buildPattern, TINTS };
