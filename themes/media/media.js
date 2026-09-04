'use strict';
/*
 * Media theme.
 *
 * Builds an <img> or <video> from the configured file. GIFs need no special
 * case - Chromium animates them, the offscreen window repaints as they advance,
 * and every paint is streamed to the panel. Video works the same way, which is
 * why it must be muted and autoplaying: there is no one to press play.
 */

const root = document.getElementById('root');

/** Extensions treated as video; everything else is handed to <img>. */
const VIDEO_EXTS = ['.mp4', '.webm', '.mkv', '.mov', '.m4v', '.avi'];

const isVideo = (filePath) =>
  VIDEO_EXTS.some((ext) => filePath.toLowerCase().endsWith(ext));

/**
 * Build a file:// URL from a Windows path.
 *
 * encodeURIComponent must NOT be used per segment: it escapes the colon in the
 * drive letter, producing file:///C%3A/... which will not load. encodeURI keeps
 * ':' and '/' intact and still escapes spaces; '#' and '?' are handled
 * separately because encodeURI treats them as URL syntax, not path characters.
 */
function toFileUrl(filePath) {
  const normalised = filePath.replace(/\\/g, '/');
  const withSlash = normalised.startsWith('/') ? normalised : `/${normalised}`;
  return encodeURI(`file://${withSlash}`).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

function showEmpty(message) {
  root.innerHTML = `
    <div class="empty">
      <h1>${message}</h1>
      <p>Choose an image, GIF or video in the app window.</p>
    </div>`;
}

function render(settings) {
  const media = settings && settings.media;
  if (!media || !media.path) {
    showEmpty('No media selected');
    return;
  }

  const url = toFileUrl(media.path);
  const fitClass = media.fit === 'contain' ? 'contain' : '';

  if (isVideo(media.path)) {
    const video = document.createElement('video');
    video.id = 'media';
    video.className = fitClass;
    video.src = url;
    video.autoplay = true;
    video.loop = media.loop !== false;
    video.muted = true; // autoplay is only permitted when muted
    video.playsInline = true;
    video.onerror = () => showEmpty('Could not play that video');
    root.replaceChildren(video);
    // Some builds need an explicit nudge even with autoplay set.
    video.play().catch(() => {});
  } else {
    const img = document.createElement('img');
    img.id = 'media';
    img.className = fitClass;
    img.src = url;
    img.onerror = () => showEmpty('Could not load that image');
    root.replaceChildren(img);
  }
}

window.aio.getSettings().then(render).catch(() => showEmpty('No media selected'));
window.aio.onSettings(render);
