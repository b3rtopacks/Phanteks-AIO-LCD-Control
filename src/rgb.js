'use strict';
/**
 * Motherboard RGB, via the MSI Mystic Light HID controller.
 *
 * The board exposes its LED controller as an ordinary USB HID device
 * (VID 0DB0 / PID 0076, product string "MYSTIC LIGHT"), NOT over SMBus. That
 * matters: it means this needs no kernel driver, no elevation and no ring-0
 * access of any kind - the same access class as the LCD panel itself.
 *
 * What was established by probing the hardware (see scripts/rgb-diff.js):
 *
 *   - Windows reports input 64 / output 64 / feature 761 bytes.
 *   - Feature reports 0x50/0x51 are the LIVE state, 290 bytes. 0x51 mirrors
 *     0x50 and both update together.
 *   - The live block sits at offset 273 and is 16 bytes:
 *
 *       05 | rr gg bb | rr gg bb | rr gg bb | ff ff ff | 03 | b5 | 00
 *      mode|  zone 0  |  zone 1  |  zone 2  |    ?     |    |speed|
 *
 *     Three zones, confirmed independent by setting each to a different
 *     color and reading them back separately.
 *   - Reports 0x90-0x93 and 0xb0-0xb3 return 302 bytes describing fifteen
 *     zones. THEY ARE STALE. MSI Center was made to set the LEDs green while
 *     0x90 was watched, and it went on reading ff 00 00 - red - which it had
 *     held unchanged for six days.
 *
 * A caution for whoever reads this next, because it cost days:
 *
 * This file used to state that writes were refused while PawnIO - the ring-0
 * driver LibreHardwareMonitor installs - was loaded, and that MSI Center could
 * not change the lighting either. Neither was true. Every write went to 0x90,
 * a report the controller does not act on, so every write was silently
 * dropped no matter what else was running. The driver was uninstalled and the
 * machine cold power-cycled chasing that theory before anyone checked the
 * simplest thing: whether MSI Center could still set the color. It could,
 * which meant the hardware was fine and the fault was here all along.
 *
 * "Our independent write failed too" is not evidence that the app is innocent.
 * A shared cause breaks both paths identically - and in this case the shared
 * cause was our own choice of report.
 *
 * apply() still judges success by READING BACK rather than by the write
 * returning, which it always does regardless.
 */

const HID = require('node-hid');
const { execFileSync } = require('child_process');

const VENDOR_ID = 0x0db0;
const PRODUCT_ID = 0x0076;

/**
 * The report that actually drives the LEDs.
 *
 * NOT 0x90, which this project used for weeks. MSI Center was made to set the
 * lighting green while 0x90 was watched: it went on reading ff 00 00, red, and
 * had held the same bytes for six days. 0x90 is a stale view. Every write to
 * it was accepted by the driver and dropped, which is exactly what "the
 * controller is refusing software control" looked like - and it cost a driver
 * uninstall and a power cycle chasing causes that were never there.
 *
 * 0x51 mirrors 0x50; writing either works, and both update together.
 */
const CONFIG_REPORT = 0x50;
/** Kept only so the stale view can still be dumped for comparison. */
const LEGACY_REPORT = 0x90;
/** What Windows says a feature report is; writes are padded to it. */
const DECLARED_FEATURE_LEN = 761;

/*
 * Layout of the live block, found by diffing the report before and after MSI
 * Center changed the color:
 *
 *   offset 273  05 | rr gg bb | rr gg bb | rr gg bb | ff ff ff | 03 | b5 | 00
 *               mode|  zone 0  |  zone 1  |  zone 2  |     ?    |    |speed|
 *
 * Three zones, not the fifteen 0x90 reports. Each was set to a different
 * color and read back independently to confirm they are separate.
 */
const BLOCK_AT = 273;
const OFF_MODE = 0;
const OFF_COLORS = 1;
const OFF_SPEED = 14;
const ZONE_COUNT = 3;
const ZONE_BYTES = 3;

