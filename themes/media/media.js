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

Panel.onData((data) => {
  renderMedia(data.settings);

  const cfg = data.settings.overlay || {};
  overlay.hidden = cfg.enabled !== true;
  if (overlay.hidden) return;

  // Placement and size are plain classes so the CSS stays declarative.
  const position = ['top', 'middle', 'bottom'].includes(cfg.position) ? cfg.position : 'bottom';
  const align = ['left', 'center', 'right'].includes(cfg.align) ? cfg.align : 'left';
  const style = ['tiles', 'ring', 'arc'].includes(cfg.style) ? cfg.style : 'tiles';
  const layout = ['bar', 'rail'].includes(cfg.layout) ? cfg.layout : 'bar';

  overlay.className =
    `overlay ${layout} ${position} ${align} ${style} ${cfg.size || 'medium'}`;

  // Sensor-backed widgets need a reading; clock and date do not.
  const ids = data.sensors
    ? cfg.widgets || []
    : (cfg.widgets || []).filter((id) => id === 'clock' || id === 'date');

  Panel.renderWidgetBar(overlay, ids, data, style);
});
