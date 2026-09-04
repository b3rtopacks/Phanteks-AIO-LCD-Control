'use strict';
/**
 * Electron main process.
 *
 * Two windows:
 *   - an OFFSCREEN window rendering whatever the panel shows. Every painted
 *     frame is encoded and streamed to the LCD.
 *   - a visible CONTROL window: the app's own interface.
 *
 * Content is either an HTML theme or a media file (image, GIF or video).
 * Animation needs no special handling - Chromium repaints as a GIF or video
 * advances, and each paint is a frame.
 *
 * Frame pacing is driven by the panel, not a timer. A transfer takes tens of
 * milliseconds, so paints arriving mid-send are dropped rather than queued: the
 * panel always shows the newest frame instead of trailing a backlog.
 */

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage } = require('electron');
const { LcdDisplay, WIDTH, HEIGHT } = require('./display');
const { Sensors } = require('./sensors');
const { Settings } = require('./settings');
const { transcodeForPanel, isPlayable } = require('./video');
const { Weather, geocode, placeLabel } = require('./weather');

const THEMES_DIR = path.join(__dirname, '..', 'themes');
const ICON_PATH = path.join(__dirname, '..', 'assets', 'icon.png');

const SENSOR_INTERVAL_MS = 1000;
const STATUS_INTERVAL_MS = 1000;
/** Preview frames are for a human watching a window; a few a second is plenty. */
const PREVIEW_INTERVAL_MS = 500;
/** The preview pane is a few hundred pixels wide; sending full size is waste. */
const PREVIEW_WIDTH = 460;

/**
 * The offscreen surface matches the visible panel exactly (1480x720), so frames
 * need no rotation and the window stays small enough that Windows will not
 * clamp it to the desktop work area.
 */

/**
 * Paint rate for the offscreen window.
 *
 * This MUST track how fast we actually send, not some comfortable maximum.
 * Every paint hands us a full 1480x720x4 bitmap - 4.3MB - so painting at 30fps
 * while sending 2-8 allocated well over 100MB/s of frames that were dropped
 * immediately. That churn was the memory leak: RSS climbed ~9MB/min and the app
 * eventually died after being left running.
 *
 * One spare frame above the send rate keeps a fresh frame ready without
 * building a backlog.
 */
function paintRateFor(maxFps) {
  return Math.max(1, Math.min(30, Math.round(maxFps) + 1));
}

let display = null;
let offscreen = null;
let control = null;
let tray = null;
let sensors = null;
let weather = null;
let settings = null;
let sensorTimer = null;
let statusTimer = null;
let watchdogTimer = null;
let quitting = false;

/**
 * Offscreen rendering composites in software. With GPU acceleration on, video
 * frames are decoded into a texture the offscreen path never sees, so <video>
 * arrives black or stuck on the first frame. Disabling it costs some CPU and
 * makes video and GIF playback actually work.
 */
app.disableHardwareAcceleration();

/**
 * While the panel is playing a clip from its own decoder, frame streaming must
 * stop: anything we push would overwrite the video.
 */
let nativeVideoActive = false;
let videoJob = 0;

/**
 * Why native playback failed, kept until the content changes. Per-frame errors
 * clear on the next good frame, so a fallback to streaming would otherwise be
 * completely silent - which is exactly how a broken ffmpeg path went unnoticed.
 */
let videoError = null;

/** Kept so a freshly loaded theme gets data immediately, not a second later. */
let lastReading = null;

let sending = false;
let framesThisWindow = 0;
let droppedThisWindow = 0;
let lastFrameMs = 0;
let lastFrameBytes = 0;
let lastPreviewAt = 0;
let deviceError = null;
let currentFps = 0;

/** Identical consecutive errors collapse - a failing frame fails at frame rate. */
let lastError = null;
let repeatedErrors = 0;

function logFrameError(message) {
  deviceError = message;
  if (message === lastError) {
    repeatedErrors++;
    if (repeatedErrors % 50 !== 0) return;
    console.error(`Frame send failed (x${repeatedErrors}): ${message}`);
    return;
  }
  lastError = message;
  repeatedErrors = 1;
  console.error(`Frame send failed: ${message}`);
}

// A closed stdout pipe raises EPIPE; unhandled in the main process that becomes
// a modal error dialog. Losing log output must never take the app down.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

