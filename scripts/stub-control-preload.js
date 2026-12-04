'use strict';
/** Stub bridge so the control UI can be screenshotted without the panel. */

const { contextBridge } = require('electron');

/*
 * Held, not rebuilt per call.
 *
 * updateSettings used to return the patch alone, so the renderer's
 * `settings = await updateSettings(...)` threw away everything the patch did
 * not mention. Screenshots were fine - nothing had interacted yet - but any
 * test that ticked a box or dragged a chip was operating on a settings object
 * with one key in it. The real IPC returns the whole merged object; so does
 * this now.
 */
const state = {
    // Overridable so screenshots can cover both: the Content tab looks very
    // different in media mode, where the widget picker appears.
    mode: process.env.AIO_MODE || 'theme',
    theme: 'default',
    media: { path: '', kind: '', fit: 'cover', loop: true, muted: true },
    units: 'C',
    sleep: { enabled: true, followSystem: true, afterMinutes: 10 },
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
};

/** Shallow per-section merge, which is as deep as the real settings go. */
function mergePatch(patch) {
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      state[key] = { ...state[key], ...value };
    } else {
      state[key] = value;
    }
  }
  return JSON.parse(JSON.stringify(state));
}

contextBridge.exposeInMainWorld('control', {
  getSettings: async () => JSON.parse(JSON.stringify(state)),
  updateSettings: async (patch) => mergePatch(patch),
  savePreset: async () => ({}),
  applyPreset: async () => ({}),
  deletePreset: async () => ({}),
  searchPlace: async () => [],
  openStudio: async () => {},
  listThemes: async () => ['default', 'clock', 'dashboard', 'minimal', 'alarm', 'split'],
  startLhm: async () => ({ ok: true }),
  locateLhm: async () => ({ ok: false, reason: 'cancelled' }),
  pickMedia: async () => null,
  refreshPanel: async () => ({ ok: true }),
  testSleep: async () => ({ ok: true, seconds: 8 }),
  clearVideoCache: async () => ({ ok: true, removed: 2, bytes: 0 }),
  listErrors: async () => [{"at":1788682417855,"source":"panel","text":"Panel unavailable: Another program is using the panel - close Phanteks NexLinq.","count":1},{"at":1788682537855,"source":"video","text":"Native video failed: ffmpeg exited with 3199971767: Error opening input file","count":1},{"at":1788682597855,"source":"panel","text":"Frame send failed: Page 0/28: no acknowledgement within 3000ms.","count":34}],
  clearErrors: async () => true,
  openLog: async () => ({ ok: true }),
  onErrors() { return () => {}; },
  listWallpapers: async () => ({ ok: true, installed: true, items: [{"id":"914607822","title":"21:9 Space Loop 3440x1440 (Blue Version)","kind":"video","supported":true,"why":"","file":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\914607822\\wallhaven-293156_1.mp4","preview":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\914607822\\preview.jpg","sizeMB":20.8},{"id":"1677951751","title":"DCS F-14","kind":"video","supported":true,"why":"","file":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\1677951751\\0001.哔哩哔哩-[Heatblur] DCS： F-14 &quot；雄猫&quot； 发布宣传片-DCS_-_F-14_Tomcat_-_This_is_War[超清版]_20190310012654.mp4","preview":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\1677951751\\preview.jpg","sizeMB":56.4},{"id":"2562997194","title":"Fire Panther","kind":"video","supported":true,"why":"","file":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\2562997194\\mylivewallpapers.com-Fire-Panther.mp4","preview":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\2562997194\\preview.jpg","sizeMB":20.2},{"id":"973281270","title":"Just the two of us ft. Donald Trump","kind":"video","supported":true,"why":"","file":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\973281270\\donald_trump_ft_are_nige_-_just_the_-3RgGfV3TaUc_fmt22.mp4","preview":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\973281270\\preview.jpg","sizeMB":5.9},{"id":"884307090","title":"Perfect Wallpaper-完美壁纸【落樱效果+多风格可视化音频+可自定义壁纸】-steam独此一家哦","kind":"web","supported":true,"why":"","file":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\884307090\\index.html","preview":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\884307090\\preview.png","sizeMB":0},{"id":"1345628021","title":"Rick and Morty [Run the Jewels]","kind":"video","supported":true,"why":"","file":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\1345628021\\Rick and Morty x Run The Jewels  Oh Mama   Adult Swim.mp4","preview":"C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960\\1345628021\\preview.jpg","sizeMB":42.4}] }),
  applyWallpaper: async () => ({ ok: true }),
  rgbRead: async () => ({
    mode: 5,
    speed: 181,
    modes: [0,1,2,3,4,5,6,7,8,9,10].map(v => ({ value: v, name: v===0?'Off':v===5?'Static':'Mode '+v, known: v===0||v===5 })),
    available: true, product: 'MYSTIC LIGHT', pawnIo: true,
    zones: Array.from({ length: 15 }, (_, i) => ({ index: i, mode: 1, speed: 20, color: '#ff0000' })),
  }),
  // Mirrors the real shape after a failed read-back, so the help that gets
  // built from it can be seen without a motherboard that refuses writes.
  rgbSetMode: async (m) => ({ ok: true, mode: m }),
  rgbApply: async () => ({
    ok: false,
    rejected: true,
    pawnIo: true,
    competing: ['Corsair iCUE', 'MSI Mystic Light service'],
    error: 'The color did not stick: reading the controller back gave the old value.',
  }),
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
