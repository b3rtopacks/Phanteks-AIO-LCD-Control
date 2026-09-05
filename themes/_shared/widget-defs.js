'use strict';
/*
 * The widget catalogue.
 *
 * One definition per readout, shared by the themes that draw widgets and by the
 * settings UI that lists them - so a widget added here appears in both without
 * touching either.
 *
 * Each widget turns a sensor reading into a small, uniform shape:
 *
 *   { icon, label, value, unit, sub, level }
 *
 * `level` is a raw Celsius or percentage figure used only for warn/hot
 * colouring, kept separate from `value` so unit conversion can never move a
 * threshold.
 */

(function () {
  const n = (v, digits = 0) =>
    v == null || !Number.isFinite(v) ? null : Number(v).toFixed(digits);

  /** Celsius in, configured unit out. */
  function temp(celsius, units) {
    if (celsius == null || !Number.isFinite(celsius)) return { value: null, unit: '°' };
    return units === 'F'
      ? { value: celsius * 9 / 5 + 32, unit: '°F' }
      : { value: celsius, unit: '°C' };
  }

  const WIDGETS = [
    {
      id: 'clock',
      label: 'Clock',
      icon: 'clock',
      build: ({ now, settings }) => {
        let h = now.getHours();
        const ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return {
          label: '',
          value: `${h}:${String(now.getMinutes()).padStart(2, '0')}`,
          unit: ampm,
          sub: null,
          wide: true,
        };
      },
    },
    {
      id: 'date',
      label: 'Date',
      icon: 'calendar',
      build: ({ now }) => ({
        label: '',
        value: now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        unit: '',
        sub: now.toLocaleDateString(undefined, { weekday: 'long' }),
        wide: true,
      }),
    },
    {
      id: 'cpuTemp',
      requires: 'lhm',
      label: 'CPU temperature',
      icon: 'cpu',
      build: ({ sensors, settings }) => {
        const t = temp(sensors.cpu.tempC, settings.units);
        return {
          label: 'CPU',
          value: n(t.value) ?? '--',
          unit: t.value == null ? '' : t.unit,
          sub: t.value == null ? 'n/a' : null,
          level: sensors.cpu.tempC,
          warn: 75,
          hot: 90,
        };
      },
    },
    {
      id: 'cpuLoad',
      label: 'CPU load',
      icon: 'cpu',
      build: ({ sensors }) => ({
        label: 'CPU',
        value: n(sensors.cpu.usagePct) ?? '--',
        unit: '%',
        level: sensors.cpu.usagePct,
        warn: 80,
        hot: 93,
      }),
    },
    {
      id: 'gpuTemp',
      requires: 'gpu',
      label: 'GPU temperature',
      icon: 'gpu',
      build: ({ sensors, settings }) => {
        if (!sensors.gpu) return null;
        const t = temp(sensors.gpu.tempC, settings.units);
        return {
          label: 'GPU',
          value: n(t.value) ?? '--',
          unit: t.unit,
          level: sensors.gpu.tempC,
          warn: 70,
          hot: 83,
        };
      },
    },
    {
      id: 'gpuLoad',
      requires: 'gpu',
      label: 'GPU load',
      icon: 'gpu',
      build: ({ sensors }) => {
        if (!sensors.gpu) return null;
        return {
          label: 'GPU',
          value: n(sensors.gpu.usagePct) ?? '--',
          unit: '%',
          level: sensors.gpu.usagePct,
          warn: 85,
          hot: 96,
        };
      },
    },
    {
      id: 'gpuPower',
      requires: 'gpu',
      label: 'GPU power',
      icon: 'power',
      build: ({ sensors }) => {
        if (!sensors.gpu) return null;
        return {
          label: 'GPU',
          value: n(sensors.gpu.powerW) ?? '--',
          unit: 'W',
        };
      },
    },
    {
      id: 'ram',
      label: 'Memory',
      icon: 'memory',
      build: ({ sensors }) => ({
        label: 'RAM',
        value: n(sensors.memory.usagePct) ?? '--',
        unit: '%',
        sub: `${n(sensors.memory.usedGB, 1)} / ${n(sensors.memory.totalGB, 1)} GB`,
        level: sensors.memory.usagePct,
        warn: 80,
        hot: 93,
      }),
    },
    {
      id: 'disk',
      label: 'Disk',
      icon: 'disk',
      build: ({ sensors }) => {
        if (!sensors.disk) return null;
        return {
          label: 'DISK',
          value: n(sensors.disk.usagePct) ?? '--',
          unit: '%',
          sub: `${n(sensors.disk.usedGB)} / ${n(sensors.disk.totalGB)} GB`,
          level: sensors.disk.usagePct,
          warn: 85,
          hot: 95,
        };
      },
    },
    /* ---- weather: present only when enabled and a place is set ---- */
    {
      id: 'weather',
      requires: 'weather',
      label: 'Weather',
      icon: 'thermometer',
      build: ({ sensors, settings }) => {
        const w = sensors && sensors.weather;
        if (!w || w.tempC == null) return null;
        const t = temp(w.tempC, settings.units);
        return {
          label: '',
          value: n(t.value),
          unit: t.unit,
          sub: w.condition,
        };
      },
    },
    {
      id: 'weatherFeels',
      requires: 'weather',
      label: 'Weather — feels like',
      icon: 'thermometer',
      build: ({ sensors, settings }) => {
        const w = sensors && sensors.weather;
        if (!w || w.feelsLikeC == null) return null;
        const t = temp(w.feelsLikeC, settings.units);
        return { label: 'FEELS', value: n(t.value), unit: t.unit };
      },
    },
    {
      id: 'humidity',
      requires: 'weather',
      label: 'Humidity',
      icon: 'thermometer',
      build: ({ sensors }) => {
        const w = sensors && sensors.weather;
        if (!w || w.humidity == null) return null;
        return { label: 'HUMIDITY', value: n(w.humidity), unit: '%' };
      },
    },
    {
      id: 'wind',
      requires: 'weather',
      label: 'Wind',
      icon: 'power',
      build: ({ sensors }) => {
        const w = sensors && sensors.weather;
        if (!w || w.windKph == null) return null;
        return { label: 'WIND', value: n(w.windKph), unit: 'km/h' };
      },
    },
    {
      id: 'location',
      requires: 'weather',
      label: 'Location',
      icon: 'location',
      build: ({ sensors }) => {
        const w = sensors && sensors.weather;
        if (!w || !w.place) return null;
        // Just the town; the full "Town, Region, Country" is too long here.
        return { label: '', value: w.place.split(',')[0].trim(), unit: '', wide: true };
      },
    },
  ];

  const byId = new Map(WIDGETS.map((w) => [w.id, w]));

  window.WidgetDefs = {
    all: WIDGETS,
    get: (id) => byId.get(id),
    /** Catalogue for the settings UI: id and label only. */
    list: () => WIDGETS.map((w) => ({ id: w.id, label: w.label, icon: w.icon, requires: w.requires || null })),
  };
})();
