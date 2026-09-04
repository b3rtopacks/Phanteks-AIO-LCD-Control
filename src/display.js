'use strict';
/**
 * The display layer: everything above this works in natural screen coordinates.
 *
 * Established empirically on the hardware:
 *
 *   - The panel's framebuffer is 720x1480 (portrait), but the unit is mounted
 *     horizontally, so what you actually SEE is 1480x720 landscape.
 *   - With direction=3 the panel rotates the framebuffer 90 degrees CLOCKWISE
 *     on its way to the glass. An arrow drawn "up" appeared pointing right;
 *     drawn "left" it appeared up.
 *   - So content authored in visible 1480x720 space is rotated 90 CCW into the
 *     720x1480 buffer, and the panel's own rotation cancels it back out.
 *   - The panel only re-composites when it receives a layout, so the image must
 *     be sent BEFORE selecting the layout.
 *
 * Callers just draw in 1480x720 and call show(). Nothing above this file needs
 * to know the panel is sideways.
 */

const jpeg = require('jpeg-js');
const { LcdDevice } = require('./device');
const P = require('./protocol');

/** Visible drawing surface, in the orientation the user sees. */
const WIDTH = P.DEFAULT_SCREEN_HEIGHT; // 1480
const HEIGHT = P.SCREEN_WIDTH; // 720

/** The rotation setting this mounting requires. */
const DIRECTION = 3;

const DEFAULT_QUALITY = 85;

/**
 * Rotate an RGBA buffer 90 degrees counter-clockwise.
 * A WxH source becomes HxW. Source (sx,sy) maps to (sy, W-1-sx).
 */
function rotate90ccw(data, width, height) {
  const out = Buffer.alloc(data.length);
  const outWidth = height;

  for (let sy = 0; sy < height; sy++) {
    for (let sx = 0; sx < width; sx++) {
      const dx = sy;
      const dy = width - 1 - sx;
      const src = (sy * width + sx) * 4;
      const dst = (dy * outWidth + dx) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
    }
  }
  return { data: out, width: height, height: width };
}

/** Turn a visible-space RGBA frame into the JPEG the panel expects. */
function encodeFrame(rgba, quality = DEFAULT_QUALITY) {
  const rotated = rotate90ccw(rgba, WIDTH, HEIGHT);
  return jpeg.encode(rotated, quality).data;
}

class LcdDisplay {
  constructor(options = {}) {
    this.device = new LcdDevice(options);
    this.quality = options.quality || DEFAULT_QUALITY;
    this.brightness = options.brightness ?? 100;
    this.layoutSettleMs = options.layoutSettleMs ?? 0;
    this._configured = false;
  }

  get width() {
    return WIDTH;
  }

  get height() {
    return HEIGHT;
  }

  open() {
    this.device.open();
    return this;
  }

  /** Push display config once per session (or when brightness changes). */
  async configure({ brightness = this.brightness, power = 1 } = {}) {
    this.brightness = brightness;
    await this.device.setConfig({
      power,
      brightness,
      bgMode: 0,
      direction: DIRECTION,
    });
    this._configured = true;
  }

  /**
   * Display one frame.
   * @param {Buffer} rgba  WIDTH*HEIGHT*4 bytes in visible orientation
   */
  async show(rgba, onProgress) {
    const expected = WIDTH * HEIGHT * 4;
    if (rgba.length !== expected) {
      throw new Error(
        `Frame is ${rgba.length} bytes; expected ${expected} for ${WIDTH}x${HEIGHT} RGBA.`
      );
    }
    if (!this._configured) await this.configure();

    const image = encodeFrame(rgba, this.quality);
    await this.device.sendImage(image, P.BG_SLOT, onProgress);
    // The layout command is what actually triggers the redraw. NexLinq settles
    // 200ms after it at startup, but that is dead time between streamed frames,
    // so continuous rendering drives it down via layoutSettleMs.
    await this.device.setLayout(P.LAYOUT_FULLSCREEN, this.layoutSettleMs);
    return image.length;
  }

  close() {
    this.device.close();
  }
}

module.exports = { LcdDisplay, rotate90ccw, encodeFrame, WIDTH, HEIGHT, DIRECTION };
