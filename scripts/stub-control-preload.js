'use strict';
/** Stub bridge so the control UI can be screenshotted without the panel. */

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('control', {
  getSettings: async () => ({
    mode: 'theme',
    theme: 'default',
    media: { path: '', kind: '', fit: 'cover', loop: true, muted: true },
    units: 'C',
    overlay: { enabled: true, position: 'bottom', size: 'medium', widgets: ['clock','cpuTemp','gpuTemp','ram'] },
    maxFps: 8,
    sensors: { cpu: true, gpu: true, memory: true, disk: true },
    brightness: 100,
    quality: 80,
    startMinimised: false,
    autoStart: false,
  }),
  updateSettings: async (patch) => patch,
  listThemes: async () => ['default'],
  pickMedia: async () => null,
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
