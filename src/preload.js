'use strict';
/**
 * Preload bridge for THEMES.
 *
 * Themes are ordinary web pages with no Node access. They receive sensor
 * readings and settings through this narrow surface and nothing else.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aio', {
  /** Subscribe to sensor readings. Returns an unsubscribe function. */
  onSensors(callback) {
    const handler = (_event, reading) => callback(reading);
    ipcRenderer.on('sensors', handler);
    return () => ipcRenderer.removeListener('sensors', handler);
  },

  /** Current settings (units, which sensors to show, media selection). */
  getSettings: () => ipcRenderer.invoke('settings:get'),

  /** Subscribe to settings changes. Returns an unsubscribe function. */
  onSettings(callback) {
    const handler = (_event, settings) => callback(settings);
    ipcRenderer.on('settings', handler);
    return () => ipcRenderer.removeListener('settings', handler);
  },

  /** Panel dimensions, in the orientation the theme draws in. */
  panelSize: () => ipcRenderer.invoke('panel-size'),
});
