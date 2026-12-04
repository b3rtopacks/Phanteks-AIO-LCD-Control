'use strict';
/**
 * Preload for Dashboard Studio: dashboard management and the sensor readings
 * the app already takes. No settings writes and no panel access; files are
 * chosen only through system dialogs.
 */

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('studioBridge', {
  getFeed: call('studio:feed'),
  onFeed(callback) {
    ipcRenderer.on('studio:feed', (_event, feed) => callback(feed));
  },
  onLive(callback) {
    ipcRenderer.on('studio:live', (_event, on) => callback(on));
  },
  open: call('dash:open'),
  create: call('dash:create'),
  draft: call('dash:draft'),
  save: call('dash:save'),
  duplicate: call('dash:duplicate'),
  delete: call('dash:delete'),
  revert: call('dash:revert'),
  apply: call('dash:apply'),
  setLive: call('dash:live'),
  addAsset: call('dash:addAsset'),
  exportDashboard: call('dash:export'),
  importDashboard: call('dash:import'),
});
