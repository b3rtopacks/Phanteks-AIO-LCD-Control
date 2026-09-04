'use strict';
/*
 * Default theme logic.
 *
 * Receives sensor readings from the main process and updates the DOM. No Node
 * access here - a theme is just a web page, which is the point: restyling the
 * panel means editing HTML and CSS.
 */

const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // matches r="52" in the markup

/** Readings older than this mean the feed stalled; dim the cards. */
const STALE_AFTER_MS = 5000;

const el = (id) => document.getElementById(id);
let lastReadingAt = 0;
let lastReading = null;

/** Settings arrive from the main process and can change at any time. */
let settings = { units: 'C', sensors: { cpu: true, gpu: true, memory: true } };

/** Celsius in, configured unit out. Thresholds stay in Celsius throughout. */
function toDisplayTemp(celsius) {
  if (celsius == null || !Number.isFinite(celsius)) return null;
  return settings.units === 'F' ? celsius * 9 / 5 + 32 : celsius;
}

const unitSuffix = () => (settings.units === 'F' ? '°F' : '°C');

/**
 * Show or hide cards per the chosen profile, and stretch the survivors to fill
 * the width - one card alone should not sit in a third of the panel.
 */
function applyProfile() {
  const shown = [];
  const map = { 'card-cpu': 'cpu', 'card-gpu': 'gpu', 'card-mem': 'memory' };
  for (const [id, key] of Object.entries(map)) {
    const on = settings.sensors[key] !== false;
    el(id).hidden = !on;
    if (on) shown.push(id);
  }
  // Guard against every card being switched off.
  if (shown.length === 0) {
    el('card-cpu').hidden = false;
    shown.push('card-cpu');
  }
  document.querySelector('.cards').style.gridTemplateColumns =
    `repeat(${shown.length}, 1fr)`;
}

/** Drive a ring from 0-100. */
function setRing(ring, pct) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - clamped / 100));
}

/** Apply warn/hot styling from a value and its thresholds. */
function setSeverity(card, value, warnAt, hotAt) {
  card.classList.remove('warn', 'hot');
  if (value == null) return;
  if (value >= hotAt) card.classList.add('hot');
  else if (value >= warnAt) card.classList.add('warn');
}

const round = (n, digits = 0) =>
  n == null || !Number.isFinite(n) ? null : n.toFixed(digits);

function renderClock(date) {
  let hours = date.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');

  el('time').textContent = `${hours}:${minutes}`;
  el('ampm').textContent = ampm;
  el('date').textContent = date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function render(reading) {
  lastReading = reading;
  lastReadingAt = Date.now();
  renderClock(new Date(reading.time));

  // CPU - temperature has no source on this machine yet, so it renders as a
  // placeholder rather than a fake zero.
  const cpu = reading.cpu;
  el('cpu-usage').textContent = round(cpu.usagePct) ?? '--';
  el('cpu-name').textContent = cpu.model
    .replace(/\(R\)|\(TM\)|CPU|Processor/gi, '')
    .replace(/\d+-Core/i, '')
    .trim();
  el('cpu-temp').textContent =
    cpu.tempC == null ? 'temp n/a' : `${round(toDisplayTemp(cpu.tempC))}${unitSuffix()}`;
  setRing(el('ring-cpu'), cpu.usagePct);
  setSeverity(el('card-cpu'), cpu.usagePct, 75, 92);

  // GPU - the ring tracks temperature, which is the number worth watching.
  // The ring and the severity thresholds stay in Celsius; only the printed
  // number is converted, so switching to Fahrenheit cannot shift the colours.
  const gpu = reading.gpu;
  if (gpu) {
    el('gpu-temp').textContent = round(toDisplayTemp(gpu.tempC)) ?? '--';
    el('gpu-unit').textContent = settings.units === 'F' ? '°F' : '°C';
    el('gpu-usage').textContent = round(gpu.usagePct) ?? '--';
    el('gpu-power').textContent = round(gpu.powerW) ?? '--';
    setRing(el('ring-gpu'), gpu.tempC);
    setSeverity(el('card-gpu'), gpu.tempC, 70, 83);
    el('card-gpu').classList.remove('stale');
  } else {
    el('gpu-temp').textContent = '--';
    el('card-gpu').classList.add('stale');
  }

  const mem = reading.memory;
  el('mem-pct').textContent = round(mem.usagePct) ?? '--';
  el('mem-used').textContent = round(mem.usedGB, 1) ?? '--';
  el('mem-total').textContent = round(mem.totalGB, 1) ?? '--';
  setRing(el('ring-mem'), mem.usagePct);
  setSeverity(el('card-mem'), mem.usagePct, 80, 93);
}

window.aio.onSensors(render);

window.aio.onSettings((next) => {
  settings = next;
  applyProfile();
  // Re-render immediately so a unit change is visible without waiting a tick.
  if (lastReading) render(lastReading);
});

window.aio
  .getSettings()
  .then((next) => {
    settings = next;
    applyProfile();
    if (lastReading) render(lastReading);
  })
  .catch(() => applyProfile());

// Keep the clock moving between sensor ticks, and dim everything if the feed
// dies so a frozen panel is visibly frozen rather than quietly wrong.
setInterval(() => {
  renderClock(new Date());
  const stale = Date.now() - lastReadingAt > STALE_AFTER_MS;
  document.querySelectorAll('.card').forEach((card) => {
    card.classList.toggle('stale', stale);
  });
}, 1000);

renderClock(new Date());
