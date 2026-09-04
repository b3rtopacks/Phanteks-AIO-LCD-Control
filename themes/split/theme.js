'use strict';
/*
 * Split theme.
 *
 * The rows honour the readout toggles and simply collapse when switched off -
 * the remaining ones re-centre rather than leaving a hole, because the column
 * is centred rather than top-aligned.
 *
 * The weather block on the left appears only once weather is enabled AND a
 * place has resolved, so turning it on before picking a town does not leave a
 * row of dashes on the panel.
 */

const el = (id) => document.getElementById(id);

/** Fill one row: value, unit, secondary text, bar and severity colour. */
function row(id, { value, unit, sub, pct, level, warnAt, hotAt }) {
  const node = el(`row-${id}`);
  if (!node) return;

  el(`${id}-val`).textContent = value ?? '--';
  const unitNode = el(`${id}-unit`);
  if (unitNode && unit != null) unitNode.textContent = unit;
  el(`${id}-sub`).textContent = sub || '';

  Panel.bar(el(`${id}-bar`), pct);
  Panel.severity(node, level, warnAt, hotAt);
}

Panel.onData(({ sensors, settings, now, stale }) => {
  const c = Panel.clock(now);
  el('time').textContent = c.time;
  el('ampm').textContent = c.ampm;
  el('weekday').textContent = c.weekday;
  el('date').textContent = now.toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
  });

  document.querySelector('.stage').classList.toggle('stale', stale);

  el('row-cpu').hidden = settings.sensors.cpu === false;
  el('row-gpu').hidden = settings.sensors.gpu === false;
  el('row-mem').hidden = settings.sensors.memory === false;
  el('row-disk').hidden = settings.sensors.disk === false;

  if (!sensors) return;

  /* ---- weather ---- */
  const w = sensors.weather;
  const haveWeather = !!(w && w.tempC != null);
  el('wx').hidden = !haveWeather;
  if (haveWeather) {
    const t = Panel.temp(w.tempC, settings.units);
    el('wx-temp').textContent = Panel.num(t.value);
    el('wx-unit').textContent = t.unit;
    el('wx-cond').textContent = w.condition || '';
    el('wx-place').textContent = w.place ? w.place.split(',')[0].trim() : '';
  }

  /* ---- CPU: temperature when we have a source, load otherwise ---- */
  const cpuTemp = Panel.temp(sensors.cpu.tempC, settings.units);
  const cpuLoad = Panel.num(sensors.cpu.usagePct);
  row('cpu', {
    value: cpuTemp.value != null ? Panel.num(cpuTemp.value) : cpuLoad,
    unit: cpuTemp.value != null ? cpuTemp.unit : '%',
    sub: cpuTemp.value != null && cpuLoad != null ? `${cpuLoad}% load` : '',
    pct: sensors.cpu.usagePct,
    level: sensors.cpu.tempC ?? sensors.cpu.usagePct,
    warnAt: 75,
    hotAt: 90,
  });

  /* ---- GPU ---- */
  if (sensors.gpu) {
    const g = Panel.temp(sensors.gpu.tempC, settings.units);
    const load = Panel.num(sensors.gpu.usagePct);
    const power = Panel.num(sensors.gpu.powerW);
    const bits = [];
    if (load != null) bits.push(`${load}% load`);
    if (power != null) bits.push(`${power} W`);
    row('gpu', {
      value: Panel.num(g.value),
      unit: g.unit,
      sub: bits.join('  ·  '),
      pct: sensors.gpu.usagePct,
      level: sensors.gpu.tempC,
      warnAt: 70,
      hotAt: 83,
    });
  }

  /* ---- memory ---- */
  row('mem', {
    value: Panel.num(sensors.memory.usagePct),
    sub:
      sensors.memory.usedGB != null
        ? `${Panel.num(sensors.memory.usedGB, 1)} / ${Panel.num(sensors.memory.totalGB, 1)} GB`
        : '',
    pct: sensors.memory.usagePct,
    level: sensors.memory.usagePct,
    warnAt: 80,
    hotAt: 93,
  });

  /* ---- disk ---- */
  if (sensors.disk) {
    row('disk', {
      value: Panel.num(sensors.disk.usagePct),
      sub:
        sensors.disk.usedGB != null
          ? `${Panel.num(sensors.disk.usedGB)} / ${Panel.num(sensors.disk.totalGB)} GB`
          : '',
      pct: sensors.disk.usagePct,
      level: sensors.disk.usagePct,
      warnAt: 85,
      hotAt: 95,
    });
  }
});
