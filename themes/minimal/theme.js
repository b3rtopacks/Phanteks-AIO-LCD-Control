'use strict';
/*
 * Minimal theme: a single large number.
 *
 * Which one it shows follows the readout toggles rather than adding another
 * setting: GPU if enabled, else CPU, else memory, else disk. Turning readouts
 * off in the app is therefore how you choose what this theme displays.
 */

const el = (id) => document.getElementById(id);

/** Pick what to show, in priority order, from whatever is enabled and present. */
function choose(sensors, settings) {
  const on = settings.sensors || {};

  if (on.gpu !== false && sensors.gpu) {
    return {
      icon: 'gpu',
      label: 'GPU',
      celsius: sensors.gpu.tempC,
      pct: sensors.gpu.usagePct,
      warn: 70,
      hot: 83,
      foot: `${Panel.num(sensors.gpu.usagePct) ?? '--'}% load · ${Panel.num(sensors.gpu.powerW) ?? '--'} W`,
    };
  }

  if (on.cpu !== false) {
    const hasTemp = sensors.cpu.tempC != null;
    return {
      icon: 'cpu',
      label: 'CPU',
      celsius: sensors.cpu.tempC,
      pct: sensors.cpu.usagePct,
      warn: 75,
      hot: 90,
      foot: hasTemp
        ? `${Panel.num(sensors.cpu.usagePct) ?? '--'}% load`
        : 'temperature needs LibreHardwareMonitor',
    };
  }

  if (on.memory !== false) {
    return {
      icon: 'memory',
      label: 'MEMORY',
      celsius: null,
      pct: sensors.memory.usagePct,
      warn: 80,
      hot: 93,
      foot: `${Panel.num(sensors.memory.usedGB, 1)} / ${Panel.num(sensors.memory.totalGB, 1)} GB`,
    };
  }

  if (sensors.disk) {
    return {
      icon: 'disk',
      label: 'DISK',
      celsius: null,
      pct: sensors.disk.usagePct,
      warn: 85,
      hot: 95,
      foot: `${Panel.num(sensors.disk.usedGB)} / ${Panel.num(sensors.disk.totalGB)} GB`,
    };
  }
  return null;
}

Panel.onData(({ sensors, settings, stale }) => {
  const stage = el('stage');
  stage.classList.toggle('stale', stale);
  if (!sensors) return;

  const pick = choose(sensors, settings);
  if (!pick) return;

  el('head-icon').innerHTML = Panel.icon(pick.icon);
  el('head-label').textContent = pick.label;

  // Temperature when there is one, otherwise the percentage.
  const t = Panel.temp(pick.celsius, settings.units);
  if (t.value != null) {
    el('big-val').textContent = Panel.num(t.value);
    el('big-unit').textContent = t.unit;
  } else {
    el('big-val').textContent = Panel.num(pick.pct) ?? '--';
    el('big-unit').textContent = '%';
  }

  Panel.bar(el('big-bar'), pick.pct);
  Panel.severity(stage, pick.celsius ?? pick.pct, pick.warn, pick.hot);
  el('foot').textContent = pick.foot;
});