/**
 * Append a line to a log file beside the settings.
 *
 * A packaged app launched from a shortcut has no console, so console.error goes
 * nowhere - which is how a broken ffmpeg path silently fell back to streaming
 * with no way to see why. Failures worth diagnosing go here too.
 */
function logToFile(message) {
  try {
    const file = path.join(app.getPath('userData'), 'aio-lcd.log');
    fs.appendFileSync(file, `${new Date().toISOString()}  ${message}\n`);
  } catch {
    // Logging must never be the thing that breaks the app.
  }
}

// Nothing should be able to die quietly. A packaged app has no console, so
// without this a crash leaves only a frozen panel and no explanation.
process.on('uncaughtException', (err) => {
  logToFile(`uncaughtException: ${err && err.stack ? err.stack : err}`);
});
process.on('unhandledRejection', (reason) => {
  logToFile(`unhandledRejection: ${reason && reason.stack ? reason.stack : reason}`);
});

/* ------------------------------------------------------------- watchdog */

/** When a frame last reached the panel. Drives recovery. */
let lastFrameOkAt = Date.now();

/** Escalation level of the last recovery attempt, reset by a good frame. */
let recoveryStep = 0;

const WATCHDOG_INTERVAL_MS = 10000;
/** Longer than any legitimate gap: sensors tick every second. */
const STALL_AFTER_MS = 25000;

/**
 * Bring the panel back when frames stop.
 *
 * Escalates, because the cheap fix usually works and the expensive one is
 * disruptive: reload the page, then rebuild the render process, then reopen the
 * USB device. Anything that leaves the panel frozen with the app still running
 * is a bug in its own right - a stuck display should heal itself.
 */
async function recover(reason) {
  recoveryStep = Math.min(recoveryStep + 1, 3);
  logToFile(`recovery step ${recoveryStep}: ${reason}`);

  try {
    if (recoveryStep === 1) {
      loadContent(); // reload the page; cheapest and fixes a wedged renderer
      return;
    }

    if (recoveryStep === 2) {
      if (offscreen && !offscreen.isDestroyed()) offscreen.destroy();
      offscreen = null;
      createOffscreen();
      return;
    }

    // Last resort: the device itself. Reopening also clears a stuck transfer.
    if (display) {
      try {
        display.close();
      } catch { /* already gone */ }
    }
    display = new LcdDisplay();
    display.open();
    await display.configure({
      brightness: settings.values.brightness,
      flipped: settings.values.flipped,
    });
    deviceError = null;
    loadContent();
    logToFile('recovery: device reopened');
  } catch (err) {
    deviceError = err.message;
    logToFile(`recovery step ${recoveryStep} failed: ${err.message}`);
  }
}

function watchdog() {
  // Native playback is meant to be silent - the panel is doing the work.
  if (nativeVideoActive || !display) return;

  const idle = Date.now() - lastFrameOkAt;
  if (idle > STALL_AFTER_MS) {
    lastFrameOkAt = Date.now(); // don't retry every tick
    recover(`no frame for ${Math.round(idle / 1000)}s`);
  }
}

/**
 * Pinned to the panel's exact surface so a theme cannot introduce scrollbars or
 * a stray margin that would show as a border on the panel.
 */
const PANEL_CSS = `
  html, body {
    width: ${WIDTH}px !important;
    height: ${HEIGHT}px !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: hidden !important;
  }
  html { background: #000 !important; }
`;

/* ------------------------------------------------------------------ frames */

/** Warn once rather than every frame when the surface size needs correcting. */
let warnedAboutSize = false;

/**
 * Force a captured frame to exactly WIDTH x HEIGHT.
 *
 * Oversized surfaces are cropped from the top-left, which is lossless and keeps
 * pixels aligned - the page content is already pinned to the panel's size, so
 * the surplus is window padding at the far edges. An undersized surface (the OS
 * clamped the window) is scaled up instead, which is imperfect but far better
 * than a letterboxed frame with black bars.
 */
function normalise(image) {
  const size = image.getSize();
  if (size.width === WIDTH && size.height === HEIGHT) return image;

  if (!warnedAboutSize) {
    warnedAboutSize = true;
    console.log(
      `Offscreen surface is ${size.width}x${size.height}; normalising to ${WIDTH}x${HEIGHT}.`
    );
  }

  if (size.width >= WIDTH && size.height >= HEIGHT) {
    return image.crop({ x: 0, y: 0, width: WIDTH, height: HEIGHT });
  }
  return image.resize({ width: WIDTH, height: HEIGHT, quality: 'good' });
}

