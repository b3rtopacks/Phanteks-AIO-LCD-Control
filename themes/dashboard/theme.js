'use strict';
/*
 * Dashboard theme: CPU, GPU, memory and disk side by side, maximum information.
 *
 * Each ring shows the number that actually matters for that component -
 * temperature where a source exists, utilisation otherwise - with the secondary
 * figures underneath.
 */

const el = (id) => document.getElementById(id);

Panel.onData(({ sensors, settings, now, stale }) => {
  const c = Panel.clock(now);
  el('time').textContent = c.time;
  el('ampm').textContent = c.ampm;
  el('day').textContent = c.date;

  document.querySelector('.stage').classList.toggle('stale', stale);

  const wanted = {
    'card-cpu': settings.sensors.cpu !== false,
    'card-gpu': settings.sensors.gpu !== false,
    'card-mem': settings.sensors.memory !== false,
    'card-disk': settings.sensors.disk !== false,
  };
  let shown = 0;
  for (const [id, on] of Object.entries(wanted)) {
    const node = el(id);
    if (node) node.hidden = !on;
    if (on) shown++;
  }
  // Remaining cards stretch rather than leaving a hole where one was hidden.
  document.querySelector('.grid').style.gridTemplateColumns =
    `repeat(${Math.max(1, shown)}, 1fr)`;

  if (!sensors) return;

  /* CPU: ring tracks temperature when available, otherwise load. */
  const cpuTemp = Panel.temp(sensors.cpu.tempC, settings.units);
  if (cpuTemp.value != null) {
    el('cpu-val').textContent = Panel.num(cpuTemp.value);
    el('cpu-unit').textContent = cpuTemp.unit;
    Panel.ring(el('ring-cpu'), sensors.cpu.tempC);
    el('cpu-sub').textContent = `${Panel.num(sensors.cpu.usagePct) ?? '--'}% · ${sensors.cpu.cores} threads`;
  } else {
    el('cpu-val').textContent = Panel.num(sensors.cpu.usagePct) ?? '--';
    el('cpu-unit').textContent = '%';
    Panel.ring(el('ring-cpu'), sensors.cpu.usagePct);
    el('cpu-sub').textContent = 'temp n/a · run LibreHardwareMonitor';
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

  /* Disk */
  if (sensors.disk) {
    el('disk-val').textContent = Panel.num(sensors.disk.usagePct) ?? '--';
    Panel.ring(el('ring-disk'), sensors.disk.usagePct);
    Panel.severity(el('card-disk'), sensors.disk.usagePct, 85, 95);
    el('disk-sub').textContent =
      `${Panel.num(sensors.disk.usedGB)} / ${Panel.num(sensors.disk.totalGB)} GB`;
  } else {
    el('disk-val').textContent = '--';
    el('disk-sub').textContent = 'unavailable';
  }
});
