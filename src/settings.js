'use strict';
/**
 * Persisted settings.
 *
 * Stored as JSON in Electron's userData directory, so it survives reinstalls of
 * the app itself. Reads are defensive: a corrupt or partial file falls back to
 * defaults rather than preventing the app from starting, because a settings
 * problem should never leave the panel dark.
 */

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  /** 'theme' renders an HTML theme; 'media' shows an image, GIF or video. */
  mode: 'theme',
  theme: 'default',

  media: {
    path: '',
    /** 'image' covers stills and GIFs; 'video' uses a <video> element. */
    kind: '',
    fit: 'cover', // cover | contain
    loop: true,
    muted: true,
  },

  /** 'C' or 'F'. Applied by themes at render time. */
  units: 'C',

  /**
   * Which readouts a theme shows. CPU temperature has no source yet, so a
   * CPU-only profile still shows usage.
   */
  sensors: {
    cpu: true,
    gpu: true,
    memory: true,
    disk: true,
  },

  /**
   * Widgets drawn over the chosen image or video.
   *
   * Costly for animated media: the panel plays video and GIFs from its own
   * decoder, and we cannot draw on frames it renders itself. Enabling this
   * forces those back to frame streaming, which is slower and can flicker.
   * Still images are unaffected - they have no frame rate to lose.
   *
   * `widgets` holds ids from the shared catalogue (themes/_shared/widget-defs.js);
   * order here is the order they appear on screen.
   */
  overlay: {
    enabled: false,
    position: 'bottom', // top | bottom
    size: 'medium', // small | medium | large
    widgets: ['clock', 'cpuTemp', 'gpuTemp', 'ram'],
  },

  /**
   * Weather, off by default.
   *
   * The ONLY outbound network access in the app. Sends nothing but the
   * coordinates you looked up - no IP geolocation, which would hand a third
   * party your location without asking. Refreshed every 15 minutes.
   */
  weather: {
    enabled: false,
    place: '',
    latitude: null,
    longitude: null,
  },

  brightness: 100,
  /** JPEG quality for streamed frames. Lower = smaller = higher frame rate. */
  quality: 80,

  /** Rotate the panel 180 degrees, for coolers mounted the other way up. */
  flipped: false,

  /**
   * Frames per second sent to the panel.
   *
   * Committing a frame makes the panel re-composite. Starting the next
   * transfer before that finishes is what causes flickering, so this caps how
   * often frames go out. Lower is steadier; higher is smoother if the panel
   * keeps up.
   */
  maxFps: 8,

  startMinimised: false,
  autoStart: false,
};

/** Deep merge that only accepts keys present in the defaults. */
function merge(defaults, loaded) {
  if (!loaded || typeof loaded !== 'object') return { ...defaults };
  const out = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = loaded[key];
    if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      out[key] = merge(fallback, value);
    } else if (value === undefined || value === null) {
      out[key] = fallback;
    } else if (fallback === null) {
      // A null default carries no type to enforce. Without this, "optional
      // number" fields (weather coordinates) were discarded on every load,
      // because typeof null is 'object' and never matches a number.
      out[key] = value;
    } else if (typeof value === typeof fallback) {
      out[key] = value;
    } else {
      out[key] = fallback;
    }
  }
  return out;
}

class Settings {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'settings.json');
    this.values = { ...DEFAULTS };
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      this.values = merge(DEFAULTS, JSON.parse(raw));
    } catch {
      // Missing or unreadable - defaults are already in place.
      this.values = { ...DEFAULTS };
    }
    return this.values;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.values, null, 2));
      return true;
    } catch (err) {
      console.error('Could not save settings:', err.message);
      return false;
    }
  }

  /** Shallow-merge a patch into the current values and persist. */
  update(patch) {
    this.values = merge(DEFAULTS, { ...this.values, ...patch });
    this.save();
    return this.values;
  }
}

/** Celsius to the configured unit, with the suffix themes should display. */
function formatTemp(celsius, units) {
  if (celsius == null || !Number.isFinite(celsius)) return { value: null, unit: '°' };
  if (units === 'F') {
    return { value: celsius * 9 / 5 + 32, unit: '°F' };
  }
  return { value: celsius, unit: '°C' };
}

module.exports = { Settings, DEFAULTS, formatTemp };
