'use strict';
/*
 * Default theme: clock across the top, CPU / GPU / memory beneath.
 *
 * Built on the shared helpers so gauges, units and readout toggles behave the
 * same as every other template.
 */

const el = (id) => document.getElementById(id);

Panel.onData(({ sensors, settings, now, stale }) => {
  const c = Panel.clock(now);
  el('time').textContent = c.time;
  el('ampm').textContent = c.ampm;
  el('day').textContent = c.date;

  document.querySelector('.stage').classList.toggle('stale', stale);

  // Hide switched-off readouts and let the rest fill the width.
  const wanted = {
    'card-cpu': settings.sensors.cpu !== false,
    'card-gpu': settings.sensors.gpu !== false,
    'card-mem': settings.sensors.memory !== false,
  };
  let shown = 0;
  for (const [id, on] of Object.entries(wanted)) {
    el(id).hidden = !on;
    if (on) shown++;
  }
  if (shown === 0) {
    el('card-cpu').hidden = false; // never leave the panel empty
    shown = 1;
  }
  document.querySelector('.cards').style.gridTemplateColumns = `repeat(${shown}, 1fr)`;

  if (!sensors) return;

  /* CPU - temperature when a source exists, otherwise load. */
  const cpuTemp = Panel.temp(sensors.cpu.tempC, settings.units);
  if (cpuTemp.value != null) {
    el('cpu-val').textContent = Panel.num(cpuTemp.value);
    el('cpu-unit').textContent = cpuTemp.unit;
    Panel.ring(el('ring-cpu'), sensors.cpu.tempC);
    el('cpu-sub').textContent = `${Panel.num(sensors.cpu.usagePct) ?? '--'}% load`;
  } else {
    el('cpu-val').textContent = Panel.num(sensors.cpu.usagePct) ?? '--';
    el('cpu-unit').textContent = '%';
    Panel.ring(el('ring-cpu'), sensors.cpu.usagePct);
    el('cpu-sub').textContent = 'temp n/a';
  }
  Panel.severity(el('card-cpu'), sensors.cpu.tempC ?? sensors.cpu.usagePct, 75, 90);

  /* GPU */
  if (sensors.gpu) {
    const g = Panel.temp(sensors.gpu.tempC, settings.units);
    el('gpu-val').textContent = Panel.num(g.value) ?? '--';
    el('gpu-unit').textContent = g.unit;
    Panel.ring(el('ring-gpu'), sensors.gpu.tempC);
    Panel.severity(el('card-gpu'), sensors.gpu.tempC, 70, 83);
    el('gpu-sub').textContent =
      `${Panel.num(sensors.gpu.usagePct) ?? '--'}% · ${Panel.num(sensors.gpu.powerW) ?? '--'} W`;
  } else {
    el('gpu-val').textContent = '--';
    el('gpu-sub').textContent = 'no NVIDIA GPU found';
  }

  /* Memory */
  el('mem-val').textContent = Panel.num(sensors.memory.usagePct) ?? '--';
  Panel.ring(el('ring-mem'), sensors.memory.usagePct);
  Panel.severity(el('card-mem'), sensors.memory.usagePct, 80, 93);
  el('mem-sub').textContent =
    `${Panel.num(sensors.memory.usedGB, 1)} / ${Panel.num(sensors.memory.totalGB, 1)} GB`;
});