function findDevice() {
  return HID.devices().find(
    (d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID
  ) || null;
}

/**
 * Is PawnIO resident?
 *
 * PawnIO is the ring-0 driver LibreHardwareMonitor installs to read CPU
 * temperature. While it is loaded, this board's lighting controller accepts
 * writes and discards them - MSI Center included. Confirmed on this machine:
 * lighting worked before PawnIO was installed and stopped afterwards.
 *
 * Worth surfacing BEFORE a write rather than after a failure, so the state is
 * something the user can see rather than something they have to remember.
 *
 * `sc query` needs no elevation (unlike `sc stop`, which is why the driver
 * cannot simply be unloaded from here). Any failure means "cannot tell", which
 * is reported as unknown rather than guessed either way.
 */
function pawnIoLoaded() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('sc.exe', ['query', 'PawnIO'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    return /STATE\s+:\s+\d+\s+RUNNING/i.test(out);
  } catch {
    return null; // not present, or not answerable - do not claim either way
  }
}

/**
 * Other programs currently running that also drive motherboard lighting.
 *
 * "The controller accepted the write and ignored it" was reported as the
 * controller refusing software control. That was never established - a second
 * program re-asserting its own lighting state produces exactly the same
 * evidence, and MSI's own Mystic Light service is running on this machine by
 * default. Naming what is actually running beats asserting a cause.
 *
 * Matched on process name via tasklist, which needs no elevation.
 */
const LIGHTING_APPS = [
  { match: /^iCUE.exe$/i, name: 'Corsair iCUE' },
  { match: /^Mystic_Light_Service.exe$/i, name: 'MSI Mystic Light service' },
  { match: /^MSI Center.exe$/i, name: 'MSI Center' },
  { match: /^LightKeeperService.exe$/i, name: 'MSI LightKeeper service' },
  { match: /^OpenRGB.exe$/i, name: 'OpenRGB' },
  { match: /^SignalRgb.exe$/i, name: 'SignalRGB' },
  { match: /^ArmouryCrate.*.exe$/i, name: 'Armoury Crate' },
  { match: /^Aura.*.exe$/i, name: 'ASUS Aura' },
];

function competingLightingApps() {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync('tasklist.exe', ['/fo', 'csv', '/nh'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    const running = new Set(
      out
        .split(/\r?\n/)
        .map((line) => (line.match(/^"([^"]+)"/) || [])[1])
        .filter(Boolean)
    );
    const found = [];
    for (const app of LIGHTING_APPS) {
      for (const name of running) {
        if (app.match.test(name) && !found.includes(app.name)) found.push(app.name);
      }
    }
    return found;
  } catch {
    return []; // cannot tell; say nothing rather than guess
  }
}

/** The three live zones, read out of the block at BLOCK_AT. */
function parseZones(buf) {
  const zones = [];
  const mode = buf[BLOCK_AT + OFF_MODE];
  const speed = buf[BLOCK_AT + OFF_SPEED];
  for (let i = 0; i < ZONE_COUNT; i++) {
    const at = BLOCK_AT + OFF_COLORS + i * ZONE_BYTES;
    if (at + ZONE_BYTES > buf.length) break;
    zones.push({
      index: i,
      offset: at,
      mode,
      speed,
      color1: [buf[at], buf[at + 1], buf[at + 2]],
    });
  }
  return zones;
}

function parseZonesLegacy(buf) {
  const ZONE_SIZE = 20;
  const zones = [];
  for (let off = 1; off + ZONE_SIZE <= buf.length; off += ZONE_SIZE) {
    zones.push({
      index: zones.length,
      offset: off,
      mode: buf[off + OFF_MODE],
      speed: buf[off + OFF_SPEED],
      color1: [buf[off + OFF_COLOR1], buf[off + OFF_COLOR1 + 1], buf[off + OFF_COLOR1 + 2]],
      color2: [buf[off + OFF_COLOR2], buf[off + OFF_COLOR2 + 1], buf[off + OFF_COLOR2 + 2]],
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

/**
 * The lighting modes this controller has.
 *
 * Found by writing each value and reading it back: 0-10 stick, 11 and above
 * clamp to 0. The names are NOT from a community Mystic Light table - those
 * differ by board, and labelling a guess "Wave" in the UI would present it as
 * fact. Anything not yet identified on this board by eye stays a number.
 *
 * Mode 0 blanks the LEDs even with colors set, so it is named on that
 * evidence; the rest are numbered until someone watches them.
 */
const MODES = [
  { value: 0, name: 'Off', known: true },
  { value: 1, name: 'Mode 1', known: false },
  { value: 2, name: 'Mode 2', known: false },
  { value: 3, name: 'Mode 3', known: false },
  { value: 4, name: 'Mode 4', known: false },
  { value: 5, name: 'Static', known: true },
  { value: 6, name: 'Mode 6', known: false },
  { value: 7, name: 'Mode 7', known: false },
  { value: 8, name: 'Mode 8', known: false },
  { value: 9, name: 'Mode 9', known: false },
  { value: 10, name: 'Mode 10', known: false },
];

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
        color: toHex(z.color1),
      }));
      return {
        available: true,
        product: this.info.product,
        zones,
        mode: buf[BLOCK_AT + OFF_MODE],
        speed: buf[BLOCK_AT + OFF_SPEED],
        modes: MODES,
        pawnIo: pawnIoLoaded(),
        competing: competingLightingApps(),
        raw: buf.toString('hex'),
      };
    } catch (err) {
      return { available: false, error: err.message.split('\n')[0] };
    } finally {
      if (handle) try { handle.close(); } catch { /* already gone */ }
    }
  }

  /**
   * Set every zone (or one) to a color.
   *
   * Success is judged by READING BACK, not by the write returning. The driver
   * accepts a report the controller then ignores, so a write that "worked" is
   * not evidence of anything.
   *
   * @param {string} hex      '#rrggbb'
   * @param {number|null} only  zone index, or null for all
   */
  /**
   * Switch the lighting mode, leaving colors and everything else alone.
   *
   * Verified by reading back, like apply(): values outside the accepted range
   * are silently clamped to 0 by the controller, which would otherwise look
   * like the mode having been set.
   */
  setMode(value) {
    const wanted = Number(value);
    if (!Number.isInteger(wanted) || wanted < 0) {
      return { ok: false, error: 'Mode must be a whole number.' };
    }
    if (!this.detect()) return { ok: false, error: 'No controller found.' };

    let handle;
    try {
      handle = new HID.HID(this.info.path);
      const out = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));
      const before = out[BLOCK_AT + OFF_MODE];
      out[BLOCK_AT + OFF_MODE] = wanted;
      handle.sendFeatureReport(out);

      const after = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));
      const got = after[BLOCK_AT + OFF_MODE];
      if (got === wanted) return { ok: true, mode: got };

      /*
       * Put the previous mode back.
       *
       * An out-of-range value clamps to 0, and 0 blanks the LEDs - so asking
       * for a mode that does not exist used to turn the lighting off and leave
       * it off. Failing should not change anything.
       */
      const previous = Buffer.from(out);
      previous[BLOCK_AT + OFF_MODE] = before;
      handle.sendFeatureReport(previous);

      return {
        ok: false,
        rejected: true,
        mode: before,
        error: `This controller has no mode ${wanted} - it clamped to ${got}, so the previous mode was put back.`,
      };
    } catch (err) {
      return { ok: false, error: err.message.split('\n')[0] };
    } finally {
      if (handle) try { handle.close(); } catch { /* already gone */ }
    }
  }

  apply(hex, only = null) {
    const rgb = parseHex(hex);
    if (!rgb) return { ok: false, error: 'Color must be #rrggbb.' };
    if (!this.detect()) return { ok: false, error: 'No controller found.' };

    let handle;
    try {
      handle = new HID.HID(this.info.path);
      const before = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));

      /*
       * Copy the report and change nothing but the color bytes.
       *
       * The old code rebuilt a padded 761-byte buffer and rewrote whole 20-byte
       * zone blocks. Sending back exactly what was read, with three bytes per
       * zone altered, is both smaller and safer: no field whose meaning is
       * still unknown gets disturbed.
       */
      const out = Buffer.from(before);

      let touched = 0;
      for (let i = 0; i < ZONE_COUNT; i++) {
        if (only !== null && i !== only) continue;
        const at = BLOCK_AT + OFF_COLORS + i * ZONE_BYTES;
        if (at + ZONE_BYTES > out.length) break;
        out[at] = rgb[0];
        out[at + 1] = rgb[1];
        out[at + 2] = rgb[2];
        touched++;
      }
      if (!touched) return { ok: false, error: 'No such zone.' };

      handle.sendFeatureReport(out);

      // Judged by reading back, never by the write returning - it always does.
      const after = Buffer.from(handle.getFeatureReport(CONFIG_REPORT, DECLARED_FEATURE_LEN));
      const applied = parseZones(after).some(
        (z) =>
          (only === null || z.index === only) &&
          z.color1[0] === rgb[0] &&
          z.color1[1] === rgb[1] &&
          z.color1[2] === rgb[2]
      );

      return applied
        ? { ok: true, zones: touched }
        : {
            ok: false,
            rejected: true,
            competing: competingLightingApps(),
            error: 'The color did not stick: reading the controller back gave the old value.',
          };
    } catch (err) {
      return { ok: false, error: err.message.split('\n')[0] };
    }
  }
}

module.exports = {
  MysticLight, MODES, findDevice, parseZones, parseHex, toHex, pawnIoLoaded,
  competingLightingApps, VENDOR_ID, PRODUCT_ID,
};
