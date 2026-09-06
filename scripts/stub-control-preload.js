'use strict';
/** Stub bridge so the control UI can be screenshotted without the panel. */

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('control', {
  getSettings: async () => ({
    mode: 'theme',
    theme: 'default',
    media: { path: '', kind: '', fit: 'cover', loop: true, muted: true },
    units: 'C',
    appearance: { accent: '#35e0d0', clock24: false },
    overlay: { enabled: true, position: 'bottom', align: 'center', style: 'arc', size: 'medium', widgets: ['clock','cpuTemp','gpuTemp','ram'] },
    maxFps: 8,
    weather: { enabled: true, place: 'Bloomington, Indiana, United States', latitude: 39.16533, longitude: -86.52639 },
    presets: [
      { id: 'p1', name: 'Desk', config: {} },
      { id: 'p2', name: 'Gaming', config: {} },
    ],
    sensors: { cpu: true, gpu: true, memory: true, disk: true },
    brightness: 100,
    quality: 80,
    startMinimised: false,
    autoStart: false,
    lhm: { autoStart: true, path: '' },
  }),
  updateSettings: async (patch) => patch,
  savePreset: async () => ({}),
  applyPreset: async () => ({}),
  deletePreset: async () => ({}),
  searchPlace: async () => [],
  listThemes: async () => ['default', 'clock', 'dashboard', 'minimal', 'alarm', 'split'],
  startLhm: async () => ({ ok: true }),
  locateLhm: async () => ({ ok: false, reason: 'cancelled' }),
  pickMedia: async () => null,
  refreshPanel: async () => ({ ok: true }),
  clearVideoCache: async () => ({ ok: true, removed: 2, bytes: 0 }),
  rgbRead: async () => ({
    available: true, product: 'MYSTIC LIGHT', pawnIo: true,
    zones: Array.from({ length: 15 }, (_, i) => ({ index: i, mode: 1, speed: 20, colour: '#ff0000' })),
  }),
  rgbApply: async () => ({ ok: false, rejected: true, error: 'ignored' }),
  onStatus(callback) {
    setTimeout(
      () =>
        callback({
          connected: true,
          device: 'LCD6-HD',
          fps: '5.0',
          frameKB: '31',
          frameMs: 40,
          width: 1480,
          height: 720,
          error: null,
          lhmAvailable: false,
          lhmState: 'idle',
          lhmFound: true,
          effectiveFps: '5.0',
          requestedFps: 8,
          hasGpu: true,
        }),
      60
    );
    return () => {};
  },
  onPreview() {
    return () => {};
  },
  minimiseToTray() {},
  quit() {},
});
