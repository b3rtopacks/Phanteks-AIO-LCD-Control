'use strict';
/*
 * Alarm clock theme.
 *
 * Two things worth knowing before editing this file:
 *
 * 1. The digits are SVG, rebuilt only when the displayed time actually
 *    changes. This page repaints once a second, and replacing forty polygons
 *    sixty times a minute for no reason is exactly the kind of churn that made
 *    the app leak the first time round.
 *
 * 2. Nothing here animates in CSS. Themes render in a hidden offscreen window
 *    where transitions and keyframes do not advance, so the colon "blink" is
 *    driven from the render tick instead. It dims rather than disappears: at
 *    low frame rates a hard on/off blink samples badly and reads as a fault,
 *    while a dimmed dot just looks like a clock pulsing.
 */

const el = (id) => document.getElementById(id);

/* ---------- seven-segment digits ---------- */

/*
 * Segment names follow the usual convention:
 *
 *      a
 *    f   b
 *      g
 *    e   c
 *      d
 */
const SEGMENTS = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  ' ': '',
};

const W = 60;
const H = 100;
const T = 5.5; // half-thickness

/** A horizontal bar, drawn as a stretched hexagon so the ends mitre. */
const hbar = (y, xa, xb) =>
  `${xa},${y} ${xa + T},${y - T} ${xb - T},${y - T} ${xb},${y} ${xb - T},${y + T} ${xa + T},${y + T}`;

/** A vertical bar, same idea. */
const vbar = (x, ya, yb) =>
  `${x},${ya} ${x + T},${ya + T} ${x + T},${yb - T} ${x},${yb} ${x - T},${yb - T} ${x - T},${ya + T}`;

const GEOMETRY = {
  a: hbar(8, 11, 49),
  g: hbar(50, 11, 49),
  d: hbar(92, 11, 49),
  f: vbar(8, 13, 47),
  b: vbar(52, 13, 47),
  e: vbar(8, 53, 87),
  c: vbar(52, 53, 87),
};

/** One digit as an SVG string. Unlit segments are drawn too - that is the look. */
function digitSvg(ch) {
  const on = SEGMENTS[ch] || '';
  const parts = Object.entries(GEOMETRY).map(
    ([name, points]) =>
      `<polygon class="${on.includes(name) ? 'seg-on' : 'seg-off'}" points="${points}"/>`
  );
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${parts.join('')}</svg>`;
}

/**
 * Render "HH:MM" as segment digits with a colon between.
 * A leading zero on the hour is blanked, the way a bedside clock does it.
 */
function renderDigits(container, text) {
  if (container.dataset.shown === text) return; // nothing changed, leave the DOM alone
  container.dataset.shown = text;

  const html = [];
  for (const ch of text) {
    if (ch === ':') {
      html.push('<span class="colon" id="colon"><i></i><i></i></span>');
    } else {
      html.push(digitSvg(ch));
    }
  }
  container.innerHTML = html.join('');
}

/* ---------- strip ---------- */

/** One reading in the bottom strip. */
function cell(key, value, unit, level, warnAt, hotAt) {
  const node = document.createElement('div');
  node.className = 'cell';
  if (level != null && Number.isFinite(level)) {
    if (level >= hotAt) node.classList.add('hot');
    else if (level >= warnAt) node.classList.add('warn');
  }
  node.innerHTML =
    `<span class="k">${key}</span>` +
    `<span class="v">${value}</span>` +
    (unit ? `<span class="u">${unit}</span>` : '');
  return node;
}

/* ---------- render ---------- */

Panel.onData(({ sensors, settings, now, stale }) => {
  const stage = document.querySelector('.stage');
  stage.classList.toggle('stale', stale);

  /* -- time -- */
  let hours = now.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const hh = hours < 10 ? ` ${hours}` : String(hours);
  const mm = String(now.getMinutes()).padStart(2, '0');

  renderDigits(el('digits'), `${hh}:${mm}`);
  el('secs').textContent = String(now.getSeconds()).padStart(2, '0');
  el('ampm').textContent = ampm;

  // Pulse the colon off the seconds. Dimmed, not hidden - see the note above.
  const colon = el('colon');
  if (colon) colon.classList.toggle('dim', now.getSeconds() % 2 === 1);

  /* -- day and date -- */
  el('weekday').textContent = now.toLocaleDateString(undefined, { weekday: 'long' });
  el('date').textContent = now.toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
  });

  if (!sensors) return;

  /* -- place, top right, only when weather is on and resolved -- */
  const weather = sensors.weather;
  el('place').textContent =
    weather && weather.place ? weather.place.split(',')[0].trim() : '';

  /* -- bottom strip -- */
  const cells = [];

  if (weather && weather.tempC != null) {
    const t = Panel.temp(weather.tempC, settings.units);
    cells.push(cell('OUT', Panel.num(t.value), t.unit));
    if (weather.condition) {
      const c = document.createElement('div');
      c.className = 'cell';
      c.innerHTML = `<span class="k">${weather.condition}</span>`;
      cells.push(c);
    }
  }

  if (settings.sensors.cpu !== false) {
    const t = Panel.temp(sensors.cpu.tempC, settings.units);
    if (t.value != null) {
      cells.push(cell('CPU', Panel.num(t.value), t.unit, sensors.cpu.tempC, 75, 90));
    } else {
      cells.push(cell('CPU', Panel.num(sensors.cpu.usagePct) ?? '--', '%', sensors.cpu.usagePct, 80, 95));
    }
  }

  if (settings.sensors.gpu !== false && sensors.gpu) {
    const t = Panel.temp(sensors.gpu.tempC, settings.units);
    cells.push(cell('GPU', Panel.num(t.value) ?? '--', t.unit, sensors.gpu.tempC, 70, 83));
  }

  if (settings.sensors.memory !== false) {
    cells.push(
      cell('RAM', Panel.num(sensors.memory.usagePct) ?? '--', '%', sensors.memory.usagePct, 80, 93)
    );
  }

  if (settings.sensors.disk !== false && sensors.disk) {
    cells.push(
      cell('DISK', Panel.num(sensors.disk.usagePct) ?? '--', '%', sensors.disk.usagePct, 85, 95)
    );
  }

  el('strip').replaceChildren(...cells);
});
