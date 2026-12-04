'use strict';
/**
 * The app side of Dashboard Studio: its IPC, what the panel page is given, and
 * graph history.
 *
 * It never touches the panel. Putting a dashboard on the LCD means asking the
 * app to show themes/studio/index.html, which is captured and sent by the same
 * frame pipeline as every theme.
 */

const fs = require('fs');
const path = require('path');
const { DashboardStore } = require('./store');
const { pack, readPackage, EXTENSION } = require('./package');
const M = require('../../themes/_shared/dashboard-model');
const D = require('../../themes/_shared/dashboard-data');

const PANEL_PAGE = path.join(__dirname, '..', '..', 'themes', 'studio', 'index.html');
/** Live preview resends no faster than this; the panel cannot show more. */
const LIVE_MS = 200;

const bound = (dashboard, onlyGraphs) =>
  (dashboard ? dashboard.layers : [])
    .filter((l) => l.props.sensor && (!onlyGraphs || l.type === 'graph'))
    .map((l) => l.props.sensor);

class DashboardService {
  /**
   * @param deps {
   *   dir, log,
   *   source: () => { reading, sensors, units, clock24 } | null,
   *   panel: () => webContents | null,
   *   studio: () => BrowserWindow | null,
   *   showOnPanel: () => Promise<void>   switch to studio mode
   *   reload: () => void                 re-load whatever the panel should show
   *   isStudioMode: () => boolean
   *   version
   * }
   */
  constructor(deps) {
    this.deps = deps;
    this.store = new DashboardStore(deps.dir, { log: deps.log });
    this.history = new D.History();
    this.applied = this.store.applied();
    /** The Studio's working copy, for graph history and live preview. */
    this.working = null;
    this.live = false;
    this.liveTimer = null;
    /** Image ids the panel page already holds. */
    this.panelAssets = new Set();
    this.store.collectGarbage();
  }

  /** Should the panel show a dashboard rather than the saved display mode? */
  get previewing() {
    return this.live && !!this.working;
  }

  onPanel() {
    return this.previewing ? this.working : this.applied;
  }

  get showing() {
    return this.previewing || this.deps.isStudioMode();
  }

  _history(dashboard) {
    const out = {};
    for (const binding of bound(dashboard, true)) out[binding] = this.history.last(binding, 600);
    return out;
  }

  panelFeed() {
    const source = this.deps.source();
    if (!source) return null;
    const dashboard = this.onPanel();
    const wanted = new Set(bound(dashboard));
    return {
      ...source,
      // Only what this design reads, not the whole catalogue every second.
      sensors: source.sensors.filter((s) => wanted.has(`sensor:${s.key}`)),
      history: this._history(dashboard),
    };
  }

  studioFeed() {
    const source = this.deps.source();
    return source ? { ...source, history: this._history(this.working) } : null;
  }

  /** Call once per sensor reading, whether or not the Studio is open. */
  tick() {
    const source = this.deps.source();
    if (!source) return;
    this.history.sample([...bound(this.applied, true), ...bound(this.working, true)], source);
    const panel = this.deps.panel();
    if (panel && this.showing) panel.send('studio:data', this.panelFeed());
    const studio = this.deps.studio();
    if (studio && studio.isVisible()) studio.webContents.send('studio:feed', this.studioFeed());
  }

  /** Everything the panel page needs after loading. */
  panelState() {
    const dashboard = this.onPanel();
    this.panelAssets = new Set(Object.keys((dashboard && dashboard.assets) || {}));
    return { dashboard, feed: this.panelFeed() };
  }

  /** Update an already loaded panel page, sending only images it lacks. */
  pushToPanel() {
    const panel = this.deps.panel();
    const dashboard = this.onPanel();
    if (!panel || !dashboard) return;
    const assets = {};
    for (const [id, asset] of Object.entries(dashboard.assets)) {
      if (!this.panelAssets.has(id)) assets[id] = asset;
    }
    this.panelAssets = new Set(Object.keys(dashboard.assets));
    panel.send('studio:dashboard', {
      dashboard: { ...dashboard, assets },
      feed: this.panelFeed(),
    });
  }

  setLive(on) {
    const next = !!on && !!this.working;
    if (next === this.live) return this.live;
    this.live = next;
    clearTimeout(this.liveTimer);
    this.liveTimer = null;
    this.deps.reload();
    const studio = this.deps.studio();
    if (studio) studio.webContents.send('studio:live', next);
    return this.live;
  }

  _setWorking(dashboard) {
    this.working = dashboard;
    if (this.live && !this.liveTimer) {
      this.liveTimer = setTimeout(() => {
        this.liveTimer = null;
        if (this.live) this.pushToPanel();
      }, LIVE_MS);
    }
  }

