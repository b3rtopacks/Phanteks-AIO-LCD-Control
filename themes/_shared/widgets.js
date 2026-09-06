'use strict';
/*
 * Shared theme helpers.
 *
 * A theme is an ordinary web page with no Node access. This wraps the small
 * bridge the app exposes (window.aio) into something convenient: subscribe once
 * with Panel.onData and get sensor readings plus settings together, already
 * unit-converted, with the clock ticking between sensor updates.
 *
 * Everything here is deliberately dependency-free.
 */

(function () {
  const STALE_AFTER_MS = 5000;

  /* ---------- icons ---------- */

  const ICONS = {
    cpu:
      '<rect x="7" y="7" width="10" height="10" rx="2"/><rect x="3.5" y="3.5" width="17" height="17" rx="3"/>' +
      '<path d="M8 1.5v2M12 1.5v2M16 1.5v2M8 20.5v2M12 20.5v2M16 20.5v2"/>' +
      '<path d="M1.5 8h2M1.5 12h2M1.5 16h2M20.5 8h2M20.5 12h2M20.5 16h2"/>',
    gpu:
      '<rect x="2" y="5" width="20" height="13" rx="2.5"/><circle cx="9" cy="11.5" r="3.2"/>' +
      '<circle cx="16.5" cy="9" r="1.3"/><path d="M6 18v3M18 18v3"/>',
    memory:
      '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 18v2.5M10 18v2.5M14 18v2.5M18 18v2.5"/>' +
      '<path d="M7 10.5h10M7 13.5h10"/>',
    disk:
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M18.5 18.5l-4.2-4.2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6.5V12l4 2.2"/>',
    calendar:
      '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    thermometer:
      '<path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4.5 4.5 0 1 0 4 0z"/><path d="M12 9v6.5"/>',
    power: '<path d="M12 2.5v9"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
    location: '<path d="M12 22s7.5-6.3 7.5-12a7.5 7.5 0 1 0-15 0C4.5 15.7 12 22 12 22z"/><circle cx="12" cy="10" r="2.8"/>',
  };

  /** Inline SVG string for an icon name. */
  function icon(name) {
    const body = ICONS[name];
    if (!body) return '';
    return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  }

  /** Replace <i data-icon="cpu"></i> placeholders with real SVG. */
  function renderIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => {
      if (el.dataset.iconDone) return;
      el.innerHTML = icon(el.dataset.icon);
      el.dataset.iconDone = '1';
    });
  }

  /* ---------- formatting ---------- */

  const num = (n, digits = 0) =>
    n == null || !Number.isFinite(n) ? null : Number(n).toFixed(digits);

  /**
   * Convert Celsius to the configured unit.
   * Thresholds stay in Celsius everywhere, so switching units never changes
   * which readings count as warm or hot.
   */
  function temp(celsius, units) {
    if (celsius == null || !Number.isFinite(celsius)) {
      return { value: null, unit: units === 'F' ? '°F' : '°C' };
    }
    return units === 'F'
      ? { value: (celsius * 9) / 5 + 32, unit: '°F' }
      : { value: celsius, unit: '°C' };
  }

  /* ---------- gauges ---------- */

  /** Drive a ring from a 0-100 percentage. */
  function ring(el, pct) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    el.style.setProperty('--pct', String(clamped));
  }

  /** Drive a bar from a 0-100 percentage. */
  function bar(el, pct) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    el.style.width = `${clamped}%`;
  }

  /** Apply warn/hot classes from a value and its Celsius thresholds. */
  function severity(el, value, warnAt, hotAt) {
    if (!el) return;
    el.classList.remove('warn', 'hot');
    if (value == null || !Number.isFinite(value)) return;
    if (value >= hotAt) el.classList.add('hot');
    else if (value >= warnAt) el.classList.add('warn');
  }

  /* ---------- clock ---------- */

  /**
   * Push the configured accent into the CSS custom property the shared
   * stylesheet already uses.
   *
   * Done once per settings change rather than per render: writing a custom
   * property invalidates style for the subtree, and these pages repaint
   * several times a second.
   */
  let appliedAccent = null;
  function applyAppearance(settings) {
    const accent = settings && settings.appearance && settings.appearance.accent;
    if (!accent || accent === appliedAccent) return;
    if (!/^#[0-9a-f]{6}$/i.test(accent)) return; // ignore anything unexpected
    appliedAccent = accent;
    document.documentElement.style.setProperty('--accent', accent);
  }

  function clock(date, hour12 = true) {
    let hours = date.getHours();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    if (hour12) hours = hours % 12 || 12;
    return {
      time: `${hour12 ? hours : String(hours).padStart(2, '0')}:${String(
        date.getMinutes()
      ).padStart(2, '0')}`,
      seconds: String(date.getSeconds()).padStart(2, '0'),
      ampm: hour12 ? ampm : '',
      date: date.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
      weekday: date.toLocaleDateString(undefined, { weekday: 'long' }),
    };
  }

  /* ---------- widget bar ---------- */

  /**
   * Draw a row of widgets from the catalogue.
   *
   * Rebuilt on each call rather than diffed: a handful of small tiles is
   * nothing to re-create, and it keeps ordering and hiding trivially correct.
   * A widget whose source is missing returns null from build() and is simply
   * skipped, so an absent GPU leaves a tidy row rather than a gap.
   */
  function renderWidgetBar(container, ids, data, style = 'tiles') {
    if (!container || !window.WidgetDefs) return;

    const tiles = [];
    for (const id of ids || []) {
      const def = window.WidgetDefs.get(id);
      if (!def) continue;

      let out = null;
      try {
        out = def.build(data);
      } catch {
        out = null; // one bad widget must not blank the row
      }
      if (!out) continue;

      const hasLevel = out.level != null && Number.isFinite(out.level);
      // A dial needs something to sweep. A clock has no percentage, so it stays
      // text even in gauge mode rather than drawing an empty or fake ring.
      const dial = (style === 'ring' || style === 'arc') && hasLevel;

      const tile = document.createElement('div');
      tile.className = dial ? `wtile wdial-tile ${style}` : 'wtile';
      if (out.wide && !dial) tile.classList.add('wide');
      if (hasLevel) {
        if (out.hot != null && out.level >= out.hot) tile.classList.add('hot');
        else if (out.warn != null && out.level >= out.warn) tile.classList.add('warn');
      }

      const head = document.createElement('div');
      head.className = 'wkey';
      const labelText = out.label === undefined ? def.label : out.label;
      head.innerHTML = `${icon(def.icon)}<span>${labelText}</span>`;

      if (dial) {
        const gauge = document.createElement('div');
        gauge.className = 'wdial';
        gauge.style.setProperty('--pct', String(Math.max(0, Math.min(100, out.level))));
        gauge.innerHTML =
          '<span class="wdial-arc"></span>' +
          `<span class="wdial-read"><span class="wnum">${out.value}</span>` +
          (out.unit ? `<span class="wunit">${out.unit}</span>` : '') +
          '</span>';
        // Label under the dial: the number lives inside the ring.
        tile.append(gauge, head);
      } else {
        const val = document.createElement('div');
        val.className = 'wval';
        val.innerHTML =
          `<span class="wnum">${out.value}</span>` +
          (out.unit ? `<span class="wunit">${out.unit}</span>` : '');
        tile.append(head, val);
      }

      if (out.sub && !dial) {
        const sub = document.createElement('div');
        sub.className = 'wsub';
        sub.textContent = out.sub;
        tile.appendChild(sub);
      }
      tiles.push(tile);
    }
    container.replaceChildren(...tiles);
  }

  /* ---------- wiring ---------- */

  /**
   * Subscribe to sensors and settings together.
   *
   * `render({ sensors, settings, now, stale })` is called on every sensor tick,
   * on every settings change, and once a second so clocks keep moving and a
   * dead feed becomes visible instead of silently frozen.
   */
  function onData(render) {
    let sensors = null;
    let settings = { units: 'C', sensors: { cpu: true, gpu: true, memory: true } };
    let lastAt = 0;

    const paint = () => {
      const stale = lastAt > 0 && Date.now() - lastAt > STALE_AFTER_MS;
      applyAppearance(settings);
      try {
        render({ sensors, settings, now: new Date(), stale });
      } catch (err) {
        // Surfaced through the main process console rather than dying silently.
        console.error('theme render failed:', err && err.message);
      }
    };

    if (window.aio) {
      window.aio.onSensors((reading) => {
        sensors = reading;
        lastAt = Date.now();
        paint();
      });
      window.aio.onSettings((next) => {
        settings = next;
        paint();
      });
      window.aio
        .getSettings()
        .then((next) => {
          settings = next;
          paint();
        })
        .catch(() => paint());
    }

    setInterval(paint, 1000);
    renderIcons();
    paint();
  }

  window.Panel = {
    onData, icon, renderIcons, temp, num, ring, bar, severity, clock, renderWidgetBar,
    applyAppearance,
  };
})();
