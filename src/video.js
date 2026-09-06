'use strict';
/**
 * Transcoding for the panel's native video path.
 *
 * The panel decodes H.264 itself, so a clip is uploaded once and plays locally
 * at full rate with no USB traffic and no per-frame commit. The encoder limits
 * come from NexLinq's own converter (LibFFmpeg.FFmpegConverter.CutVideo):
 *
 *   ffmpeg -y -i in -an -vf "...,scale=W:H" -c:v h264_nvenc -b:v {kbps}k -r {fps}
 *
 * with frame rate capped at 30, bitrate at 3000 kb/s, and a 60 MB ceiling.
 *
 * GIFs go through the same path - ffmpeg reads them happily, and a GIF played
 * by the panel is far smoother than streaming its frames over USB.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const P = require('./protocol');

/**
 * Path to the bundled ffmpeg, so this does not depend on NexLinq being present.
 *
 * In a packaged app ffmpeg-static reports a path INSIDE app.asar. An archived
 * file cannot be executed, so it is unpacked alongside (asarUnpack) and the
 * path has to be redirected there.
 *
 * This must not be guarded by fs.existsSync on the asar path: Electron's asar
 * shim reports archived files as existing, so the guard never fired and the app
 * tried to exec a path inside the archive.
 */
function ffmpegPath() {
  const p = require('ffmpeg-static');
  if (!p) throw new Error('ffmpeg binary not found.');
  return p.includes('app.asar') ? p.replace('app.asar', 'app.asar.unpacked') : p;
}

/** Verify ffmpeg is actually runnable, with a clear message when it is not. */
function assertFfmpegUsable() {
  const p = ffmpegPath();
  if (!fs.existsSync(p)) {
    throw new Error(`Bundled ffmpeg is missing at ${p}`);
  }
  return p;
}

const VIDEO_EXTS = ['.mp4', '.webm', '.mkv', '.mov', '.m4v', '.avi', '.gif'];

/** True when a file should go down the native video path rather than framing. */
const isPlayable = (filePath) =>
  VIDEO_EXTS.some((ext) => filePath.toLowerCase().endsWith(ext));