  /** Check what came from the window and give images back their bytes. */
  _accept(input) {
    if (!input || !Array.isArray(input.layers)) throw new Error('not a dashboard');
    const assets = {};
    for (const layer of input.layers) {
      const id = layer && layer.props && layer.props.asset;
      if (!id) continue;
      const meta = (input.assets && input.assets[id]) || {};
      // Normally already stored; bytes still carried inline are kept too.
      const data = this.store._readAsset(id) || meta.data;
      if (data) assets[id] = { name: meta.name, width: meta.width || 1, height: meta.height || 1, data };
    }
    const result = M.validate({ ...input, assets });
    if (!result.ok) throw new Error(result.errors.join('; '));
    return result.dashboard;
  }

  _opened(dashboard, extra = {}) {
    this.store.openId = dashboard.id;
    this._setWorking(dashboard);
    return {
      dashboard,
      list: this.store.list(),
      status: this.store.status(dashboard),
      live: this.live,
      ...extra,
    };
  }

  /** The dashboard to show when the Studio starts, creating one if needed. */
  open(id) {
    const wanted = id || this.store.openId;
    let dashboard = wanted ? this.store.load(wanted) : null;
    if (!dashboard) {
      const first = this.store.list()[0];
      dashboard = first ? this.store.load(first.id) : null;
    }
    return this._opened(dashboard || this.store.create(M.createDashboard('My dashboard')));
  }

  create(input) {
    const dashboard = input ? this._accept(input) : M.createDashboard('My dashboard');
    return this._opened(this.store.create(dashboard));
  }

  draft(input) {
    const dashboard = this._accept(input);
    // A late message for a deleted dashboard must not become the working copy.
    if (!this.store.draft(dashboard)) return null;
    this._setWorking(dashboard);
    return { status: this.store.status(dashboard), list: this.store.list() };
  }

  save(input) {
    const dashboard = this._accept(input);
    this.store.save(dashboard);
    return this._opened(dashboard);
  }

  duplicate(id) {
    const copy = this.store.duplicate(id);
    return copy ? this._opened(copy) : null;
  }

  delete(id) {
    this.store.delete(id);
    this.working = null;
    return this.open();
  }

  revert(id, to) {
    const dashboard = this.store.revert(id, to);
    return dashboard ? this._opened(dashboard) : null;
  }

  async apply(input) {
    const dashboard = this._accept(input);
    this.store.draft(dashboard);
    this.applied = this.store.apply(dashboard);
    this._setWorking(dashboard);
    await this.deps.showOnPanel();
    this.pushToPanel();
    return { status: this.store.status(dashboard), list: this.store.list() };
  }

  /** Register the Studio and panel channels. */
  register({ ipcMain, dialog }) {
    const handle = (channel, fn) =>
      ipcMain.handle(channel, async (event, ...args) => {
        try {
          return await fn(...args);
        } catch (err) {
          this.deps.log(`${channel}: ${err.message}`);
          return { error: err.message };
        }
      });

    handle('panel:dashboard', () => this.panelState());
    handle('studio:feed', () => this.studioFeed());
    handle('dash:open', (id) => this.open(id));
    handle('dash:create', (input) => this.create(input));
    handle('dash:draft', (input) => this.draft(input));
    handle('dash:save', (input) => this.save(input));
    handle('dash:duplicate', (id) => this.duplicate(id));
    handle('dash:delete', (id) => this.delete(id));
    handle('dash:revert', (id, to) => this.revert(id, to));
    handle('dash:apply', (input) => this.apply(input));
    handle('dash:live', (on) => this.setLive(on));
    handle('dash:addAsset', (asset) => this.store.addAsset(asset));

    // Paths come only from the system dialogs, never from the window.
    const filters = [{ name: 'AIO LCD dashboard', extensions: [EXTENSION] }];
    handle('dash:export', async (input) => {
      const dashboard = this._accept(input);
      const safe = dashboard.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'dashboard';
      const picked = await dialog.showSaveDialog(this.deps.studio(), {
        title: 'Export dashboard', defaultPath: `${safe}.${EXTENSION}`, filters,
      });
      if (picked.canceled || !picked.filePath) return null;
      fs.writeFileSync(picked.filePath, pack(dashboard, this.deps.version));
      return { file: path.basename(picked.filePath) };
    });
    handle('dash:import', async () => {
      const picked = await dialog.showOpenDialog(this.deps.studio(), {
        title: 'Import dashboard', properties: ['openFile'], filters,
      });
      if (picked.canceled || !picked.filePaths.length) return null;
      return this.importFile(picked.filePaths[0]);
    });
  }

  importFile(file) {
    const result = readPackage(file);
    if (!result.ok) return { error: result.error };
    return this._opened(this.store.create(result.dashboard), { warnings: result.warnings });
  }

  close() {
    clearTimeout(this.liveTimer);
    this.store.flush();
  }
}

module.exports = { DashboardService, PANEL_PAGE };