/**
 * When the last frame STARTED, for pacing.
 *
 * Measured from the start, not the end: pacing from the end would add the
 * transfer time on top of the gap, so a 125ms gap plus a 63ms transfer yields
 * 5fps rather than the 8 requested.
 */
let lastSendStartedAt = 0;

async function onPaint(_event, _dirty, image) {
  if (nativeVideoActive || sending || !display) {
    droppedThisWindow++;
    return;
  }

  // Pace the stream. Committing a frame makes the panel re-composite, and
  // starting the next transfer before it has finished is what makes the picture
  // flicker. Paints that arrive too soon are dropped, not queued, so the panel
  // always gets the newest frame rather than trailing a backlog.
  const period = 1000 / Math.max(1, settings.values.maxFps);
  if (Date.now() - lastSendStartedAt < period) {
    droppedThisWindow++;
    return;
  }

  sending = true;
  const started = Date.now();
  lastSendStartedAt = started;
  try {
    // The frame must be exactly the panel's resolution or it arrives
    // letterboxed. Window sizing is not reliable enough to trust: even with
    // useContentSize the surface comes back a couple of pixels over, and a
    // window taller than the desktop gets clamped outright. So normalise here.
    const source = normalise(image);
    const jpeg = source.toJPEG(settings.values.quality);
    await display.showEncoded(jpeg);

    framesThisWindow++;
    lastFrameMs = Date.now() - started;
    lastFrameBytes = jpeg.length;
    deviceError = null;
    lastError = null;
    lastFrameOkAt = Date.now();
    recoveryStep = 0;

    sendPreview(source);
    dumpFrame(jpeg);
  } catch (err) {
    logFrameError(err.message);
  } finally {
    sending = false;
  }
}

/**
 * With AIO_LCD_DUMP=1, save the first few frames to userData/frames.
 *
 * The only way to be certain what reached the panel is to look at the bytes we
 * sent. Logs say a frame went out; they cannot say what was drawn on it.
 */
let framesDumped = 0;

function dumpFrame(jpeg) {
  if (!process.env.AIO_LCD_DUMP || framesDumped >= 3) return;
  try {
    const dir = path.join(app.getPath('userData'), 'frames');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `frame-${framesDumped}.jpg`), jpeg);
    framesDumped++;
  } catch {
    // Diagnostics must never break rendering.
  }
}

/**
 * Throttled, downscaled copy of the live frame for the control window.
 *
 * Sent at a fraction of panel resolution: the preview pane is only a few
 * hundred pixels wide, so a full-size frame meant a ~185KB base64 string
 * several times a second for no visible benefit. That was a large share of the
 * memory churn while the window was open. Skipped entirely when it is hidden,
 * which is the normal case once the app is in the tray.
 */
function sendPreview(source) {
  if (process.env.AIO_LCD_NO_PREVIEW) return; // for isolating leak sources
  const now = Date.now();
  if (now - lastPreviewAt < PREVIEW_INTERVAL_MS) return;
  if (!control || control.isDestroyed() || !control.isVisible()) return;
  lastPreviewAt = now;

  try {
    const small = source.resize({ width: PREVIEW_WIDTH, quality: 'good' }).toJPEG(55);
    control.webContents.send('preview', `data:image/jpeg;base64,${small.toString('base64')}`);
  } catch {
    // A preview is a convenience; it must never disturb the panel.
  }
}

/* ------------------------------------------------------------------ content */

/** Absolute path of the page the offscreen window should show. */
function contentPage() {
  const { mode, theme } = settings.values;
  const name = mode === 'media' ? 'media' : theme || 'default';
  const candidate = path.join(THEMES_DIR, name, 'index.html');
  if (fs.existsSync(candidate)) return candidate;
  return path.join(THEMES_DIR, 'default', 'index.html');
}

/** Progress of a transcode/upload, surfaced in the control window. */
let videoStatus = null;

function setVideoStatus(text) {
  videoStatus = text;
  broadcastStatus();
}

/**
 * Apply the current content selection.
 *
 * Video and GIFs take the panel's NATIVE path: transcode to H.264 once, upload,
 * and let the panel play it locally at full rate. That is dramatically better
 * than streaming frames - no per-frame USB cost, no commit, no flicker - so it
 * is worth the one-off conversion.
 *
 * Everything else (themes, still images) streams frames as before.
 */
