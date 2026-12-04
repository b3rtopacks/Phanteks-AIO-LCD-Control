'use strict';
/**
 * Preload for Dashboard Studio: it may listen to the sensor readings the app
 * already takes, and nothing else. No settings writes, no panel access.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studioBridge', {
  getFeed: () => ipcRenderer.invoke('studio:feed'),
  onFeed(callback) {
    const handler = (_event, feed) => callback(feed);
    ipcRenderer.on('studio:feed', handler);
    return () => ipcRenderer.removeListener('studio:feed', handler);
  },
});
