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
 * coloring, kept separate from `value` so unit conversion can never move a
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

  /**
   * Hours and minutes, honouring the 24-hour setting.
   *
   * Shared so every clock widget agrees: a panel showing 3:17 next to 15:17
   * would be a bug nobody would think to look for.
   */
  function hhmm(now, settings) {
    const use24 = !!(settings && settings.appearance && settings.appearance.clock24);
    const mm = String(now.getMinutes()).padStart(2, '0');
    if (use24) {
      return { time: `${String(now.getHours()).padStart(2, '0')}:${mm}`, suffix: '' };
    }
    const h = now.getHours() % 12 || 12;
    return { time: `${h}:${mm}`, suffix: now.getHours() >= 12 ? 'PM' : 'AM' };
  }

  /** A user-chosen sensor: fan speeds and anything else LHM reports. */
  const chosenSensor = (id, label, icon) => ({
    id,
    requires: 'lhm',
    label,
    icon,
    build: ({ sensors, settings }) => {
      const s = sensors && sensors.custom && sensors.custom[id];
      if (!s) return null;
      const isTemp = s.type === 'Temperature';
      const shown = isTemp ? temp(s.value, settings.units) : { value: s.value, unit: s.unit };
      const digits = ['Temperature', 'Fan', 'Load', 'Clock'].includes(s.type) ? 0 : 1;
      return {
        label: s.name,
        value: n(shown.value, digits) ?? '--',
        unit: shown.value == null ? '' : shown.unit,
        level: s.type === 'Load' || isTemp ? s.value : undefined,
      };
    },
  });

  const WIDGETS = [
    chosenSensor('fan1', 'Fan speed 1', 'power'),
    chosenSensor('fan2', 'Fan speed 2', 'power'),
    chosenSensor('custom1', 'Custom sensor 1', 'thermometer'),
    chosenSensor('custom2', 'Custom sensor 2', 'thermometer'),
    {
      id: 'clock',
      label: 'Clock',
      icon: 'clock',
      build: ({ now, settings }) => {
        const t = hhmm(now, settings);
        return { label: '', value: t.time, unit: t.suffix, sub: null, wide: true };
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

    /* ---- derived from data already being read, so free to add ---- */
    {
      id: 'clockSeconds',
      label: 'Clock with seconds',
      icon: 'clock',
      build: ({ now, settings }) => {
        const t = hhmm(now, settings);
        const ss = String(now.getSeconds()).padStart(2, '0');
        return { label: '', value: `${t.time}:${ss}`, unit: t.suffix, wide: true };
      },
    },
    {
      id: 'uptime',
      label: 'Uptime',
      icon: 'power',
      build: ({ sensors }) => {
        if (!sensors || sensors.uptimeSec == null) return null;
        const total = Math.floor(sensors.uptimeSec);
        const days = Math.floor(total / 86400);
        const hours = Math.floor((total % 86400) / 3600);
        const mins = Math.floor((total % 3600) / 60);
        // Days matter once there are any; below that minutes are the story.
        return days > 0
          ? { label: 'UP', value: `${days}d ${hours}h`, unit: '' }
          : { label: 'UP', value: `${hours}h ${mins}m`, unit: '' };
      },
    },
    {
      id: 'cpuClock',
      requires: 'lhm',
      label: 'CPU clock',
      icon: 'cpu',
      build: ({ sensors }) => {
        if (!sensors || sensors.cpu.clockMHz == null) return null;
        return {
          label: 'CPU',
          value: (sensors.cpu.clockMHz / 1000).toFixed(2),
          unit: 'GHz',
        };
      },
    },
    {
      id: 'gpuMemory',
      requires: 'gpu',
      label: 'GPU memory',
      icon: 'gpu',
      build: ({ sensors }) => {
        if (!sensors.gpu || sensors.gpu.memTotalMB == null) return null;
        const pct = (sensors.gpu.memUsedMB / sensors.gpu.memTotalMB) * 100;
        return {
          label: 'VRAM',
          value: n(pct),
          unit: '%',
          sub: `${n(sensors.gpu.memUsedMB / 1024, 1)} / ${n(sensors.gpu.memTotalMB / 1024, 1)} GB`,
          level: pct,
          warn: 85,
          hot: 95,
        };
      },
    },
    {
      id: 'ramFree',
      label: 'Memory free',
      icon: 'memory',
      build: ({ sensors }) => {
        if (!sensors || sensors.memory.freeGB == null) return null;
        return { label: 'FREE', value: n(sensors.memory.freeGB, 1), unit: 'GB' };
      },
    },
    {
      id: 'diskFree',
      label: 'Disk free',
      icon: 'disk',
      build: ({ sensors }) => {
        if (!sensors.disk || sensors.disk.freeGB == null) return null;
        return { label: 'FREE', value: n(sensors.disk.freeGB), unit: 'GB' };
      },
    },
    {
      id: 'netDown',
      requires: 'lhm',
      label: 'Network down',
      icon: 'power',
      build: ({ sensors }) => {
        const net = sensors && sensors.network;
        if (!net || net.downKBs == null) return null;
        return net.downKBs >= 1024
          ? { label: 'DOWN', value: n(net.downKBs / 1024, 1), unit: 'MB/s' }
          : { label: 'DOWN', value: n(net.downKBs), unit: 'KB/s' };
      },
    },
    {
      id: 'netUp',
      requires: 'lhm',
      label: 'Network up',
      icon: 'power',
      build: ({ sensors }) => {
        const net = sensors && sensors.network;
        if (!net || net.upKBs == null) return null;
        return net.upKBs >= 1024
          ? { label: 'UP', value: n(net.upKBs / 1024, 1), unit: 'MB/s' }
          : { label: 'UP', value: n(net.upKBs), unit: 'KB/s' };
      },
    },
    {
      id: 'cpuName',
      label: 'CPU name',
      icon: 'cpu',
      build: ({ sensors }) => {
        if (!sensors || !sensors.cpu.model) return null;
        // Strip the marketing noise; the panel has no room for it.
        const short = sensors.cpu.model
          .replace(/\((R|TM|r|tm)\)/g, '')
          .replace(/\s+\d+-Core Processor/i, '')
          .replace(/\s+CPU\b/i, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
        return { label: '', value: short, unit: '', wide: true };
      },
    },
    {
      id: 'gpuName',
      requires: 'gpu',
      label: 'GPU name',
      icon: 'gpu',
      build: ({ sensors }) => {
        if (!sensors.gpu || !sensors.gpu.name) return null;
        const short = sensors.gpu.name.replace(/^NVIDIA\s+/i, '').trim();
        return { label: '', value: short, unit: '', wide: true };
      },
    },
  ];

  const byId = new Map(WIDGETS.map((w) => [w.id, w]));

  /**
   * Grouping for the settings UI, derived here rather than tagged on every
   * entry - the id already says which family a widget belongs to, and a second
   * field per widget would be one more thing to forget when adding one.
   *
   * Order is the order the groups appear in the picker.
   */
  const GROUPS = [
    ['Time', ['clock', 'clockSeconds', 'date', 'uptime']],
    ['CPU', ['cpuTemp', 'cpuLoad', 'cpuClock', 'cpuName']],
    ['GPU', ['gpuTemp', 'gpuLoad', 'gpuPower', 'gpuMemory', 'gpuName']],
    ['Memory & storage', ['ram', 'ramFree', 'disk', 'diskFree']],
    ['Network', ['netDown', 'netUp']],
    ['Fans & other sensors', ['fan1', 'fan2', 'custom1', 'custom2']],
    ['Weather', ['weather', 'weatherFeels', 'humidity', 'wind', 'location']],
  ];

  const groupOf = (id) => {
    const hit = GROUPS.find(([, ids]) => ids.includes(id));
    return hit ? hit[0] : 'Other';
  };

  window.WidgetDefs = {
    all: WIDGETS,
    get: (id) => byId.get(id),
    /** Catalogue for the settings UI. */
    list: () =>
      WIDGETS.map((w) => ({
        id: w.id,
        label: w.label,
        icon: w.icon,
        requires: w.requires || null,
        group: groupOf(w.id),
      })),
    /** Group names in display order, so the picker needs no ordering logic. */
    groups: () => GROUPS.map(([name]) => name).concat('Other'),
  };
})();
