'use strict';
/**
 * Electron main process.
 *
 * A theme is an ordinary web page. It is rendered into a hidden offscreen
 * BrowserWindow at the panel's visible resolution (1480x720), and each painted
 * frame is pushed to the cooler's LCD. That is the whole idea: designing a new
 * look means writing HTML and CSS, not learning a widget format.
 *
 * Frame pacing is driven by the panel, not by a timer. A frame takes roughly
 * 100-300ms to transfer, so paints that arrive while one is in flight are
 * dropped rather than queued - the panel always shows the newest frame instead
 * of falling behind a backlog.
 */

const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { LcdDisplay, WIDTH, HEIGHT } = require('./display');
const { Sensors } = require('./sensors');

const THEME = process.env.AIO_LCD_THEME || 'default';
const SENSOR_INTERVAL_MS = 1000;

/** Offscreen paint rate. The panel cannot keep up with much more than this. */
const FRAME_RATE = 5;

let display = null;
let window = null;
let sensors = null;
let sensorTimer = null;

/** True while a frame is being transferred, so paints can be dropped. */
let sending = false;
let droppedFrames = 0;
let sentFrames = 0;

/**
 * A failing frame fails at the frame rate, so logging every one floods stdout.
 * Identical consecutive messages are collapsed into a single line with a count.
 */
let lastError = null;
let repeatedErrors = 0;

function logFrameError(message) {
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

// If stdout is a pipe that closes (piped to `head`, terminal detached), writes
// raise EPIPE. Unhandled in the main process that surfaces as a modal error
// dialog, so swallow it - losing log output must not take the app down.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

/**
 * Electron's offscreen bitmaps are BGRA; the JPEG encoder wants RGBA.
 * Swaps the red and blue channels in place.
 */
function bgraToRgba(buffer) {
  for (let i = 0; i < buffer.length; i += 4) {
    const b = buffer[i];
    buffer[i] = buffer[i + 2];
    buffer[i + 2] = b;
  }
  return buffer;
}

async function onPaint(_event, _dirty, image) {
  if (sending || !display) {
    droppedFrames++;
    return;
  }
  sending = true;
  try {
    // Offscreen bitmaps can come back a pixel or two larger than requested
    // depending on how the window was sized, so trim rather than trust it.
    const size = image.getSize();
    const source =
      size.width === WIDTH && size.height === HEIGHT
        ? image
        : image.crop({ x: 0, y: 0, width: WIDTH, height: HEIGHT });

    const rgba = bgraToRgba(Buffer.from(source.toBitmap()));
    await display.show(rgba);
    sentFrames++;
    lastError = null;
  } catch (err) {
    logFrameError(err.message);
  } finally {
    sending = false;
  }
}

function createWindow() {
  window = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    // Size the CONTENT, not the window - otherwise the offscreen bitmap comes
    // back a couple of pixels larger than the panel.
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

  window.webContents.setFrameRate(FRAME_RATE);
  window.webContents.on('paint', onPaint);
  window.loadFile(path.join(__dirname, '..', 'themes', THEME, 'index.html'));
  return window;
}

async function startSensorLoop() {
  sensors = new Sensors();
  const tick = async () => {
    try {
      const reading = await sensors.read();
      if (window && !window.isDestroyed()) {
        window.webContents.send('sensors', JSON.parse(JSON.stringify(reading)));
      }
    } catch (err) {
      console.error('Sensor read failed:', err.message);
    }
  };
  await tick();
  sensorTimer = setInterval(tick, SENSOR_INTERVAL_MS);
}

app.whenReady().then(async () => {
  console.log(`Theme: ${THEME}`);

  display = new LcdDisplay();
  try {
    display.open();
    await display.configure({ brightness: 100 });
    console.log(`Panel open: ${display.width}x${display.height}`);
  } catch (err) {
    console.error('\nCould not open the panel:', err.message);
    app.quit();
    return;
  }

  createWindow();
  await startSensorLoop();

  // Periodic throughput report; useful while tuning FRAME_RATE.
  setInterval(() => {
    console.log(`frames sent=${sentFrames} dropped=${droppedFrames}`);
  }, 10000);
});

ipcMain.handle('panel-size', () => ({ width: WIDTH, height: HEIGHT }));

function shutdown() {
  if (sensorTimer) clearInterval(sensorTimer);
  if (display) {
    try {
      display.close();
    } catch { /* already closed */ }
    display = null;
  }
}

app.on('before-quit', shutdown);
app.on('window-all-closed', () => app.quit());
process.on('SIGINT', () => app.quit());