async function applyContent() {
  const { mode, media } = settings.values;
  const job = ++videoJob; // supersedes any transcode still running

  videoError = null;
  // Readouts must be drawn onto frames we render, so they are incompatible
  // with handing playback to the panel's decoder. Overlay therefore forces the
  // streaming path for animated media; stills never used the native path.
  const wantsNative =
    mode === 'media' &&
    media.path &&
    isPlayable(media.path) &&
    !(settings.values.overlay && settings.values.overlay.enabled);
  logToFile(
    `applyContent: mode=${mode} path=${media.path || '(none)'} ` +
      `playable=${media.path ? isPlayable(media.path) : false} ` +
      `overlay=${!!(settings.values.overlay && settings.values.overlay.enabled)} native=${!!wantsNative}`
  );

  if (!wantsNative) {
    nativeVideoActive = false;
    setVideoStatus(null);
    if (!offscreen || offscreen.isDestroyed()) return;
    // The layout commits an image, so a content change needs a fresh commit or
    // the new page would transfer and never be shown.
    if (display) display.invalidateLayout();
    offscreen.loadFile(contentPage());
    return;
  }

  // Stop streaming immediately: any frame we send would overwrite the clip.
  nativeVideoActive = true;

  try {
    setVideoStatus('Converting video…');
    const mp4Path = await transcodeForPanel(
      media.path,
      {
        width: WIDTH,
        height: HEIGHT,
        fit: media.fit,
        cacheBase: app.getPath('userData'),
      },
      (progress) => {
        if (job !== videoJob) return;
        setVideoStatus(`Converting video… ${Math.round(progress * 100)}%`);
      }
    );
    if (job !== videoJob) return; // superseded while converting

    const mp4 = fs.readFileSync(mp4Path);
    setVideoStatus('Uploading to panel…');

    if (!display) throw new Error('Panel is not connected.');
    await display.playVideo(mp4, (sent, total) => {
      if (job !== videoJob) return;
      setVideoStatus(`Uploading to panel… ${Math.round((sent / total) * 100)}%`);
    });
    if (job !== videoJob) return;

    setVideoStatus('Playing on panel');
    console.log(`Native playback started (${(mp4.length / 1048576).toFixed(1)} MB).`);
  } catch (err) {
    console.error('Native video failed:', err.message);
    logToFile('Native video failed: ' + err.message);
    videoError = err.message;
    setVideoStatus(null);
    // Fall back to streaming the file as frames rather than leaving it blank.
    nativeVideoActive = false;
    if (offscreen && !offscreen.isDestroyed()) {
      if (display) display.invalidateLayout();
      offscreen.loadFile(contentPage());
    }
  }
}

/** Kept for callers that just want the current content re-applied. */
function loadContent() {
  applyContent().catch((err) => {
    console.error('applyContent failed:', err.message);
    logToFile('applyContent failed: ' + err.message);
    videoError = err.message;
  });
}

function listThemes() {
  try {
    return fs
      .readdirSync(THEMES_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== 'media')
      .filter((e) => fs.existsSync(path.join(THEMES_DIR, e.name, 'index.html')))
      .map((e) => e.name);
  } catch {
    return ['default'];
  }
}

/** Push current settings to the theme so it can restyle without a reload. */
function pushSettings() {
  if (offscreen && !offscreen.isDestroyed()) {
    offscreen.webContents.send('settings', settings.values);
  }
}

/* ------------------------------------------------------------------ windows */

