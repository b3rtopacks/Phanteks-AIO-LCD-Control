'use strict';
/**
 * Dashboards on disk. Plain Node, no Electron.
 *
 *   <dir>/profiles/<id>.json   the saved version of each dashboard
 *   <dir>/drafts/<id>.json     unsaved edits, present only while they differ
 *   <dir>/applied.json         the snapshot the LCD shows
 *   <dir>/state.json           which dashboard the Studio had open
 *   <dir>/assets/<sha256>      image bytes, one copy however often they are used
 *
 * Records never hold image bytes, only an id derived from the content, so the
 * original file can be moved or deleted and nothing is stored twice.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const M = require('../../themes/_shared/dashboard-model');

const DRAFT_DELAY_MS = 300;
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const ASSET_ID = /^img-([0-9a-f]{64})$/;
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const clone = (v) => JSON.parse(JSON.stringify(v));

function mimeOf(bytes) {
  const head = bytes.subarray(0, 12);
  if (head.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
  if (head.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Write beside the target and rename, so a crash cannot leave half a file. */
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, file);
}

function readJson(file) {
  try {
    if (fs.statSync(file).size > MAX_RECORD_BYTES) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const remove = (file) => fs.rmSync(file, { force: true });

/** What makes two versions the same design; image bytes follow from the ids. */
const fingerprint = (d) =>
  d ? JSON.stringify([d.name, d.canvas, d.layers]) : null;

class DashboardStore {
  constructor(dir, { log = () => {}, draftDelayMs = DRAFT_DELAY_MS } = {}) {
    this.dir = dir;
    this.log = log;
    this.draftDelayMs = draftDelayMs;
    /** Drafts accepted but not yet written. */
    this.pending = new Map();
    this.timer = null;
    /** Asset id -> data URL, so images are read and encoded once. */
    this.cache = new Map();
  }

  _file(kind, id) {
    if (!SAFE_ID.test(id)) throw new Error('bad dashboard id');
    return path.join(this.dir, kind, `${id}.json`);
  }

  _assetFile(id) {
    const m = ASSET_ID.exec(id);
    return m ? path.join(this.dir, 'assets', m[1]) : null;
  }

  /* ---------- assets ---------- */

  /** Keep a copy of an image. Returns its id, or null if it is not one. */
  addAsset(asset) {
    const checked = M.checkAsset(asset);
    if (!checked) return null;
    const bytes = Buffer.from(checked.data.slice(checked.data.indexOf(',') + 1), 'base64');
    const id = `img-${sha256(bytes)}`;
    const file = this._assetFile(id);
    // Rewrite a copy that no longer matches its name.
    if (!this._readAsset(id, true)) writeAtomic(file, bytes);
    this.cache.set(id, checked.data);
    return id;
  }

  /** The data URL for an id, or null when the file is missing or damaged. */
  _readAsset(id, fresh = false) {
    if (!fresh && this.cache.has(id)) return this.cache.get(id);
    const file = this._assetFile(id);
    if (!file) return null;
    try {
      const bytes = fs.readFileSync(file);
      const mime = mimeOf(bytes);
      if (!mime || `img-${sha256(bytes)}` !== id) throw new Error('does not match');
      const data = `data:${mime};base64,${bytes.toString('base64')}`;
      this.cache.set(id, data);
      return data;
    } catch {
      this.cache.delete(id);
      return null;
    }
  }

  /* ---------- records ---------- */

  /**
   * A dashboard as stored: images replaced by their ids. Any image still
   * carried inline is written out and its layers repointed.
   */
  _strip(dashboard) {
    const out = clone({ ...dashboard, assets: {} });
    const renamed = new Map();
    for (const [key, asset] of Object.entries(dashboard.assets || {})) {
      let id = key;
      if (asset.data && !(ASSET_ID.test(key) && this.cache.get(key) === asset.data)) {
        id = this.addAsset(asset);
        if (!id) continue;
        renamed.set(key, id);
      }
      out.assets[id] = { name: asset.name, width: asset.width, height: asset.height };
    }
    for (const layer of out.layers) {
      if (renamed.has(layer.props.asset)) layer.props.asset = renamed.get(layer.props.asset);
    }
    return out;
  }

  /** A stored record back into a usable dashboard, or null if unreadable. */
  _hydrate(record) {
    const stored = record && record.dashboard;
    if (!stored || !Array.isArray(stored.layers)) return null;
    const assets = {};
    for (const layer of stored.layers) {
      const id = layer && layer.props && layer.props.asset;
      if (!ASSET_ID.test(id || '')) continue;
      const data = this._readAsset(id);
      if (!data) continue;
      const meta = (stored.assets && stored.assets[id]) || {};
      assets[id] = { name: meta.name, width: meta.width || 1, height: meta.height || 1, data };
    }
    const result = M.validate({ ...stored, assets });
    return result.ok ? result.dashboard : null;
  }

  _write(file, dashboard) {
    writeAtomic(file, JSON.stringify({ updatedAt: new Date().toISOString(), dashboard }, null, 2));
  }

  _read(kind, id) {
    return this._hydrate(readJson(this._file(kind, id)));
  }

  /* ---------- state ---------- */

  get openId() {
    const state = readJson(path.join(this.dir, 'state.json'));
    return state && SAFE_ID.test(state.openId || '') ? state.openId : null;
  }

  set openId(id) {
    writeAtomic(path.join(this.dir, 'state.json'), JSON.stringify({ openId: id }));
  }

  _ids() {
    try {
      return fs
        .readdirSync(path.join(this.dir, 'profiles'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
        .filter((id) => SAFE_ID.test(id));
    } catch {
      return [];
    }
  }

  /** The stored form as it stands, without loading any image. */
  _record(kind, id) {
    const record = readJson(this._file(kind, id));
    return (record && record.dashboard) || null;
  }

  _appliedRecord() {
    const record = readJson(path.join(this.dir, 'applied.json'));
    return (record && record.dashboard) || null;
  }

  /** Every readable dashboard, named as the latest edit has it. */
  list() {
    const applied = this._appliedRecord();
    return this._ids()
      .map((id) => {
        const latest =
          this.pending.get(id) || this._record('drafts', id) || this._record('profiles', id);
        return latest && latest.name
          ? { id, name: latest.name, applied: !!applied && applied.id === id }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The editable version: the draft if there is one, else the saved one. */
  load(id) {
    this.flush();
    return this._read('drafts', id) || this._read('profiles', id);
  }

  /**
   * How the given working copy relates to what is saved and on the LCD.
   * Compares the stored forms, so it is cheap enough to ask on every edit.
   */
  status(dashboard) {
    const current = fingerprint(this._strip(dashboard));
    const applied = this._appliedRecord();
    const here = !!applied && applied.id === dashboard.id;
    return {
      unsaved: fingerprint(this._record('profiles', dashboard.id)) !== current,
      lcd: !here ? 'none' : fingerprint(applied) === current ? 'current' : 'differs',
    };
  }

  /* ---------- changes ---------- */

  create(dashboard) {
    const id = SAFE_ID.test(dashboard.id) ? dashboard.id : M.createDashboard().id;
    const stored = this._strip({ ...dashboard, id });
    this._write(this._file('profiles', id), stored);
    remove(this._file('drafts', id));
    this.openId = id;
    return this.load(id);
  }

  /**
   * Take an edit. Written shortly after rather than at once, because a drag
   * produces one per pointer move; flush() forces it out.
   */
  draft(dashboard) {
    const file = this._file('profiles', dashboard.id);
    if (!fs.existsSync(file)) return false;
    this.pending.set(dashboard.id, this._strip(dashboard));
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.draftDelayMs);
      if (this.timer.unref) this.timer.unref();
    }
    return true;
  }

  /** Write pending drafts now. Called before reading and when quitting. */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const [id, stored] of this.pending) {
      this.pending.delete(id);
      try {
        const saved = readJson(this._file('profiles', id));
        if (saved && fingerprint(saved.dashboard) === fingerprint(stored)) {
          remove(this._file('drafts', id));
        } else {
          this._write(this._file('drafts', id), stored);
        }
      } catch (err) {
        this.log(`Could not save the dashboard draft: ${err.message}`);
      }
    }
  }

  save(dashboard) {
    this.pending.delete(dashboard.id);
    this._write(this._file('profiles', dashboard.id), this._strip(dashboard));
    remove(this._file('drafts', dashboard.id));
  }

  duplicate(id) {
    const source = this.load(id);
    if (!source) return null;
    return this.create({
      ...source,
      id: M.createDashboard().id,
      name: `${source.name} copy`.slice(0, 60),
    });
  }

  /** Delete a dashboard. What the LCD shows is a separate copy and stays. */
  delete(id) {
    this.pending.delete(id);
    remove(this._file('profiles', id));
    remove(this._file('drafts', id));
  }

  /** Throw away edits, going back to the saved or the on-LCD version. */
  revert(id, to) {
    this.pending.delete(id);
    if (to === 'applied') {
      const applied = this.applied();
      if (applied && applied.id === id) {
        this.draft(applied);
        this.flush();
      }
    } else {
      remove(this._file('drafts', id));
    }
    return this.load(id);
  }

  apply(dashboard) {
    this._write(path.join(this.dir, 'applied.json'), this._strip(dashboard));
    return this.applied();
  }

  applied() {
    return this._hydrate(readJson(path.join(this.dir, 'applied.json')));
  }

  /**
   * Delete images nothing refers to. Only safe at startup, before the Studio
   * holds any it has not yet put in a draft. If any record is unreadable,
   * nothing is deleted: it may be the one that needs them.
   */
  collectGarbage() {
    this.flush();
    const files = [path.join(this.dir, 'applied.json')];
    for (const kind of ['profiles', 'drafts']) {
      try {
        for (const f of fs.readdirSync(path.join(this.dir, kind))) {
          if (f.endsWith('.json')) files.push(path.join(this.dir, kind, f));
        }
      } catch { /* none yet */ }
    }
    const used = new Set();
    for (const file of files) {
      if (!fs.existsSync(file)) continue;
      const record = readJson(file);
      if (!record || !record.dashboard || !Array.isArray(record.dashboard.layers)) return 0;
      for (const layer of record.dashboard.layers) {
        const m = ASSET_ID.exec((layer.props && layer.props.asset) || '');
        if (m) used.add(m[1]);
      }
    }
    let removed = 0;
    try {
      for (const f of fs.readdirSync(path.join(this.dir, 'assets'))) {
        if (used.has(f)) continue;
        remove(path.join(this.dir, 'assets', f));
        this.cache.delete(`img-${f}`);
        removed++;
      }
    } catch { /* no assets yet */ }
    return removed;
  }
}

module.exports = { DashboardStore, ASSET_ID };
