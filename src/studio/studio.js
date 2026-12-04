'use strict';
/*
 * Dashboard Studio: the editor around the shared model and renderer.
 *
 * State is one dashboard value plus the selected id. Every change goes through
 * the model and then commit(), which repaints.
 */

(function () {
  const M = window.DashboardModel;
  const D = window.DashboardData;
  /** The app, when there is one. Without it the editor works but stores nothing. */
  const app = window.studioBridge && window.studioBridge.open ? window.studioBridge : null;
  const el = (id) => document.getElementById(id);
  const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3];
  const HANDLES = [
    [-1, -1, 'nwse'], [0, -1, 'ns'], [1, -1, 'nesw'], [1, 0, 'ew'],
    [1, 1, 'nwse'], [0, 1, 'ns'], [-1, 1, 'nesw'], [-1, 0, 'ew'],
  ];

  const state = {
    dashboard: M.createDashboard('My dashboard'),
    selected: null,
    zoom: 1,
    fit: true,
  };
  /** Which element the property panel was last built for. */
  let propsFor;
  /** Which property sections are open; remembered across selections. */
  const openSections = new Set(['Layout', 'Data']);

  /** Latest sensor reading from the app; null until one arrives. */
  let feed = null;
  const history = new D.History();
  /** The app keeps history while the Studio is closed; use that when it sends it. */
  const appHistory = {
    last: (binding, count) => ((feed.history && feed.history[binding]) || []).slice(-count),
  };

  const selectedLayer = () => M.find(state.dashboard, state.selected);

  function commit(dashboard, selected = state.selected) {
    state.dashboard = dashboard;
    state.selected = M.find(dashboard, selected) ? selected : null;
    paint();
  }

  const change = (patch) => commit(M.updateLayer(state.dashboard, state.selected, patch));

  function paintStage() {
    window.DashboardRender.render(el('stage'), state.dashboard, {
      feed,
      history: feed && feed.history ? appHistory : history,
    });
  }

  /** One sensor reading from the app: redraw what shows live data. */
  function setFeed(next) {
    feed = next;
    history.sample(
      state.dashboard.layers.filter((l) => l.type === 'graph').map((l) => l.props.sensor),
      feed
    );
    paintStage();
    for (const select of el('props').querySelectorAll('select[data-binding]')) fillBinding(select);
    paintMissing();
  }

  /** Elements pinned to a sensor this PC does not have, e.g. after an import. */
  function paintMissing() {
    const known = new Set(((feed && feed.sensors) || []).map((s) => `sensor:${s.key}`));
    // With no sensors at all the monitor is off; that is not a reason to reassign.
    const lost = known.size
      ? state.dashboard.layers.filter(
          (l) => (l.props.sensor || '').startsWith('sensor:') && !known.has(l.props.sensor))
      : [];
    el('missing').hidden = !lost.length;
    const signature = lost.map((l) => `${l.id}:${l.name}`).join('|');
    if (el('missing-list').dataset.signature === signature) return;
    el('missing-list').dataset.signature = signature;
    el('missing-list').replaceChildren(...lost.map((l) =>
      actionButton(l.name, () => {
        openSections.add('Data');
        propsFor = undefined;
        commit(state.dashboard, l.id);
      })));
  }

  function paint() {
    paintStage();
    paintSelection();
    paintLayers();
    paintProps();
    paintMissing();
    sync();
    if (document.activeElement !== el('dash-name')) el('dash-name').value = state.dashboard.name;
    const l = selectedLayer();
    el('status').textContent = l
      ? `${l.name} · ${l.x}, ${l.y} · ${l.width} × ${l.height}`
      : '1480 × 720';
  }

  /* ---------- zoom ---------- */

  function setZoom(zoom) {
    state.zoom = zoom;
    const { width, height } = state.dashboard.canvas;
    el('board').style.width = `${width * zoom}px`;
    el('board').style.height = `${height * zoom}px`;
    el('stage').style.transform = `scale(${zoom})`;
    el('zoom-out').value = `${Math.round(zoom * 100)}%`;
    paintSelection();
  }

  function fit() {
    state.fit = true;
    const box = el('viewport');
    const { width, height } = state.dashboard.canvas;
    setZoom(Math.max(0.1, Math.min((box.clientWidth - 48) / width, (box.clientHeight - 48) / height)));
  }

  function step(direction) {
    state.fit = false;
    const next = direction > 0
      ? ZOOMS.find((z) => z > state.zoom + 0.001)
      : [...ZOOMS].reverse().find((z) => z < state.zoom - 0.001);
    if (next) setZoom(next);
  }

  /* ---------- selection and dragging ---------- */

  function paintSelection() {
    const chrome = el('chrome');
    const layer = selectedLayer();
    if (!layer || !layer.visible) {
      chrome.replaceChildren();
      return;
    }
    const z = state.zoom;
    const box = document.createElement('div');
    box.className = layer.locked ? 'selection locked' : 'selection';
    Object.assign(box.style, {
      left: `${layer.x * z}px`,
      top: `${layer.y * z}px`,
      width: `${layer.width * z}px`,
      height: `${layer.height * z}px`,
      transform: `rotate(${layer.rotation}deg)`,
    });
    if (!layer.locked) {
      for (const [hx, hy, cursor] of HANDLES) {
        const handle = document.createElement('div');
        handle.className = 'handle';
        handle.dataset.hx = hx;
        handle.dataset.hy = hy;
        handle.style.left = `${(hx + 1) * 50}%`;
        handle.style.top = `${(hy + 1) * 50}%`;
        handle.style.cursor = `${cursor}-resize`;
        box.appendChild(handle);
      }
    }
    chrome.replaceChildren(box);
  }

  /** Follow the pointer, reporting travel in panel pixels since it went down. */
  function drag(event, apply) {
    const start = { x: event.clientX, y: event.clientY };
    let moved = false;
    const move = (e) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      // A click that wobbles a pixel must not shift the element.
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      apply(dx / state.zoom, dy / state.zoom);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  el('viewport').addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || document.body.classList.contains('preview')) return;
    if (document.activeElement) document.activeElement.blur();
    event.preventDefault();

    const handle = event.target.closest('.handle');
    if (handle) {
      const from = { ...selectedLayer() };
      const hx = Number(handle.dataset.hx);
      const hy = Number(handle.dataset.hy);
      drag(event, (dx, dy) => change(M.resizeFrame(from, hx, hy, dx, dy)));
      return;
    }

    const node = event.target.closest('[data-layer]');
    commit(state.dashboard, node ? node.dataset.layer : null);
    const layer = selectedLayer();
    if (!layer || layer.locked) return;
    drag(event, (dx, dy) =>
      change({ x: Math.round(layer.x + dx), y: Math.round(layer.y + dy) })
    );
  });

  /* ---------- layers ---------- */

  function iconButton(text, title, onClick, off = false) {
    const b = document.createElement('button');
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    if (off) b.className = 'off';
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function rename(row, layer) {
    const input = document.createElement('input');
    input.value = layer.name;
    input.maxLength = 60;
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      // The list refuses to rebuild while this box has focus.
      input.blur();
      propsFor = undefined;
      commit(keep ? M.updateLayer(state.dashboard, layer.id, { name: input.value }) : state.dashboard);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    row.querySelector('.label').replaceWith(input);
    row.draggable = false;
    input.select();
  }

  function paintLayers() {
    const list = el('layers');
    // Rebuilding under an open rename box would throw the typing away.
    if (list.querySelector('input') && list.contains(document.activeElement)) return;
    const { layers } = state.dashboard;
    el('layers-empty').hidden = layers.length > 0;

    const rows = layers.map((layer, index) => {
      const row = document.createElement('li');
      row.dataset.id = layer.id;
      row.draggable = true;
      if (layer.id === state.selected) row.className = 'selected';

      const update = (patch) => commit(M.updateLayer(state.dashboard, layer.id, patch));
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = layer.name;
      label.title = 'Double-click to rename';

      row.append(
        iconButton('👁', layer.visible ? 'Hide' : 'Show',
          () => update({ visible: !layer.visible }), !layer.visible),
        iconButton('🔒', layer.locked ? 'Unlock' : 'Lock',
          () => update({ locked: !layer.locked }), !layer.locked),
        label,
        iconButton('▲', 'Bring forward',
          () => commit(M.moveLayer(state.dashboard, layer.id, index + 1))),
        iconButton('▼', 'Send backward',
          () => commit(M.moveLayer(state.dashboard, layer.id, index - 1))),
        iconButton('⧉', 'Duplicate', () => duplicate(layer.id)),
        iconButton('✕', 'Delete', () => commit(M.removeLayer(state.dashboard, layer.id)))
      );

      // The list is rebuilt on selection, so a native dblclick would never see
      // both clicks land on the same node; the click count survives it.
      row.addEventListener('click', (e) => {
        const onName = e.target.classList.contains('label');
        commit(state.dashboard, layer.id);
        if (e.detail === 2 && onName) {
          rename(list.querySelector(`li[data-id="${layer.id}"]`), layer);
        }
      });
      row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/layer', layer.id));
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drop');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData('text/layer');
        if (id) commit(M.moveLayer(state.dashboard, id, index), id);
      });
      return row;
    });
    list.replaceChildren(...rows.reverse());
  }

  function duplicate(id) {
    const result = M.duplicateLayer(state.dashboard, id);
    if (result.id) commit(result.dashboard, result.id);
  }

  /* ---------- properties ---------- */

  const reading = (r) => {
    const shown = D.format(r, r.unit === 'V' ? 3 : 1, feed && feed.units);
    return shown.value === '--' ? '—' : `${shown.value} ${shown.unit}`.trim();
  };

  /** The sensor list, each with its current value. Safe to call while open. */
  function fillBinding(select) {
    const chosen = select.dataset.chosen;
    const groups = [[
      'Follows the Readouts tab',
      Object.keys(D.SLOTS).map((id) => {
        const value = `slot:${id}`;
        return [value, `${reading(D.resolve(value, feed))} · ${D.SLOTS[id].label}`];
      }),
    ]];
    const hardware = new Map();
    for (const s of (feed && feed.sensors) || []) {
      const name = s.hardwareName || 'Other';
      if (!hardware.has(name)) hardware.set(name, []);
      hardware.get(name).push([
        `sensor:${s.key}`,
        `${reading(D.resolve(`sensor:${s.key}`, feed))} · ${s.name} (${s.type})`,
      ]);
    }
    groups.push(...hardware);
    const known = groups.some(([, list]) => list.some(([value]) => value === chosen));
    if (chosen && !known) groups.unshift(['Unavailable', [[chosen, chosen.replace(/^sensor:/, '')]]]);

    const signature = groups.flatMap(([, list]) => list.map(([value]) => value)).join('|');
    if (select.dataset.signature !== signature) {
      select.dataset.signature = signature;
      select.replaceChildren(...groups.map(([name, list]) => {
        const group = document.createElement('optgroup');
        group.label = name;
        group.append(...list.map(([value, text]) => new Option(text, value)));
        return group;
      }));
    } else {
      const text = new Map(groups.flatMap(([, list]) => list));
      for (const option of select.options) option.textContent = text.get(option.value);
    }
    select.value = chosen;
  }

  const NAMES = {
    round: 'Rounded', flat: 'Flat', solid: 'Solid', gradient: 'Gradient',
    temperature: 'By threshold', horizontal: 'Horizontal', vertical: 'Vertical',
    left: 'Left', center: 'Centre', right: 'Right', contain: 'Contain', cover: 'Fill (crop)', stretch: 'Stretch', fit: 'Fit (never enlarge)',
    app: 'App setting', time: 'Time', 'time-seconds': 'Time with seconds', date: 'Date',
    weekday: 'Weekday', 'date-long': 'Long date',
  };

  function control(tag, type) {
    const node = document.createElement(tag);
    if (type) node.type = type;
    return node;
  }

  function field(key, spec, value, onInput) {
    const row = document.createElement(spec.kind === 'color' || spec.slider ? 'div' : 'label');
    row.className = 'field';
    const label = document.createElement('span');
    label.textContent = spec.label;
    row.append(label);

    let input;
    if (spec.kind === 'choice') {
      input = control('select');
      input.append(...spec.options.map((o) => new Option(NAMES[o] || o, o)));
    } else if (spec.kind === 'binding') {
      input = control('select');
      input.dataset.binding = '';
      input.dataset.chosen = value;
      fillBinding(input);
    } else if (spec.kind === 'text') {
      input = control('textarea');
    } else if (spec.kind === 'boolean') {
      input = control('input', 'checkbox');
      input.checked = value;
    } else {
      input = control('input', spec.kind);
      if (spec.kind === 'number') {
        input.min = spec.min;
        input.max = spec.max;
        input.step = spec.step;
      }
    }
    input.dataset.key = key;
    input.setAttribute('aria-label', spec.label);
    if (spec.kind !== 'boolean') input.value = value;

    // A second control for the same value: a slider, or a typed HEX colour.
    let companion = null;
    if (spec.slider) {
      companion = control('input', 'range');
      companion.min = spec.min;
      companion.max = spec.max;
      companion.step = spec.step;
      companion.value = value;
      companion.dataset.for = key;
      companion.setAttribute('aria-label', `${spec.label} slider`);
      companion.addEventListener('input', () => {
        input.value = companion.value;
        onInput(companion.value);
      });
      input.className = 'short';
    } else if (spec.kind === 'color') {
      companion = control('input', 'text');
      companion.className = 'hex';
      companion.maxLength = 7;
      companion.value = value;
      companion.dataset.for = key;
      companion.setAttribute('aria-label', `${spec.label} HEX`);
      companion.addEventListener('input', () => {
        const typed = companion.value.trim().replace(/^#?/, '#');
        if (!/^#[0-9a-f]{6}$/i.test(typed)) return;
        input.value = typed.toLowerCase();
        onInput(typed);
      });
      companion.addEventListener('blur', () => paintProps());
      input.className = 'swatch';
    }

    input.addEventListener('input', () => {
      // Empty or half-typed numbers are left alone until they mean something.
      if (spec.kind === 'number' && input.value === '') return;
      const next = spec.kind === 'boolean' ? input.checked : input.value;
      if (spec.kind === 'binding') input.dataset.chosen = next;
      if (companion) companion.value = next;
      onInput(next);
    });
    // Leaving a field shows what was actually accepted.
    input.addEventListener('blur', () => paintProps());

    if (spec.slider) row.append(companion, input);
    else if (companion) row.append(input, companion);
    else row.append(input);
    return row;
  }

  function section(name, children) {
    const box = document.createElement('details');
    box.dataset.section = name;
    box.open = openSections.has(name);
    const title = document.createElement('summary');
    title.textContent = name;
    box.append(title, ...children);
    box.addEventListener('toggle', () => {
      if (box.open) openSections.add(name);
      else openSections.delete(name);
    });
    return box;
  }

  function actionButton(text, onClick) {
    const b = document.createElement('button');
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  /** Current value for every control in the panel, by key. */
  function values(layer) {
    if (!layer) return { background: state.dashboard.canvas.background };
    const out = {};
    for (const key of Object.keys(M.FRAME)) out[key] = layer[key];
    for (const [key, v] of Object.entries(layer.props)) out[`props.${key}`] = v;
    return out;
  }

  const shownProps = (layer) =>
    Object.entries(M.TYPES[layer.type].props).filter(([, spec]) =>
      spec.kind !== 'asset' && (!spec.showIf || layer.props[spec.showIf[0]] === spec.showIf[1]));

  function paintProps() {
    const layer = selectedLayer();
    // Changes of element, lock or which controls apply need a rebuild.
    const id = layer
      ? `${layer.id}:${layer.locked}:${shownProps(layer).map(([k]) => k).join()}`
      : null;
    const panel = el('props');

    // Same element: update in place so typing is never interrupted.
    if (id === propsFor) {
      const now = values(layer);
      for (const input of panel.querySelectorAll('[data-key], [data-for]')) {
        if (input === document.activeElement) continue;
        const value = now[input.dataset.key || input.dataset.for];
        if (input.type === 'checkbox') input.checked = value;
        else input.value = value;
      }
      return;
    }
    const focused = panel.contains(document.activeElement)
      ? document.activeElement.dataset.key
      : null;
    propsFor = id;
    el('props-title').textContent = layer ? M.TYPES[layer.type].label : 'Dashboard';

    if (!layer) {
      panel.replaceChildren(
        field('background', { label: 'Background', kind: 'color' },
          state.dashboard.canvas.background,
          (background) => commit({
            ...state.dashboard,
            canvas: { ...state.dashboard.canvas, background },
          }))
      );
      return;
    }

    const frame = document.createElement('div');
    frame.className = 'pair';
    const short = { x: 'X', y: 'Y', width: 'W', height: 'H' };
    for (const [key, label] of Object.entries(short)) {
      frame.append(field(key, { ...M.FRAME[key], label }, layer[key], (v) => change({ [key]: v })));
    }
    const rest = ['rotation', 'opacity'].map((key) =>
      field(key, { ...M.FRAME[key], slider: true,
        ...(key === 'rotation' ? { min: -180, max: 180 } : {}) },
      layer[key], (v) => change({ [key]: v }))
    );

    const sections = new Map();
    for (const [key, spec] of shownProps(layer)) {
      const name = spec.group || 'Style';
      if (!sections.has(name)) sections.set(name, []);
      sections.get(name).push(
        field(`props.${key}`, spec, layer.props[key], (v) => change({ props: { [key]: v } }))
      );
    }

    const { width, height } = state.dashboard.canvas;
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      actionButton('Centre horizontally', () =>
        change({ x: Math.round((width - selectedLayer().width) / 2) })),
      actionButton('Centre vertically', () =>
        change({ y: Math.round((height - selectedLayer().height) / 2) })),
      actionButton('Duplicate', () => duplicate(layer.id)),
      actionButton('Delete', () => commit(M.removeLayer(state.dashboard, layer.id)))
    );
    if (layer.type === 'image') {
      actions.append(
        actionButton('Replace image…', () => pickImage(layer.id)),
        actionButton('Set as background', () =>
          commit(M.setAsBackground(state.dashboard, layer.id)))
      );
    }

    // "Style" holds the properties of simple elements; keep it open for them.
    if (sections.size === 1) openSections.add('Style');
    panel.replaceChildren(
      section('Layout', [frame, ...rest]),
      ...[...sections].map(([name, children]) => section(name, children)),
      actions
    );
    if (layer.locked) {
      for (const input of panel.querySelectorAll('input, select, textarea, button')) {
        input.disabled = true;
      }
    }
    if (focused) {
      const again = panel.querySelector(`[data-key="${focused}"]`);
      if (again) again.focus();
    }
  }

  /* ---------- images ---------- */

  const dataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  /** The original bytes are kept; the picture is decoded only to measure it. */
  async function readImage(file) {
    const data = await dataUrl(file);
    const picture = new Image();
    picture.src = data;
    await picture.decode();
    return { name: file.name, data, width: picture.naturalWidth, height: picture.naturalHeight };
  }

  /** What the file picker is for: a new element, a replacement, or the example. */
  let pending = null;

  function pickImage(purpose) {
    pending = purpose || null;
    el('image-file').value = '';
    el('image-file').click();
  }

  async function takeImage(asset, purpose) {
    if (app) {
      // The app keeps its own copy and names it by content.
      const id = await app.addAsset(asset);
      if (!id || id.error) return false;
      asset = { ...asset, id };
    }
    if (purpose === 'example') {
      const example = window.DashboardExamples.gaugeExample(M, asset);
      if (!example) return false;
      if (app) return show(await app.create(example));
      propsFor = undefined;
      commit(example, null);
      return true;
    }
    if (purpose) {
      const stored = M.addAsset(state.dashboard, asset);
      if (!stored.id) return false;
      // A locked layer's properties are not editable, so this never sees one.
      commit(M.updateLayer(stored.dashboard, purpose, { props: { asset: stored.id } }));
      return true;
    }
    const added = M.addImage(state.dashboard, asset);
    if (added.id) commit(added.dashboard, added.id);
    return !!added.id;
  }

  el('image-file').addEventListener('change', async () => {
    const [file] = el('image-file').files;
    if (!file) return;
    let ok = false;
    try {
      ok = await takeImage(await readImage(file), pending);
    } catch {
      ok = false;
    }
    el('notice').textContent = ok ? '' : `Could not use ${file.name}: PNG, JPG or WebP up to 30 MB.`;
  });

  /* ---------- toolbar ---------- */

  el('add-buttons').append(
    ...M.PRESETS.map((preset) =>
      actionButton(preset.label, () => {
        const result = M.addPreset(state.dashboard, preset.id);
        if (result.id) commit(result.dashboard, result.id);
      })
    ),
    actionButton('Image…', () => pickImage())
  );

  el('btn-example').addEventListener('click', () => {
    if (!app && state.dashboard.layers.length && !window.confirm('Discard this unsaved dashboard?')) {
      return;
    }
    pickImage('example');
  });

  el('dash-name').addEventListener('input', (e) => {
    state.dashboard = { ...state.dashboard, name: e.target.value.slice(0, 60) };
    if (state.dashboard.name.trim()) sync();
  });
  el('dash-name').addEventListener('blur', () => {
    if (!state.dashboard.name.trim()) {
      state.dashboard = { ...state.dashboard, name: 'Untitled dashboard' };
    }
    paint();
  });

  el('btn-new').addEventListener('click', async () => {
    if (app) return show(await app.create());
    if (state.dashboard.layers.length && !window.confirm('Discard this unsaved dashboard?')) return;
    propsFor = undefined;
    commit(M.createDashboard('My dashboard'), null);
  });
  /* ---------- dashboards on disk ---------- */

  /** The dashboard value last handed to the app. */
  let sent = null;

  /** Image bytes stay with the app; only their ids travel with an edit. */
  const outgoing = () => ({
    ...state.dashboard,
    assets: Object.fromEntries(Object.entries(state.dashboard.assets)
      .map(([id, { name, width, height }]) => [id, { name, width, height }])),
  });

  function report(result) {
    const failed = !result || result.error;
    if (result && result.error) el('notice').textContent = result.error;
    return !failed;
  }

  function paintStatus(status, list) {
    const badge = (id, text, attention) => {
      el(id).textContent = text;
      el(id).className = attention ? 'badge attention' : 'badge';
    };
    badge('badge-saved', status.unsaved ? 'Unsaved changes (draft kept)' : 'Saved', status.unsaved);
    badge('badge-lcd', {
      current: 'On the LCD', differs: 'LCD shows an older version', none: 'Not on the LCD',
    }[status.lcd], status.lcd === 'differs');
    el('btn-revert-saved').disabled = !status.unsaved;
    el('btn-revert-lcd').disabled = status.lcd !== 'differs';
    const select = el('dash-list');
    select.replaceChildren(
      ...list.map((d) => new Option(d.applied ? `${d.name}  (LCD)` : d.name, d.id)));
    select.value = state.dashboard.id;
  }

  /** Every change goes to the app at once; it writes the draft shortly after. */
  async function sync() {
    if (!app || !sent || sent === state.dashboard) return;
    sent = state.dashboard;
    const mine = sent;
    const result = await app.draft(outgoing());
    // A newer edit or another dashboard supersedes this answer.
    if (mine === state.dashboard && report(result)) paintStatus(result.status, result.list);
  }

  /** Load what the app opened, created, imported or reverted to. */
  function show(result) {
    if (!report(result)) return false;
    state.dashboard = result.dashboard;
    state.selected = null;
    sent = result.dashboard;
    propsFor = undefined;
    el('live').checked = !!result.live;
    el('notice').textContent = (result.warnings || []).join(' ');
    paint();
    paintStatus(result.status, result.list);
    return true;
  }

  if (app) {
    el('draft-note').textContent = 'Changes are kept automatically as a draft.';
    el('btn-apply').disabled = false;
    el('dash-list').addEventListener('change', async (e) => show(await app.open(e.target.value)));
    el('btn-save').addEventListener('click', async () => {
      if (show(await app.save(outgoing()))) el('notice').textContent = 'Saved.';
    });
    el('btn-duplicate').addEventListener('click', async () =>
      show(await app.duplicate(state.dashboard.id)));
    el('btn-delete').addEventListener('click', async () => {
      if (!window.confirm(`Delete "${state.dashboard.name}"? This cannot be undone.`)) return;
      show(await app.delete(state.dashboard.id));
    });
    const revert = async (to, what) => {
      if (!window.confirm(`Discard your changes and go back to ${what}?`)) return;
      show(await app.revert(state.dashboard.id, to));
    };
    el('btn-revert-saved').addEventListener('click', () => revert('saved', 'the last saved version'));
    el('btn-revert-lcd').addEventListener('click', () => revert('applied', 'what the LCD shows'));
    el('btn-apply').addEventListener('click', async () => {
      const result = await app.apply(outgoing());
      if (!report(result)) return;
      paintStatus(result.status, result.list);
      el('notice').textContent = 'Applied to the LCD.';
    });
    el('live').addEventListener('change', async (e) => {
      e.target.checked = (await app.setLive(e.target.checked)) === true;
    });
    el('btn-import').addEventListener('click', async () => {
      const result = await app.importDashboard();
      if (result) show(result);
    });
    el('btn-export').addEventListener('click', async () => {
      const result = await app.exportDashboard(outgoing());
      if (result && report(result)) el('notice').textContent = `Exported ${result.file}.`;
    });
    // The app can end live preview itself, e.g. when this window is closed.
    app.onLive((on) => { el('live').checked = on; });
  } else {
    el('manage').querySelectorAll('button, select, input').forEach((c) => { c.disabled = true; });
  }

  el('btn-zoom-in').addEventListener('click', () => step(1));
  el('btn-zoom-out').addEventListener('click', () => step(-1));
  el('btn-fit').addEventListener('click', fit);
  el('btn-actual').addEventListener('click', () => {
    state.fit = false;
    setZoom(1);
  });
  el('btn-preview').addEventListener('click', () => {
    const on = document.body.classList.toggle('preview');
    el('btn-preview').setAttribute('aria-pressed', String(on));
  });

  new ResizeObserver(() => {
    if (state.fit) fit();
  }).observe(el('viewport'));

  paint();
  fit();

  if (app) app.open().then(show);

  // The app already polls once a second; the Studio only listens to that.
  if (window.studioBridge) {
    window.studioBridge.onFeed(setFeed);
    window.studioBridge.getFeed().then((first) => first && !feed && setFeed(first));
  }
  // Clocks must tick even with no sensor feed. Unchanged layers are not redrawn.
  setInterval(paintStage, 1000);

  /** For the UI test. */
  window.studio = {
    setFeed,
    get dashboard() { return state.dashboard; },
    get selected() { return state.selected; },
    get zoom() { return state.zoom; },
  };
})();