function createOffscreen() {
  offscreen = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    // Size the CONTENT, not the window - otherwise the bitmap comes back
    // a couple of pixels larger than the panel.
    useContentSize: true,
    show: false,
    frame: false,
    webPreferences: {
      offscreen: true,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  offscreen.webContents.setFrameRate(paintRateFor(settings.values.maxFps));
  offscreen.webContents.on('paint', onPaint);

  // The offscreen page has no visible devtools, so surface its console here -
  // a theme that throws would otherwise fail silently and just stop updating.
  offscreen.webContents.on('console-message', (_e, level, message, line, source) => {
    const where = source ? `${source.split(/[\\/]/).pop()}:${line}` : 'theme';
    console.log(`[theme ${where}] ${message}`);
  });
  offscreen.webContents.on('render-process-gone', (_e, details) => {
    console.error('Theme renderer gone:', details.reason);
    if (quitting) return;
    logToFile('render process gone: ' + details.reason);
    recover('render process gone');
  });
  offscreen.webContents.on('unresponsive', () => {
    logToFile('render process unresponsive');
    recover('render process unresponsive');
  });
  offscreen.webContents.on('did-fail-load', (_e, code, description, url) =>
    console.error(`Theme failed to load (${code} ${description}): ${url}`)
  );
  // Re-applied on every navigation so switching themes keeps the rotation.
  offscreen.webContents.on('dom-ready', () => {
    offscreen.webContents.insertCSS(PANEL_CSS);
    pushSettings();
    // Without this the first committed frame is whatever the theme looks like
    // with no data - placeholders - and it would sit there until the next tick.
    if (lastReading) offscreen.webContents.send('sensors', lastReading);
  });

  loadContent();
}

function createControlWindow() {
  control = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 900,
    minHeight: 620,
    show: !settings.values.startMinimised,
    backgroundColor: '#0b0e14',
    autoHideMenuBar: true,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'control', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  control.loadFile(path.join(__dirname, 'control', 'index.html'));

  // Closing the window leaves the panel running; quitting is explicit.
  control.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    control.hide();
  });
}

function createTray() {
  if (!fs.existsSync(ICON_PATH)) return;
  const icon = nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('AIO LCD');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open AIO LCD', click: showControl },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ])
  );
  tray.on('double-click', showControl);
}

function showControl() {
  if (!control || control.isDestroyed()) {
    createControlWindow();
    return;
  }
  control.show();
  control.focus();
}

/* ------------------------------------------------------------------ status */

let statusTicks = 0;

function broadcastStatus() {
  currentFps = framesThisWindow / (STATUS_INTERVAL_MS / 1000);

  // Periodic health line: distinguishes a leak (memory climbing) from a hang
  // (frames stopped) after the app has been left running for hours.
  if (statusTicks % 300 === 0) {
    const mb = (n) => Math.round(n / 1048576);
    const mem = process.memoryUsage();
    logToFile(
      `health: rss=${mb(mem.rss)}MB heap=${mb(mem.heapUsed)}/${mb(mem.heapTotal)}MB ` +
        `ext=${mb(mem.external)}MB fps=${currentFps.toFixed(1)} ` +
        `sinceFrame=${Math.round((Date.now() - lastFrameOkAt) / 1000)}s`
    );
  }

  // Occasional console line so throughput is visible when run from a terminal.
  if (++statusTicks % 10 === 0) {
    console.log(
      `fps=${currentFps.toFixed(1)} dropped=${droppedThisWindow} ` +
        `frame=${lastFrameMs}ms ${(lastFrameBytes / 1024).toFixed(0)}KB`
    );
  }

  framesThisWindow = 0;
  droppedThisWindow = 0;

  if (!control || control.isDestroyed()) return;
  control.webContents.send('status', {
    connected: !!display,
    device: 'LCD6-HD',
    fps: currentFps.toFixed(1),
    frameKB: (lastFrameBytes / 1024).toFixed(0),
    frameMs: lastFrameMs,
    width: WIDTH,
    height: HEIGHT,
    error: deviceError,
    videoStatus,
    videoError,
    lhmAvailable: lastReading ? lastReading.lhmAvailable === true : false,
    nativeVideo: nativeVideoActive,
  });
}

/* ------------------------------------------------------------------ sensors */

async function startSensorLoop() {
  sensors = new Sensors();
  weather = new Weather();
  const tick = async () => {
    try {
      const [raw, current] = await Promise.all([
        sensors.read(),
        weather.read(settings.values.weather),
      ]);
      raw.weather = current;
      const reading = JSON.parse(JSON.stringify(raw));
      lastReading = reading;
      if (offscreen && !offscreen.isDestroyed()) {
        offscreen.webContents.send('sensors', reading);
      }
    } catch (err) {
      console.error('Sensor read failed:', err.message);
    }
  };
  await tick();
  sensorTimer = setInterval(tick, SENSOR_INTERVAL_MS);
}

/* ------------------------------------------------------------------ settings */

