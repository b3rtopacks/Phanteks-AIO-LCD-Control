'use strict';
/*
 * Live data for dashboards, and the arithmetic the gauges are drawn from.
 *
 * Shared by the editor and the panel page; no DOM and no polling. A "feed" is
 * what the app already reads once a second:
 *
 *   { reading, sensors, units, clock24 }
 *
 * A binding is either 'slot:<id>', which follows the Readouts tab (automatic or
 * chosen there), or 'sensor:<key>', which pins one LibreHardwareMonitor sensor.
 */

(function (root) {
  const SLOTS = {
    cpuTemp: { label: 'CPU temperature', unit: '°C', type: 'Temperature', at: ['cpu', 'tempC'] },
    cpuLoad: { label: 'CPU load', unit: '%', type: 'Load', at: ['cpu', 'usagePct'] },
    cpuClock: { label: 'CPU clock', unit: 'MHz', type: 'Clock', at: ['cpu', 'clockMHz'] },
    gpuTemp: { label: 'GPU temperature', unit: '°C', type: 'Temperature', at: ['gpu', 'tempC'] },
    gpuLoad: { label: 'GPU load', unit: '%', type: 'Load', at: ['gpu', 'usagePct'] },
    gpuPower: { label: 'GPU power', unit: 'W', type: 'Power', at: ['gpu', 'powerW'] },
    ramLoad: { label: 'Memory', unit: '%', type: 'Load', at: ['memory', 'usagePct'] },
    fan1: { label: 'Fan speed 1', unit: 'RPM', type: 'Fan', custom: 'fan1' },
    fan2: { label: 'Fan speed 2', unit: 'RPM', type: 'Fan', custom: 'fan2' },
  };

  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  /** What a binding reads now. A missing source gives value null, never a stand-in. */
  function resolve(binding, feed) {
    const reading = (feed && feed.reading) || {};
    if (typeof binding === 'string' && binding.startsWith('slot:')) {
      const id = binding.slice(5);
      if (Object.hasOwn(SLOTS, id)) {
        const slot = SLOTS[id];
        if (slot.custom) {
          const s = reading.custom && reading.custom[slot.custom];
          return {
            label: s && s.value != null ? s.name : slot.label,
            value: s ? finite(s.value) : null,
            unit: slot.unit,
            type: slot.type,
          };
        }
        const [group, field] = slot.at;
        return {
          label: slot.label,
          value: finite(reading[group] && reading[group][field]),
          unit: slot.unit,
          type: slot.type,
        };
      }
    }
    if (typeof binding === 'string' && binding.startsWith('sensor:')) {
      const key = binding.slice(7);
      const s = ((feed && feed.sensors) || []).find((x) => x.key === key);
      if (s) return { label: s.name, value: finite(s.value), unit: s.unit, type: s.type };
    }
    return { label: 'Unavailable', value: null, unit: '', type: '' };
  }

  /**
   * Text for a reading. Ranges and thresholds stay in the sensor's own unit
   * (Celsius for temperatures); only what is printed follows the unit setting.
   */
  function format(result, decimals, units) {
    let { value, unit } = result;
    if (units === 'F' && unit === '°C') {
      unit = '°F';
      if (value !== null) value = (value * 9) / 5 + 32;
    }
    return value === null
      ? { value: '--', unit: '' }
      : { value: value.toFixed(decimals), unit };
  }

  /** Where a value sits between min and max, 0..1. */
  function fraction(value, min, max) {
    if (value === null || !(max > min)) return 0;
    return Math.min(1, Math.max(0, (value - min) / (max - min)));
  }

  function mix(a, b, t) {
    const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    return `#${[0, 1, 2]
      .map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t)
        .toString(16).padStart(2, '0'))
      .join('')}`;
  }

  /** The single colour for a reading, in solid and temperature modes. */
  function fillColour(p, value) {
    if (p.colorMode === 'temperature' && value !== null) {
      if (value >= p.hotAt) return p.hotColor;
      if (value >= p.warnAt) return p.warnColor;
    }
    return p.color;
  }

  /** Degrees swept clockwise from start to end; equal angles mean a full turn. */
  function sweepOf(start, end) {
    const raw = end - start;
    if (raw >= 360) return 360;
    const turned = ((raw % 360) + 360) % 360;
    return turned === 0 ? 360 : turned;
  }

  /** Angles are clockwise from 12 o'clock. */
  const point = (cx, cy, r, degrees) => {
    const a = (degrees * Math.PI) / 180;
    return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  };

  /**
   * Centre and radius that fit the arc itself - not its whole circle - into the
   * box, so a semicircle is not half empty space.
   */
  function arcGeometry({ width, height, startAngle, endAngle, thickness, radius }) {
    const sweep = sweepOf(startAngle, endAngle);
    const angles = [startAngle, startAngle + sweep];
    for (let a = Math.ceil(startAngle / 90) * 90; a < startAngle + sweep; a += 90) angles.push(a);
    const points = angles.map((a) => point(0, 0, 1, a));
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    const fitted = Math.min(
      (width - thickness) / Math.max(right - left, 0.001),
      (height - thickness) / Math.max(bottom - top, 0.001)
    );
    const r = Math.max(1, radius || fitted);
    return {
      r,
      cx: width / 2 - ((left + right) / 2) * r,
      cy: height / 2 - ((top + bottom) / 2) * r,
      sweep,
    };
  }

  /** SVG path along the arc, in pieces of at most 90 degrees so a full ring works. */
  function arcPath(cx, cy, r, from, to) {
    const n = (v) => Math.round(v * 100) / 100;
    const [x, y] = point(cx, cy, r, from);
    let path = `M ${n(x)} ${n(y)}`;
    const pieces = Math.max(1, Math.ceil((to - from) / 90));
    for (let i = 1; i <= pieces; i++) {
      const [px, py] = point(cx, cy, r, from + ((to - from) * i) / pieces);
      path += ` A ${n(r)} ${n(r)} 0 0 1 ${n(px)} ${n(py)}`;
    }
    return path;
  }

  /** Recent values for graphs, one series per binding however many graphs use it. */
  class History {
    constructor(limit = 600) {
      this.limit = limit;
      this.series = new Map();
    }

    /** Call once per sensor reading. */
    sample(bindings, feed) {
      const wanted = new Set(bindings);
      for (const binding of this.series.keys()) {
        if (!wanted.has(binding)) this.series.delete(binding);
      }
      for (const binding of wanted) {
        const list = this.series.get(binding) || [];
        list.push(resolve(binding, feed).value);
        if (list.length > this.limit) list.shift();
        this.series.set(binding, list);
      }
    }

    last(binding, count) {
      return (this.series.get(binding) || []).slice(-count);
    }
  }

  const api = {
    SLOTS, resolve, format, fraction, mix, fillColour, sweepOf, point, arcGeometry, arcPath,
    History,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DashboardData = api;
})(typeof window === 'object' ? window : this);
