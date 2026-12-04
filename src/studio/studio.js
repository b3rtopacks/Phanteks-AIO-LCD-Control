'use strict';
/*
 * Dashboard Studio: the editor around the shared model and renderer.
 *
 * State is one dashboard value plus the selected id. Every change goes through
 * the model and then commit(), which repaints.
 */

(function () {
  const M = window.DashboardModel;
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

  const selectedLayer = () => M.find(state.dashboard, state.selected);

  function commit(dashboard, selected = state.selected) {
    state.dashboard = dashboard;
    state.selected = M.find(dashboard, selected) ? selected : null;
    paint();
  }

  const change = (patch) => commit(M.updateLayer(state.dashboard, state.selected, patch));

  function paint() {
    window.DashboardRender.render(el('stage'), state.dashboard);
    paintSelection();
    paintLayers();
    paintProps();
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

  function field(key, spec, value, onInput) {
    const row = document.createElement('label');
    row.className = 'field';
    const label = document.createElement('span');
    label.textContent = spec.label;
    let input;
    if (spec.kind === 'choice') {
      input = document.createElement('select');
      input.append(...spec.options.map((o) => new Option(o, o)));
    } else if (spec.kind === 'text') {
      input = document.createElement('textarea');
    } else {
      input = document.createElement('input');
      input.type = spec.kind;
      if (spec.kind === 'number') {
        input.min = spec.min;
        input.max = spec.max;
        input.step = spec.step;
      }
    }
    input.dataset.key = key;
    input.value = value;
    input.addEventListener('input', () => {
      // Empty or half-typed numbers are left alone until they mean something.
      if (spec.kind === 'number' && input.value === '') return;
      onInput(input.value);
    });
    // Leaving a field shows what was actually accepted.
    input.addEventListener('blur', () => paintProps());
    row.append(label, input);
    return row;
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

  function paintProps() {
    const layer = selectedLayer();
    const id = layer ? `${layer.id}:${layer.locked}` : null;
    const panel = el('props');

    // Same element: update in place so typing is never interrupted.
    if (id === propsFor) {
      const now = values(layer);
      for (const input of panel.querySelectorAll('[data-key]')) {
        if (input !== document.activeElement) input.value = now[input.dataset.key];
      }
      return;
    }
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
      field(key, M.FRAME[key], layer[key], (v) => change({ [key]: v }))
    );

    const heading = document.createElement('h2');
    heading.textContent = 'Style';
    const props = Object.entries(M.TYPES[layer.type].props).map(([key, spec]) =>
      field(`props.${key}`, spec, layer.props[key], (v) => change({ props: { [key]: v } }))
    );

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

    panel.replaceChildren(frame, ...rest, heading, ...props, actions);
    if (layer.locked) {
      for (const control of panel.querySelectorAll('input, select, textarea, button')) {
        control.disabled = true;
      }
    }
  }

  /* ---------- toolbar ---------- */

  el('add-buttons').append(
    ...Object.entries(M.TYPES).map(([type, spec]) =>
      actionButton(spec.label, () => {
        const result = M.addLayer(state.dashboard, type);
        if (result.id) commit(result.dashboard, result.id);
      })
    )
  );

  el('dash-name').addEventListener('input', (e) => {
    state.dashboard = { ...state.dashboard, name: e.target.value.slice(0, 60) };
  });
  el('dash-name').addEventListener('blur', () => {
    if (!state.dashboard.name.trim()) {
      state.dashboard = { ...state.dashboard, name: 'Untitled dashboard' };
    }
    paint();
  });

  el('btn-new').addEventListener('click', () => {
    if (state.dashboard.layers.length && !window.confirm('Discard this unsaved dashboard?')) return;
    propsFor = undefined;
    commit(M.createDashboard('My dashboard'), null);
  });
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

  /** Read-only view for the UI test. */
  window.studio = {
    get dashboard() { return state.dashboard; },
    get selected() { return state.selected; },
    get zoom() { return state.zoom; },
  };
})();
