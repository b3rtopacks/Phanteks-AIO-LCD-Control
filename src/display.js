'use strict';
/**
 * The display layer: everything above this works in natural screen coordinates.
 *
 * Established on the hardware:
 *
 *   - The unit is mounted horizontally, so the visible surface is 1480x720.
 *   - `direction` selects BOTH the region shape and a rotation: even values use
 *     the landscape region (LcdEdition x 720), odd values the portrait one
 *     (720 x LcdEdition), and each step is 90 degrees.
 *   - Sending a LANDSCAPE frame with an even direction therefore needs no
 *     rotation on our side at all. 0 and 2 differ by 180 degrees, which covers
 *     either way the cooler ends up mounted.
 *   - Selecting a layout makes the panel re-composite, so the first image must
 *     be in place BEFORE the layout is selected. After that the layout is left
 *     alone: re-selecting it per frame re-composites every time, which reads as
 *     flickering on a stream.
 *
 * An earlier version rendered portrait and rotated 90 degrees to compensate.
 * That forced a 720x1480 offscreen window, which Windows clamps to the desktop
 * work area - frames came back 722x1105 and arrived letterboxed. Rendering
 * landscape keeps the surface on-screen and removes the rotation entirely.
 */

const jpeg = require('jpeg-js');
const { LcdDevice } = require('./device');
const P = require('./protocol');

/** Visible drawing surface, in the orientation the user sees. */
const WIDTH = P.DEFAULT_SCREEN_HEIGHT; // 1480
const HEIGHT = P.SCREEN_WIDTH; // 720

/** Landscape directions. 2 is 0 rotated 180 degrees. */
const DIRECTION_NORMAL = 0;
const DIRECTION_FLIPPED = 2;

const DEFAULT_QUALITY = 85;

/** Encode a visible-space RGBA frame. No rotation - the panel takes landscape. */
function encodeFrame(rgba, quality = DEFAULT_QUALITY) {
  return jpeg.encode({ data: rgba, width: WIDTH, height: HEIGHT }, quality).data;
}

class LcdDisplay {
  constructor(options = {}) {
    this.device = new LcdDevice(options);
    this.quality = options.quality || DEFAULT_QUALITY;
    this.brightness = options.brightness ?? 100;
    this.flipped = options.flipped ?? false;
    this.layoutSettleMs = options.layoutSettleMs ?? 0;
    /** How each frame is committed: 'config' (cheap) or 'layout' (recomposites). */
    this.commitMode = options.commitMode || 'config';
    this._configured = false;
    // Layout is selected once per session, not per frame - see showEncoded.
    this._layoutSelected = false;
  }

  get width() {
    return WIDTH;
  }

  get height() {
    return HEIGHT;
  }

  get direction() {
    return this.flipped ? DIRECTION_FLIPPED : DIRECTION_NORMAL;
  }

  open() {
    this.device.open();
    return this;
  }

  /** Push display config. Call again when brightness or orientation changes. */
  async configure({ brightness = this.brightness, power = 1, flipped = this.flipped } = {}) {
    this.brightness = brightness;
    this.flipped = flipped;
    await this.device.setConfig({
      power,
      brightness,
      bgMode: 0,
      direction: this.direction,
    });
    this._configured = true;
    // A direction change alters the region, so the layout must be re-selected.
    this._layoutSelected = false;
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
    return this.showEncoded(encodeFrame(rgba, this.quality), onProgress);
  }

  /**
   * Display a frame that is already a JPEG at the panel's resolution.
   *
   * The streaming path uses this: Electron's native encoder is far quicker than
   * encoding in JavaScript, and skipping the intermediate pixel buffer took the
   * per-frame cost from roughly 300ms to under 50ms.
   */
  async showEncoded(image, onProgress) {
    if (!this._configured) await this.configure();
    await this.device.sendImage(image, P.BG_SLOT, onProgress);

    // An image on its own does not appear: something must commit it.
    //
    // Selecting the layout definitely commits, but it makes the panel
    // re-composite from scratch, which on a stream reads as flickering.
    // Re-sending the config appears to commit far more cheaply. Which one a
    // given panel needs is exposed as a setting rather than guessed at, since
    // picking wrong either flickers or freezes.
    //
    // The FIRST commit always uses the layout - that is what puts the panel
    // into background-image mode in the first place.
    if (!this._layoutSelected) {
      await this.device.setLayout(P.LAYOUT_FULLSCREEN, this.layoutSettleMs);
      this._layoutSelected = true;
    } else if (this.commitMode === 'layout') {
      await this.device.setLayout(P.LAYOUT_FULLSCREEN, this.layoutSettleMs);
    } else if (this.commitMode === 'config') {
      await this.device.setConfig({
        power: 1,
        brightness: this.brightness,
        bgMode: 0,
        direction: this.direction,
      });
    }
    return image.length;
  }

  /** Force the layout to be re-selected on the next frame. */
  invalidateLayout() {
    this._layoutSelected = false;
  }

  close() {
    this.device.close();
  }
}

module.exports = {
  LcdDisplay,
  encodeFrame,
  WIDTH,
  HEIGHT,
  DIRECTION_NORMAL,
  DIRECTION_FLIPPED,
};
