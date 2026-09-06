'use strict';
/**
 * Wallpaper Engine workshop content, as a source of panel content.
 *
 * Nothing here talks to Wallpaper Engine itself. Its subscribed wallpapers are
 * just files in Steam's workshop folder, each with a project.json describing
 * what it is - so this reads that folder and hands the usable ones to the
 * machinery we already have.
 *
 * Three types matter, and only two of them can work:
 *
 *   video   a plain .mp4/.webm. Goes down the native path, which is the BEST
 *           playback this panel has: the panel's own decoder, full frame rate,
 *           no USB cost. 13 of the 46 on the development machine.
 *   web     an index.html. Our offscreen renderer is already a Chromium
 *           instance running HTML, so this is the same thing a theme is.
 *           Authored for 16:9 though, and this panel is roughly 2:1, so
 *           expect cropping.
 *   scene   Wallpaper Engine's own format, rendered only by its engine. There
 *           is no file to read and no clean way to capture its output - it
 *           draws into a worker window behind the desktop icons, so a screen
 *           grab would take the icons too. This is a hard no, not a not-yet,
 *           and it is the MAJORITY of a typical library.
 *
 * Everything is read-only. Nothing is written to Steam's folders.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

/** Wallpaper Engine's Steam app id. Its workshop content lives under this. */
const APP_ID = '431960';

/** Types we can actually put on the panel. */
const PLAYABLE_VIDEO = ['.mp4', '.webm', '.mkv', '.m4v', '.avi', '.gif'];

/**
 * Steam library roots.
 *
 * Steam can spread libraries across drives, and libraryfolders.vdf is the only
 * record of where. Parsed with a regex rather than a VDF library because we
 * need exactly one field out of it.
 */
function steamLibraries(env = process.env) {
  const roots = new Set();

  // The main install, from the registry equivalent Steam also writes to disk.
  const guesses = [
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Steam'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Steam'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Steam'),
    path.join(os.homedir(), 'Steam'),
  ].filter(Boolean);

  for (const guess of guesses) {
    if (dirExists(guess)) roots.add(guess);
  }

  // Extra libraries on other drives.
  for (const root of [...roots]) {
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    let text;
    try {
      text = fs.readFileSync(vdf, 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(/"path"\s+"([^"]+)"/g)) {
      const dir = match[1].replace(/\\\\/g, '\\');
      if (dirExists(dir)) roots.add(dir);
    }
  }

  return [...roots];
}

function dirExists(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Classify a project.json into something this app can act on. */
function classify(project, folder) {
  const type = String(project.type || '').toLowerCase();
  const file = project.file || '';
  const full = file ? path.join(folder, file) : '';

  if (type === 'video' || PLAYABLE_VIDEO.includes(path.extname(file).toLowerCase())) {
    return { kind: 'video', file: full, supported: !!full && fileExists(full) };
  }
  if (type === 'web' || path.extname(file).toLowerCase() === '.html') {
    return { kind: 'web', file: full, supported: !!full && fileExists(full) };
  }
  if (type === 'scene') {
    return {
      kind: 'scene',
      file: '',
      supported: false,
      why: "Scene wallpapers use Wallpaper Engine's own renderer — no file to read",
    };
  }
  return { kind: type || 'unknown', file: '', supported: false, why: 'Unsupported type' };
}

function fileExists(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Wallpaper Engine stores a preview image beside project.json. */
function findPreview(folder, project) {
  const named = project.preview && path.join(folder, project.preview);
  if (named && fileExists(named)) return named;
  for (const name of ['preview.jpg', 'preview.png', 'preview.gif']) {
    const p = path.join(folder, name);
    if (fileExists(p)) return p;
  }
  return '';
}

/**
 * Every subscribed wallpaper, supported or not.
 *
 * Unsupported ones are returned WITH a reason rather than filtered out: a
 * library that is mostly scene wallpapers would otherwise look broken, or
 * empty, with no explanation of where everything went.
 */
function list(env = process.env) {
  const out = [];
  const seen = new Set();

  for (const root of steamLibraries(env)) {
    const workshop = path.join(root, 'steamapps', 'workshop', 'content', APP_ID);
    if (!dirExists(workshop)) continue;

    let entries;
    try {
      entries = fs.readdirSync(workshop, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      // The same library can appear twice under different casings.
      const id = entry.name;
      if (seen.has(id)) continue;

      const folder = path.join(workshop, id);
      let project;
      try {
        project = JSON.parse(fs.readFileSync(path.join(folder, 'project.json'), 'utf8'));
      } catch {
        continue; // no manifest: not a wallpaper we can reason about
      }
      seen.add(id);

      const info = classify(project, folder);
      let sizeMB = null;
      if (info.file) {
        try {
          sizeMB = Math.round((fs.statSync(info.file).size / 1048576) * 10) / 10;
        } catch { /* gone since the scan */ }
      }

      out.push({
        id,
        title: String(project.title || id).slice(0, 120),
        kind: info.kind,
        supported: info.supported,
        why: info.why || '',
        file: info.file,
        preview: findPreview(folder, project),
        sizeMB,
      });
    }
  }

  // Supported first, then by title - the point of the list is what you can use.
  out.sort((a, b) => {
    if (a.supported !== b.supported) return a.supported ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
  return out;
}

/** Is Wallpaper Engine content present at all? Cheap enough to call freely. */
function installed(env = process.env) {
  return steamLibraries(env).some((root) =>
    dirExists(path.join(root, 'steamapps', 'workshop', 'content', APP_ID))
  );
}

module.exports = { list, installed, steamLibraries, classify, APP_ID };