/** Apply a settings change, reloading or reconfiguring only what changed. */
async function applySettings(before, after) {
  const contentChanged =
    before.mode !== after.mode ||
    before.theme !== after.theme ||
    before.media.path !== after.media.path ||
    before.media.fit !== after.media.fit ||
    before.media.loop !== after.media.loop;

  if (contentChanged) loadContent();
  else pushSettings();

  if (before.maxFps !== after.maxFps && offscreen && !offscreen.isDestroyed()) {
    offscreen.webContents.setFrameRate(paintRateFor(after.maxFps));
  }

  if ((before.brightness !== after.brightness || before.flipped !== after.flipped) && display) {
    try {
      await display.configure({
        brightness: after.brightness,
        flipped: after.flipped,
      });
    } catch (err) {
      logFrameError(err.message);
    }
  }

  if (before.autoStart !== after.autoStart) {
    app.setLoginItemSettings({ openAtLogin: after.autoStart });
  }
}

function registerIpc() {
  ipcMain.handle('settings:get', () => settings.values);

  ipcMain.handle('settings:update', async (_event, patch) => {
    const before = JSON.parse(JSON.stringify(settings.values));
    const after = settings.update(patch);
    await applySettings(before, after);
    return after;
  });

  ipcMain.handle('themes:list', () => listThemes());

  ipcMain.handle('presets:save', (_event, name) => settings.savePreset(name));
  ipcMain.handle('presets:delete', (_event, id) => settings.deletePreset(id));

  // Applying a preset changes real settings, so it must run the same
  // side-effects as any other change: reload content, re-send brightness.
  ipcMain.handle('presets:apply', async (_event, id) => {
    const before = JSON.parse(JSON.stringify(settings.values));
    const after = settings.applyPreset(id);
    await applySettings(before, after);
    return after;
  });

  // Resolve a typed place name to coordinates. Nothing is sent anywhere until
  // the user asks for this, and only the query itself goes out.
  ipcMain.handle('weather:search', async (_event, query) => {
    try {
      const results = await geocode(query);
      return results.map((r) => ({ ...r, label: placeLabel(r) }));
    } catch (err) {
      logToFile('weather search failed: ' + err.message);
      return [];
    }
  });

  ipcMain.handle('media:pick', async () => {
    const result = await dialog.showOpenDialog(control, {
      title: 'Choose an image, GIF or video',
      properties: ['openFile'],
      filters: [
        { name: 'Media', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'mp4', 'webm', 'mkv', 'mov', 'm4v'] },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] },
        { name: 'Video', extensions: ['mp4', 'webm', 'mkv', 'mov', 'm4v'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('panel-size', () => ({ width: WIDTH, height: HEIGHT }));
  ipcMain.handle('window:hide', () => control && control.hide());
  ipcMain.handle('app:quit', () => app.quit());
}

/* ------------------------------------------------------------------ startup */

// A second copy would fight the first for the USB interface.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showControl);

  app.whenReady().then(async () => {
    settings = new Settings(app.getPath('userData'));
    settings.load();
    logToFile('started; settings=' + settings.file);

    registerIpc();
    createControlWindow();
    createTray();

    display = new LcdDisplay();
    try {
      display.open();
      await display.configure({
        brightness: settings.values.brightness,
        flipped: settings.values.flipped,
      });
      console.log(`Panel open: ${WIDTH}x${HEIGHT}`);
    } catch (err) {
      // The UI stays up and reports it, rather than the app vanishing.
      display = null;
      deviceError = err.message.split('\n')[0];
      console.error('Could not open the panel:', deviceError);
    }

    createOffscreen();
    await startSensorLoop();
    statusTimer = setInterval(broadcastStatus, STATUS_INTERVAL_MS);
    watchdogTimer = setInterval(watchdog, WATCHDOG_INTERVAL_MS);
  });
}

function shutdown() {
  // Logged so a clean exit is distinguishable from a kill or a crash: an
  // abrupt end to the health lines with no 'stopped' after it did not quit.
  if (!quitting) logToFile('stopped; clean shutdown');
  quitting = true;
  if (sensorTimer) clearInterval(sensorTimer);
  if (statusTimer) clearInterval(statusTimer);
  if (watchdogTimer) clearInterval(watchdogTimer);
  if (display) {
    try {
      display.close();
    } catch { /* already closed */ }
    display = null;
  }
}

app.on('before-quit', shutdown);
// Closing the control window hides it; the app lives in the tray.
app.on('window-all-closed', () => {});
process.on('SIGINT', () => app.quit());
