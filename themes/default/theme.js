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
  el('cpu-temp').textContent = cpu.tempC == null ? 'temp n/a' : `${round(cpu.tempC)}°C`;
  setRing(el('ring-cpu'), cpu.usagePct);
  setSeverity(el('card-cpu'), cpu.usagePct, 75, 92);

  // GPU - the ring tracks temperature, which is the number worth watching.
  const gpu = reading.gpu;
  if (gpu) {
    el('gpu-temp').textContent = round(gpu.tempC) ?? '--';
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
