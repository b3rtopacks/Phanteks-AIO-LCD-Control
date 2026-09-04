'use strict';
/** Stub bridge feeding a theme plausible readings, for screenshots. */

const { contextBridge } = require('electron');

const SETTINGS = {
  mode: 'theme',
  theme: 'default',
  media: { path: '', kind: '', fit: 'cover', loop: true, muted: true },
  units: 'C',
  sensors: { cpu: true, gpu: true, memory: true },
  brightness: 100,
  quality: 80,
};

const READING = {
  time: new Date().toISOString(),
  cpu: {
    model: 'AMD Ryzen 7 9800X3D 8-Core Processor',
    cores: 16,
    usagePct: 37.4,
    tempC: null,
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
