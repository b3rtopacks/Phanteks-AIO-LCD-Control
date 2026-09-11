'use strict';
/** Stub bridge feeding a theme plausible readings, for screenshots. */

const { contextBridge } = require('electron');

const SETTINGS = {
  mode: 'theme',
  theme: 'default',
  // Forward slashes: single backslashes here would be read as JS escapes.
  media: {
    // Overridable, and empty by default: a path from one developer's machine
    // is nothing but a broken reference on anyone else's.
    path: process.env.AIO_STUB_MEDIA || '',
    kind: '',
    fit: 'cover',
    loop: true,
    muted: true,
  },
  units: 'C',
  appearance: { accent: process.env.AIO_STUB_ACCENT || '#35e0d0', clock24: process.env.AIO_STUB_CLOCK24 === '1' },
  sensors: { cpu: true, gpu: true, memory: true, disk: true },
  overlay: {
    enabled: true,
    layout: process.env.AIO_STUB_LAYOUT || 'bar',
    position: process.env.AIO_STUB_POSITION || 'bottom',
    align: process.env.AIO_STUB_ALIGN || 'left',
    style: process.env.AIO_STUB_STYLE || 'tiles',
    size: 'medium',
    widgets: ['clock', 'cpuTemp', 'gpuTemp', 'gpuPower', 'ram', 'disk'],
  },
  brightness: 100,
  quality: 80,
};

const READING = {
  time: new Date().toISOString(),
  cpu: {
    model: 'AMD Ryzen 7 9800X3D 8-Core Processor',
    cores: 16,
    usagePct: 37.4,
    tempC: 61.5,
  },
  gpu: {
    name: 'NVIDIA GeForce RTX 5070 Ti',
    tempC: 72,
    usagePct: 84,
    memUsedMB: 6120,
    memTotalMB: 16303,
    powerW: 214.6,
  },
  memory: { totalGB: 30.88, usedGB: 15.6, usagePct: 50.5 },
  disk: { mount: 'C:', totalGB: 894, usedGB: 860, usagePct: 96.2 },
  lhmAvailable: true,
};

contextBridge.exposeInMainWorld('aio', {
  onSensors(callback) {
    setTimeout(() => callback(READING), 60);
    return () => {};
  },
  getSettings: async () => SETTINGS,
  onSettings() {
    return () => {};
  },
  panelSize: async () => ({ width: 1480, height: 720 }),
});
