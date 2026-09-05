'use strict';
/**
 * Motherboard RGB, via the MSI Mystic Light HID controller.
 *
 * The board exposes its LED controller as an ordinary USB HID device
 * (VID 0DB0 / PID 0076, product string "MYSTIC LIGHT"), NOT over SMBus. That
 * matters: it means this needs no kernel driver, no elevation and no ring-0
 * access of any kind - the same access class as the LCD panel itself.
 *
 * What was established by probing the hardware (see scripts/scan-mysticlight.js):
 *
 *   - Windows reports input 64 / output 64 / feature 761 bytes.
 *   - Feature reports 0x90-0x93 return 302 bytes of live per-zone config.
 *     0xb0-0xb3 mirror 0x93 rather than holding state of their own.
 *   - Feature reports 0x50/0x51 return a shorter 290-byte view.
 *   - The 302-byte report is a header byte then 20-byte zone blocks:
 *
 *       ff ff ff ff | 01 | rr gg bb 00 | rr gg bb 00 | ff ff ff ff | 03 | 14 | 1e
 *        (unknown)  |mode|  colour 1   |  colour 2   |  (unknown)  | ?  |speed| ?
 *
 * WRITES ARE CURRENTLY REFUSED BY THE CONTROLLER. Writing the same report id
 * back with only colour bytes changed is accepted by the driver and silently
 * discarded - the read-back is unchanged. Tried at both the returned length
 * (302) and the declared length (761). MSI Center cannot change the lighting
 * either, so this is the controller refusing software control generally rather
 * than anything specific to this app.
 *
 * So: reads are real, writes are attempted honestly and their failure is
 * reported rather than hidden. apply() tells the caller whether the controller
 * actually took the change, verified by reading back - never by whether the
 * write call returned without throwing, which it always does.
 */

const HID = require('node-hid');

const VENDOR_ID = 0x0db0;
const PRODUCT_ID = 0x0076;

/** The config report we read and write back. */
const CONFIG_REPORT = 0x90;
/** What Windows says a feature report is; writes are padded to it. */
const DECLARED_FEATURE_LEN = 761;

const ZONE_SIZE = 20;
const OFF_MODE = 4;
const OFF_COLOUR1 = 5;
const OFF_COLOUR2 = 9;
const OFF_SPEED = 18;

function findDevice() {
  return HID.devices().find(
    (d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID
  ) || null;
}

/** Split a config report into per-zone views. */
function parseZones(buf) {
  const zones = [];
  for (let off = 1; off + ZONE_SIZE <= buf.length; off += ZONE_SIZE) {
    zones.push({
      index: zones.length,
      offset: off,
      mode: buf[off + OFF_MODE],
      speed: buf[off + OFF_SPEED],
      colour1: [buf[off + OFF_COLOUR1], buf[off + OFF_COLOUR1 + 1], buf[off + OFF_COLOUR1 + 2]],
      colour2: [buf[off + OFF_COLOUR2], buf[off + OFF_COLOUR2 + 1], buf[off + OFF_COLOUR2 + 2]],
    });
  }
  return zones;
}

const toHex = ([r, g, b]) =>
  '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

/** '#rrggbb' -> [r,g,b]. Returns null for anything else. */
function parseHex(value) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

class MysticLight {
  constructor() {
    this.info = null;
  }

  /** Present and openable? Does not hold the device open. */
  detect() {
    this.info = findDevice();
    return !!this.info;
  }

  /**
   * Current state.
   * @returns {{available:boolean, product?:string, zones?:Array, error?:string}}
   */
  read() {
    if (!this.detect()) {
      return { available: false, error: 'No MSI Mystic Light controller found.' };
    }
    let handle;
    try {
      handle = new HID.HID(this.info.path);
      const buf = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));
      const zones = parseZones(buf).map((z) => ({
        index: z.index,
        mode: z.mode,
        speed: z.speed,
        colour: toHex(z.colour1),
      }));
      return { available: true, product: this.info.product, zones, raw: buf.toString('hex') };
    } catch (err) {
      return { available: false, error: err.message.split('\n')[0] };
    } finally {
      if (handle) try { handle.close(); } catch { /* already gone */ }
    }
  }

  /**
   * Set every zone (or one) to a colour.
   *
   * Success is judged by READING BACK, not by the write returning. The driver
   * accepts a report the controller then ignores, so a write that "worked" is
   * not evidence of anything.
   *
   * @param {string} hex      '#rrggbb'
   * @param {number|null} only  zone index, or null for all
   */
  apply(hex, only = null) {
    const rgb = parseHex(hex);
    if (!rgb) return { ok: false, error: 'Colour must be #rrggbb.' };
    if (!this.detect()) return { ok: false, error: 'No controller found.' };

    let handle;
    try {
      handle = new HID.HID(this.info.path);
      const before = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));

      // Pad to the declared length: HidD_SetFeature generally wants exactly
      // that, and the device returns fewer bytes than it declares.
      const out = Buffer.alloc(Math.max(DECLARED_FEATURE_LEN, before.length), 0);
      before.copy(out, 0);

      let touched = 0;
      let zone = 0;
      for (let off = 1; off + ZONE_SIZE <= before.length; off += ZONE_SIZE, zone++) {
        if (only !== null && zone !== only) continue;
        for (const base of [OFF_COLOUR1, OFF_COLOUR2]) {
          out[off + base] = rgb[0];
          out[off + base + 1] = rgb[1];
          out[off + base + 2] = rgb[2];
        }
        touched++;
      }

      handle.sendFeatureReport(out);

      const after = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));
      const applied = parseZones(after).some(
        (z) => z.colour1[0] === rgb[0] && z.colour1[1] === rgb[1] && z.colour1[2] === rgb[2]
      );

      return applied
        ? { ok: true, zones: touched }
        : {
            ok: false,
            rejected: true,
            error:
              'The controller accepted the write and then ignored it. ' +
              'It is refusing software lighting control - MSI Center cannot ' +
              'change it either.',
          };
    } catch (err) {
      return { ok: false, error: err.message.split('\n')[0] };
    } finally {
      if (handle) try { handle.close(); } catch { /* already gone */ }
    }
  }
}

module.exports = { MysticLight, findDevice, parseZones, parseHex, toHex, VENDOR_ID, PRODUCT_ID };
