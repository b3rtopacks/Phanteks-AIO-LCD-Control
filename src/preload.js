'use strict';
/**
 * Preload bridge.
 *
 * Themes are ordinary web pages with no Node access. They receive sensor
 * readings through this narrow surface and nothing else.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aio', {
  /** Subscribe to sensor readings. Returns an unsubscribe function. */
  onSensors(callback) {
    const handler = (_event, reading) => callback(reading);
    ipcRenderer.on('sensors', handler);
    return () => ipcRenderer.removeListener('sensors', handler);
  },

  /** Panel dimensions, in the orientation the theme draws in. */
  panelSize: () => ipcRenderer.invoke('panel-size'),
});
