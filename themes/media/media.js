'use strict';
/*
 * Media theme.
 *
 * Shows the chosen image, GIF or video, with optional readouts over the top.
 *
 * Animated media normally does NOT reach this page: the app hands it to the
 * panel's own H.264 decoder, which plays far more smoothly than we could stream
 * frames. It arrives here only when readouts are switched on, because drawing
 * an overlay means we have to render the frames ourselves.
 */

const root = document.getElementById('root');
const overlay = document.getElementById('overlay');
const el = (id) => document.getElementById(id);

const VIDEO_EXTS = ['.mp4', '.webm', '.mkv', '.mov', '.m4v', '.avi'];
const isVideo = (p) => VIDEO_EXTS.some((ext) => p.toLowerCase().endsWith(ext));

/**
 * Build a file:// URL from a Windows path.
 *
 * encodeURIComponent per segment must NOT be used: it escapes the colon in the
 * drive letter, giving file:///C%3A/... which will not load. encodeURI keeps
 * ':' and '/' while still escaping spaces.
 */
function toFileUrl(filePath) {
  const normalised = filePath.replace(/\\/g, '/');
  const withSlash = normalised.startsWith('/') ? normalised : `/${normalised}`;
  return encodeURI(`file://${withSlash}`).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

function showMessage(message) {
  root.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:center;
                flex-direction:column;gap:16px;width:1480px;height:720px;
                color:var(--muted);text-align:center">
      <div style="font-size:46px;color:var(--text)">${message}</div>
      <div style="font-size:24px">Choose an image, GIF or video in the app window.</div>
    </div>`;
}

let currentPath = null;

function renderMedia(settings) {
  const media = (settings && settings.media) || {};
  if (!media.path) {
    currentPath = null;
    showMessage('No media selected');
    return;
  }

  const fitClass = media.fit === 'contain' ? 'contain' : '';

  // Rebuilding a playing <video> on every settings tick would restart it.
  if (media.path === currentPath) {
    const node = document.getElementById('media');
    if (node) node.className = fitClass;
    return;
  }
  currentPath = media.path;

  const url = toFileUrl(media.path);
  if (isVideo(media.path)) {
    const video = document.createElement('video');
    video.id = 'media';
    video.className = fitClass;
    video.src = url;
    video.autoplay = true;
    video.loop = media.loop !== false;
    video.muted = true; // autoplay is only allowed when muted
    video.playsInline = true;
    video.onerror = () => showMessage('Could not play that video');
    root.replaceChildren(video);
    video.play().catch(() => {});
  } else {
    const img = document.createElement('img');
    img.id = 'media';
    img.className = fitClass;
    img.src = url;
    img.onerror = () => showMessage('Could not load that image');
    root.replaceChildren(img);
  }
}

Panel.onData(({ sensors, settings, now }) => {
  renderMedia(settings);

  const show = settings.overlayReadouts === true;
  overlay.hidden = !show;
  if (!show) return;

  Panel.renderIcons(overlay);

  const c = Panel.clock(now);
  el('time').textContent = c.time;
  el('ampm').textContent = c.ampm;
  el('day').textContent = c.date;

  el('stat-cpu').hidden = settings.sensors.cpu === false;
  el('stat-gpu').hidden = settings.sensors.gpu === false;
  el('stat-mem').hidden = settings.sensors.memory === false;

  if (!sensors) return;

  const cpuTemp = Panel.temp(sensors.cpu.tempC, settings.units);
  if (cpuTemp.value != null) {
    el('cpu-val').textContent = Panel.num(cpuTemp.value);
    el('cpu-unit').textContent = cpuTemp.unit;
  } else {
    el('cpu-val').textContent = Panel.num(sensors.cpu.usagePct) ?? '--';
    el('cpu-unit').textContent = '%';
  }
  Panel.severity(el('stat-cpu'), sensors.cpu.tempC ?? sensors.cpu.usagePct, 75, 90);

  if (sensors.gpu) {
    const g = Panel.temp(sensors.gpu.tempC, settings.units);
    el('gpu-val').textContent = Panel.num(g.value) ?? '--';
    el('gpu-unit').textContent = g.unit;
    Panel.severity(el('stat-gpu'), sensors.gpu.tempC, 70, 83);
  }

  el('mem-val').textContent = Panel.num(sensors.memory.usagePct) ?? '--';
  Panel.severity(el('stat-mem'), sensors.memory.usagePct, 80, 93);
});