/** Where transcoded clips are cached between runs. */
function cacheDir(base) {
  const dir = path.join(base || os.tmpdir(), 'aio-lcd-video');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Cache key covers the source path, its size and mtime, and the output shape,
 * so editing or replacing a file re-transcodes but re-selecting one does not.
 */
function cacheKey(filePath, width, height) {
  const stat = fs.statSync(filePath);
  return crypto
    .createHash('sha1')
    .update(`${filePath}|${stat.size}|${stat.mtimeMs}|${width}x${height}`)
    .digest('hex')
    .slice(0, 16);
}

/** Probe duration and frame rate. Returns nulls rather than throwing. */
function probe(filePath) {
  return new Promise((resolve) => {
    execFile(
      ffmpegPath(),
      ['-hide_banner', '-i', filePath],
      { windowsHide: true, timeout: 30000 },
      (_err, _stdout, stderr) => {
        const text = stderr || '';
        const dur = text.match(/Duration: (\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
        const fps = text.match(/(\d+(?:\.\d+)?)\s*fps/);
        resolve({
          duration: dur
            ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) + Number(dur[4]) / 100
            : null,
          frameRate: fps ? Number(fps[1]) : null,
        });
      }
    );
  });
}

/**
 * Choose a bitrate that keeps the finished file under the panel's ceiling.
 * Falls back to the cap when duration is unknown.
 */
function chooseBitrateKbps(durationSeconds) {
  if (!durationSeconds || durationSeconds <= 0) return P.VIDEO_MAX_KBPS;
  // Aim at 85% of the ceiling to leave room for container overhead.
  const budgetBits = P.VIDEO_MAX_BYTES * 8 * 0.85;
  const kbps = Math.floor(budgetBits / durationSeconds / 1000);
  return Math.max(300, Math.min(P.VIDEO_MAX_KBPS, kbps));
}

/**
 * Transcode a video or GIF for the panel.
 *
 * @param {string} input
 * @param {{width:number,height:number,fit?:string,cacheBase?:string}} options
 * @param {(progress:number)=>void} [onProgress] 0..1
 * @returns {Promise<string>} path to the transcoded MP4
 */
async function transcodeForPanel(input, options, onProgress) {
  const { width, height, fit = 'cover', cacheBase, signal } = options;

  const out = path.join(cacheDir(cacheBase), `${cacheKey(input, width, height)}-${fit}.mp4`);
  if (fs.existsSync(out) && fs.statSync(out).size > 0) {
    if (onProgress) onProgress(1);
    return out; // already converted
  }

  /*
   * Encode to a temporary name and rename on success.
   *
   * ffmpeg used to write straight to the cache path, so a transcode that was
   * killed - or that died with the app - left a TRUNCATED mp4 sitting where a
   * finished one should be. The existence check above would then hand that
   * back forever as "already converted", and the only way out was clearing the
   * cache by hand. A rename is atomic, so the cache only ever holds whole
   * files.
   *
   * The .mp4 suffix has to stay LAST: ffmpeg picks its container from the file
   * extension, and a name ending .partial fails outright with
   * "Error opening output files: Invalid argument".
   */
  const temp = `${out.slice(0, -4)}.${process.pid}.partial.mp4`;

  assertFfmpegUsable();

  const info = await probe(input);
  const fps = Math.min(P.VIDEO_MAX_FPS, Math.round(info.frameRate || P.VIDEO_MAX_FPS));
  const kbps = chooseBitrateKbps(info.duration);

  // 'cover' fills the panel and crops the overflow; 'contain' letterboxes.
  const scale =
    fit === 'contain'
      ? `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`
      : `scale=${width}:${height}:force_original_aspect_ratio=increase,` +
        `crop=${width}:${height}`;

  const args = [
    '-hide_banner',
    '-y',
    '-i', input,
    '-an', // the panel has no speaker
    '-vf', `${scale},format=yuv420p`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-b:v', `${kbps}k`,
    '-maxrate', `${kbps}k`,
    '-bufsize', `${kbps * 2}k`,
    '-r', String(fps),
    '-movflags', '+faststart',
    '-y', // overwrite a stale partial from a previous crashed run
    temp,
  ];

  try {
    await encode(args, { signal, onProgress, duration: info.duration });
  } catch (err) {
    // Never leave the partial behind, aborted or failed. It cannot be mistaken
    // for a finished clip - the name does not match what the cache looks up -
    // but it is still a large file nobody asked for.
    //
    // Retried once: on Windows the killed ffmpeg has usually not released the
    // handle yet at this instant, so the first unlink loses a race with it.
    removePartial(temp);
    throw err;
  }

  if (!fs.existsSync(temp)) throw new Error('Transcode produced no output.');

  const size = fs.statSync(temp).size;
  if (size > P.VIDEO_MAX_BYTES) {
    fs.unlinkSync(temp);
    throw new Error(
      `Converted clip is ${(size / 1048576).toFixed(1)}MB, over the panel's ` +
        `${(P.VIDEO_MAX_BYTES / 1048576).toFixed(0)}MB limit. Try a shorter clip.`
    );
  }

  // Only now does it become the cached file. Atomic, so a reader never sees
  // a half-written clip.
  fs.renameSync(temp, out);

  if (onProgress) onProgress(1);
  return out;
}

/**
 * Delete a partial transcode, retrying once.
 *
 * The killed encoder often still holds the handle when we get here, so the
 * immediate unlink fails. A single delayed retry clears it; if even that
 * loses, clearCache sweeps partials and the file is harmless meanwhile.
 */
function removePartial(temp) {
  const attempt = () => {
    try {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
      return true;
    } catch {
      return false;
    }
  };
  if (attempt()) return;
  setTimeout(attempt, 750).unref?.();
}

/** Run ffmpeg, killable via `signal`, reporting progress from its stderr. */
function encode(args, { signal, onProgress, duration }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), args, { windowsHide: true });
    let stderr = '';

    /*
     * Kill ffmpeg when the job is superseded.
     *
     * Without this an abandoned transcode ran to completion anyway: clicking
     * through five wallpapers left five encoders competing for the CPU, and
     * one was still going at 147 seconds of CPU time for a clip chosen and
     * discarded minutes earlier.
     */
    const onAbort = () => {
      proc.kill();
      const err = new Error('Transcode superseded.');
      err.aborted = true;
      reject(err);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > 8000) stderr = stderr.slice(-4000);

      if (onProgress && duration) {
        const m = text.match(/time=(\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
        if (m) {
          const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 100;
          onProgress(Math.max(0, Math.min(1, secs / duration)));
        }
      }
    });

    proc.on('error', reject);
    proc.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.split('\n').slice(-3).join(' ')}`));
    });
  });
}

/**
 * Delete every cached transcode.
 *
 * A clip is cached by content and settings, so a re-encode is normally
 * pointless. This exists for when the cache itself is the problem - a
 * transcode interrupted partway leaves a file that looks valid and plays
 * badly, and there is otherwise no way to tell the app to try again.
 *
 * @returns {{removed:number, bytes:number}}
 */
function clearCache(base) {
  const dir = cacheDir(base);
  let removed = 0;
  let bytes = 0;
  // Partials included: they are the whole reason this exists.
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      bytes += fs.statSync(file).size;
      fs.unlinkSync(file);
      removed++;
    } catch {
      // In use or already gone - not worth failing the whole sweep.
    }
  }
  return { removed, bytes };
}

module.exports = {
  transcodeForPanel, isPlayable, probe, ffmpegPath, assertFfmpegUsable, clearCache,
};
