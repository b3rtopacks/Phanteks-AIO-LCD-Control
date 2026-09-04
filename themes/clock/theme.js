'use strict';
/*
 * Clock theme: time and date dominate, with a compact stat strip underneath.
 *
 * The strip honours the readout toggles, and the surviving stats stretch to
 * fill the width rather than leaving gaps where the hidden ones were.
 */

const el = (id) => document.getElementById(id);

Panel.onData(({ sensors, settings, now, stale }) => {
  const c = Panel.clock(now);
  el('time').textContent = c.time;
  el('ampm').textContent = c.ampm;
  el('day').textContent = c.date;

  document.querySelector('.stage').classList.toggle('stale', stale);

  // Show only the enabled readouts, and rebalance the grid around them.
  const wanted = {
    'stat-cpu': settings.sensors.cpu !== false,
    'stat-gpu': settings.sensors.gpu !== false,
    'stat-mem': settings.sensors.memory !== false,
    'stat-disk': settings.sensors.disk !== false,
  };
  let shown = 0;
  for (const [id, on] of Object.entries(wanted)) {
    const node = el(id);
    if (node) node.hidden = !on;
    if (on) shown++;
  }
  document.querySelector('.strip').style.gridTemplateColumns =
    `repeat(${Math.max(1, shown)}, 1fr)`;

  if (!sensors) return;

  // CPU - temperature when a source exists, otherwise load.
  const cpuTemp = Panel.temp(sensors.cpu.tempC, settings.units);
  if (cpuTemp.value != null) {
    el('cpu-val').textContent = Panel.num(cpuTemp.value);
    el('cpu-unit').textContent = cpuTemp.unit;
  } else {
    el('cpu-val').textContent = Panel.num(sensors.cpu.usagePct) ?? '--';
    el('cpu-unit').textContent = '%';
  }
  Panel.bar(el('cpu-bar'), sensors.cpu.usagePct);
  Panel.severity(el('stat-cpu'), sensors.cpu.tempC ?? sensors.cpu.usagePct, 75, 90);

  // GPU - temperature is the number worth watching.
  if (sensors.gpu) {
    const g = Panel.temp(sensors.gpu.tempC, settings.units);
    el('gpu-val').textContent = Panel.num(g.value) ?? '--';
    el('gpu-unit').textContent = g.unit;
    Panel.bar(el('gpu-bar'), sensors.gpu.usagePct);
    Panel.severity(el('stat-gpu'), sensors.gpu.tempC, 70, 83);
  } else {
    el('gpu-val').textContent = '--';
  }

  el('mem-val').textContent = Panel.num(sensors.memory.usagePct) ?? '--';
  Panel.bar(el('mem-bar'), sensors.memory.usagePct);
  Panel.severity(el('stat-mem'), sensors.memory.usagePct, 80, 93);

  if (sensors.disk) {
    el('disk-val').textContent = Panel.num(sensors.disk.usagePct) ?? '--';
    Panel.bar(el('disk-bar'), sensors.disk.usagePct);
    Panel.severity(el('stat-disk'), sensors.disk.usagePct, 85, 95);
  }
});
