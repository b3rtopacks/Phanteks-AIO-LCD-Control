'use strict';
/*
 * The page the LCD shows in Studio mode. It paints the dashboard with the same
 * renderer as the editor and nothing else: there is no editor code here.
 *
 * The app captures a frame only when the page changes, and the renderer touches
 * only what changed, so a static design is sent once.
 */

(function () {
  const STALE_AFTER_MS = 5000;
  const stage = document.getElementById('stage');
  let dashboard = null;
  let feed = null;
  let lastFeedAt = 0;
  /** Images by id. Updates carry only new ones; unused ones are dropped. */
  let assets = {};

  const history = {
    last: (binding, count) => ((feed && feed.history && feed.history[binding]) || []).slice(-count),
  };

  function paint() {
    document.getElementById('empty').hidden = !!dashboard;
    stage.hidden = !dashboard;
    if (!dashboard) return;
    stage.classList.toggle('stale', lastFeedAt > 0 && Date.now() - lastFeedAt > STALE_AFTER_MS);
    window.DashboardRender.render(stage, dashboard, { feed, history });
  }

  function take(state) {
    if (!state) return;
    if (state.dashboard) {
      const kept = {};
      for (const layer of state.dashboard.layers) {
        const id = layer.props.asset;
        const asset = id && (state.dashboard.assets[id] || assets[id]);
        if (asset) kept[id] = asset;
      }
      assets = kept;
      dashboard = { ...state.dashboard, assets };
    }
    if (state.feed) {
      feed = state.feed;
      lastFeedAt = Date.now();
    }
    paint();
  }

  window.aio.onDashboard(take);
  window.aio.onStudioData((next) => take({ feed: next }));
  window.aio.getDashboard().then(take);
  // For clocks; nothing is touched when nothing differs.
  setInterval(paint, 1000);
})();
