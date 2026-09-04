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

/**
 * Richer pattern that separates rotation from aspect distortion.
 *
 * A flat tint plus a corner marker cannot tell "filled correctly" from
 * "stretched to fit" - both look full. This adds two shapes that can:
 *
 *   - a CIRCLE, which renders as an ellipse if the image is being scaled
 *     non-uniformly onto the panel
 *   - an ARROW pointing at the image's top edge, which reads unambiguously
 *     at any rotation (unlike a symmetric square)
 *
 * Plus the white corner square at top-left, kept for continuity.
 */
const ARROW_VECTORS = {
  up: [0, -1],
  right: [1, 0],
  down: [0, 1],
  left: [-1, 0],
};

function buildOrientationPattern(width, height, tint = 'blue', arrow = 'up', quality = 85) {
  const [tr, tg, tb] = TINTS[tint] || TINTS.blue;
  const data = Buffer.alloc(width * height * 4);

  const cx = width / 2;
  const cy = height / 2;
  const short = Math.min(width, height);
  const radius = short * 0.34;
  const ring = Math.max(6, short * 0.02);

  // Arrow drawn from the centre toward `arrow`, so it reads the same in any
  // frame size. Solid black triangle: length along the axis, tapering to a tip.
  const [dx, dy] = ARROW_VECTORS[arrow] || ARROW_VECTORS.up;
  const [nx, ny] = [-dy, dx]; // perpendicular
  const len = short * 0.42;
  const half = short * 0.20;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = tr;
      let g = tg;
      let b = tb;

      // Circle outline - an ellipse means non-uniform scaling.
      const d = Math.hypot(x - cx, y - cy);
      if (Math.abs(d - radius) < ring) [r, g, b] = [255, 255, 255];

      // Solid arrow, tip pointing along the chosen direction.
      const px = x - cx;
      const py = y - cy;
      const along = px * dx + py * dy;
      const perp = Math.abs(px * nx + py * ny);
      if (along >= 0 && along <= len && perp <= half * (1 - along / len)) {
        [r, g, b] = [0, 0, 0];
      }

      const i = (y * width + x) * 4;
      data[i] = Math.round(r);
      data[i + 1] = Math.round(g);
      data[i + 2] = Math.round(b);
      data[i + 3] = 255;
    }
  }

  return jpeg.encode({ data, width, height }, quality).data;
}

module.exports = { buildPattern, buildOrientationPattern, TINTS };
