'use strict';
/**
 * Finding and starting LibreHardwareMonitor.
 *
 * Why this is not just spawn():
 *
 * LHM's manifest asks for `requireAdministrator`, because reading CPU
 * temperature means MSRs and MSRs mean ring 0. CreateProcess - which is what
 * child_process.spawn uses - REFUSES such an image from a non-elevated parent
 * with ERROR_ELEVATION_REQUIRED. Only ShellExecute can raise the UAC prompt,
 * so we hand the path to the shell and let Windows ask the user. That is the
 * point, not a workaround: the elevation decision stays with the person at the
 * keyboard, and this app never holds elevated rights itself.
 *
 * What we will and will not run:
 *
 * Launching an executable is the most dangerous thing this app does, so the
 * path has to earn it. We only ever start something that (a) is named
 * LibreHardwareMonitor.exe, (b) sits next to LibreHardwareMonitorLib.dll -
 * a real install, not an arbitrary binary renamed to look like one - and
 * (c) came either from this fixed list of locations or from a file the user
 * picked themselves in a dialog. A path is never taken from the network, the
 * sensor feed, or any other input we do not control.
 */

const fs = require('fs');
const path = require('path');

const EXE_NAME = 'LibreHardwareMonitor.exe';

/** A real install ships this beside the exe. A renamed binary will not. */
const SIBLING = 'LibreHardwareMonitorLib.dll';

/** How long a discovery result stays good for. See LhmLauncher.find. */
const CACHE_HIT_MS = 60_000;
const CACHE_MISS_MS = 5_000;

/**
 * Where a portable extract or an install plausibly lives.
 *
 * Deliberately a short, fixed list rather than a disk search: crawling the
 * filesystem for an executable to run is exactly the habit that turns a
 * convenience into a foothold.
 */
function candidateDirs(env = process.env) {
  const home = env.USERPROFILE || '';
  const dirs = [
    env.ProgramFiles && path.join(env.ProgramFiles, 'LibreHardwareMonitor'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'LibreHardwareMonitor'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'LibreHardwareMonitor'),
    home && path.join(home, 'dev', 'tools', 'LibreHardwareMonitor'),
    home && path.join(home, 'Downloads', 'LibreHardwareMonitor'),
    home && path.join(home, 'Desktop', 'LibreHardwareMonitor'),
  ];
  return dirs.filter(Boolean);
}

/**
 * Is this path something we are willing to launch?
 * @returns {string|null} the resolved path, or null if it fails any check
 */
function validate(candidate) {
  if (!candidate || typeof candidate !== 'string') return null;

  let resolved;
  try {
    resolved = path.resolve(candidate);
  } catch {
    return null;
  }

  if (path.basename(resolved).toLowerCase() !== EXE_NAME.toLowerCase()) return null;

  try {
    if (!fs.statSync(resolved).isFile()) return null;
    // The sibling library is the check that matters: it distinguishes a real
    // LHM directory from any executable someone renamed.
    if (!fs.statSync(path.join(path.dirname(resolved), SIBLING)).isFile()) return null;
  } catch {
    return null;
  }

  return resolved;
}

/**
 * Resolve an executable to start.
 * A remembered path wins, so a user who picked one in the dialog keeps it.
 */
function findExecutable(configuredPath, env = process.env) {
  const configured = validate(configuredPath);
  if (configured) return configured;

  for (const dir of candidateDirs(env)) {
    const found = validate(path.join(dir, EXE_NAME));
    if (found) return found;
  }
  return null;
}

/**
 * Start LHM, at most once automatically per app run.
 *
 * The once-per-run cap is not tidiness. Every launch raises a UAC prompt, and
 * an unattended retry loop against a user who clicked No is a prompt storm -
 * indistinguishable, from the other side of the screen, from malware nagging
 * for elevation. Automatic means once; after that it takes a button press.
 */
class LhmLauncher {
  /**
   * @param {object} deps
   * @param {(p:string)=>Promise<string>} deps.openPath  Electron shell.openPath
   * @param {(m:string)=>void} [deps.log]
   */
  constructor({ openPath, log = () => {} }) {
    this.openPath = openPath;
    this.log = log;
    this.autoAttempted = false;
    /** 'idle' | 'starting' | 'notfound' | 'failed' */
    this.state = 'idle';
    this.lastError = '';
    this._cache = null;
  }

  /**
   * Locate the executable, with a short-lived cache.
   *
   * The status broadcast asks once a second, and each miss is a handful of
   * stat() calls across six directories. Caching keeps that off the hot path
   * while still noticing an install that appears while the app is running.
   */
  find(configuredPath) {
    const now = Date.now();
    if (this._cache && this._cache.key === configuredPath && now < this._cache.until) {
      return this._cache.value;
    }
    const value = findExecutable(configuredPath);
    // Re-check sooner when nothing was found: that is the state a user is
    // actively trying to change by installing it.
    this._cache = {
      key: configuredPath,
      value,
      until: now + (value ? CACHE_HIT_MS : CACHE_MISS_MS),
    };
    return value;
  }

  /** Drop the cache, e.g. after the user picks a path in the dialog. */
  forget() {
    this._cache = null;
  }

  /**
   * @param {string} configuredPath  remembered path, may be empty
   * @param {'auto'|'manual'} source
   * @returns {Promise<{ok:boolean, path?:string, reason?:string}>}
   */
  async start(configuredPath, source = 'manual') {
    if (source === 'auto') {
      if (this.autoAttempted) return { ok: false, reason: 'already-attempted' };
      this.autoAttempted = true;
    }

    const exe = this.find(configuredPath);
    if (!exe) {
      this.state = 'notfound';
      this.lastError = 'LibreHardwareMonitor was not found.';
      this.log('LHM: not found in any known location');
      return { ok: false, reason: 'not-found' };
    }

    this.state = 'starting';
    this.lastError = '';
    this.log(`LHM: launching (${source}) ${exe}`);

    // ShellExecute, so Windows can raise the elevation prompt. An empty
    // string means the shell accepted it; it does NOT mean the user approved,
    // which is why success is judged by the endpoint responding, not by this.
    let err = '';
    try {
      err = await this.openPath(exe);
    } catch (e) {
      err = e && e.message ? e.message : String(e);
    }

    if (err) {
      this.state = 'failed';
      this.lastError = err;
      this.log(`LHM: launch rejected: ${err}`);
      return { ok: false, reason: err, path: exe };
    }

    return { ok: true, path: exe };
  }

  /** Called when the endpoint answers, so the UI stops saying "starting". */
  noteAvailable() {
    this.state = 'idle';
    this.lastError = '';
  }
}

module.exports = { LhmLauncher, findExecutable, validate, candidateDirs, EXE_NAME };
