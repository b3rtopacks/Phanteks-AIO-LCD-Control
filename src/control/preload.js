'use strict';
/**
 * Preload bridge for the CONTROL WINDOW (the app's own UI).
 *
 * Wider than the theme bridge because this window drives the app, but still an
 * explicit allowlist rather than raw Node access.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('control', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),

  /** Available theme folder names. */
  listThemes: () => ipcRenderer.invoke('themes:list'),

  /** Hardware sensors with current values, for the source pickers. */
  listSensors: () => ipcRenderer.invoke('sensors:list'),

  /** The dashboard design window. */
  openStudio: () => ipcRenderer.invoke('studio:open'),

  /** Saved looks. */
  savePreset: (name) => ipcRenderer.invoke('presets:save', name),
  applyPreset: (id) => ipcRenderer.invoke('presets:apply', id),
  deletePreset: (id) => ipcRenderer.invoke('presets:delete', id),

  /** Resolve a typed place name to coordinates (Open-Meteo geocoding). */
  searchPlace: (query) => ipcRenderer.invoke('weather:search', query),

  /** Native file picker for images, GIFs and video. Returns a path or null. */
  pickMedia: () => ipcRenderer.invoke('media:pick'),

  /**
   * LibreHardwareMonitor, the optional CPU-temperature source.
   * Starting it raises a UAC prompt, because reading MSRs needs ring 0.
   */
  startLhm: () => ipcRenderer.invoke('lhm:start'),
  locateLhm: () => ipcRenderer.invoke('lhm:locate'),

  /** Re-send the current content, reopening the panel first if it is missing. */
  refreshPanel: () => ipcRenderer.invoke('panel:refresh'),

  /** Sleep the panel for a few seconds, so rest mode can be seen working. */
  testSleep: () => ipcRenderer.invoke('sleep:test'),

  /** Drop cached transcodes, then re-apply the current content. */
  clearVideoCache: () => ipcRenderer.invoke('panel:clearCache'),

  /** Recent problems, so a failure is visible in the app not just the log. */
  listErrors: () => ipcRenderer.invoke('errors:list'),
  clearErrors: () => ipcRenderer.invoke('errors:clear'),
  openLog: () => ipcRenderer.invoke('errors:openLog'),
  onErrors(callback) {
    const handler = (_event, errors) => callback(errors);
    ipcRenderer.on('errors', handler);
    return () => ipcRenderer.removeListener('errors', handler);
  },

  /** Wallpaper Engine wallpapers found in Steam's workshop folder. */
  listWallpapers: () => ipcRenderer.invoke('we:list'),
  applyWallpaper: (id) => ipcRenderer.invoke('we:apply', id),

  /** Motherboard RGB (MSI Mystic Light over USB HID). */
  rgbRead: () => ipcRenderer.invoke('rgb:read'),
  rgbApply: (hex, zone) => ipcRenderer.invoke('rgb:apply', hex, zone),

  /** Lighting pattern: static, off, and whatever else this board has. */
  rgbSetMode: (mode) => ipcRenderer.invoke('rgb:setMode', mode),

  /** Live status: fps, frame size, device identity, errors. */
  onStatus(callback) {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('status', handler);
    return () => ipcRenderer.removeListener('status', handler);
  },

  /** Live preview frames, as data URLs, throttled by the main process. */
  onPreview(callback) {
    const handler = (_event, dataUrl) => callback(dataUrl);
    ipcRenderer.on('preview', handler);
    return () => ipcRenderer.removeListener('preview', handler);
  },

  minimiseToTray: () => ipcRenderer.invoke('window:hide'),
  quit: () => ipcRenderer.invoke('app:quit'),
});
