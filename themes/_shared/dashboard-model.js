'use strict';
/*
 * Dashboard Studio data model.
 *
 * Shared by the editor, the renderer and the tests, so it is plain script with
 * no DOM and no Node: it attaches to window.DashboardModel in a page and is
 * require()-able from Node.
 *
 * Every operation returns a new dashboard and leaves its input alone, which is
 * what will let undo be a list of past values.
 *
 * Coordinates are panel pixels. `layers` is back-to-front: index 0 is painted
 * first. x/y is the top-left of the unrotated box; rotation is about its centre.
 */

(function (root) {
  const SCHEMA_VERSION = 1;
  const CANVAS = { width: 1480, height: 720 };
  const MIN_SIZE = 8;
  const MAX_LAYERS = 200;
  const LIMIT = 4000; // furthest a box may sit or stretch, either way

  const FONTS = ['Segoe UI', 'Bahnschrift', 'Arial', 'Georgia', 'Consolas', 'Impact'];

  const color = (label, value) => ({ label, kind: 'color', value });
  const number = (label, value, min, max, step = 1) =>
    ({ label, kind: 'number', value, min, max, step });
  const choice = (label, value, options) => ({ label, kind: 'choice', value, options });

  /**
   * One entry per element type. The property list is the single source for
   * defaults, validation and the controls the editor shows, so a new property
   * or type is added here and nowhere else (apart from how it is painted).
   */
  const TYPES = {
    rect: {
      label: 'Rectangle',
      width: 320,
      height: 200,
      props: {
        fill: color('Fill', '#004c54'),
        radius: number('Corner radius', 16, 0, 720),
        strokeColor: color('Border colour', '#a5acaf'),
        strokeWidth: number('Border width', 0, 0, 100),
      },
    },
    ellipse: {
      label: 'Ellipse',
      width: 240,
      height: 240,
      props: {
        fill: color('Fill', '#00b5b8'),
        strokeColor: color('Border colour', '#a5acaf'),
        strokeWidth: number('Border width', 0, 0, 100),
      },
    },
    text: {
      label: 'Text',
      width: 420,
      height: 110,
      props: {
        text: { label: 'Text', kind: 'text', value: 'Text' },
        fontFamily: choice('Font', 'Segoe UI', FONTS),
        fontSize: number('Size', 72, 6, 720),
        fontWeight: choice('Weight', '600', ['300', '400', '600', '700', '900']),
        align: choice('Align', 'center', ['left', 'center', 'right']),
        color: color('Colour', '#ffffff'),
        letterSpacing: number('Letter spacing', 0, -20, 100, 0.5),
      },
    },
  };

  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

  /** A value fit for the property, or the fallback. */
  function coerce(spec, value, fallback = spec.value) {
    if (spec.kind === 'number') {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      return Number.isFinite(n) ? clamp(n, spec.min, spec.max) : fallback;
    }
    if (spec.kind === 'color') return isColor(value) ? value.toLowerCase() : fallback;
    if (spec.kind === 'choice') return spec.options.includes(value) ? value : fallback;
    return typeof value === 'string' ? value.slice(0, 500) : fallback;
  }

  const FRAME = {
    x: number('X', 0, -LIMIT, LIMIT),
    y: number('Y', 0, -LIMIT, LIMIT),
    width: number('Width', 100, MIN_SIZE, LIMIT),
    height: number('Height', 100, MIN_SIZE, LIMIT),
    rotation: number('Rotation', 0, -360, 360),
    opacity: number('Opacity', 1, 0, 1, 0.05),
  };

  const cleanName = (name, fallback) =>
    (typeof name === 'string' && name.trim().slice(0, 60)) || fallback;

  let counter = 0;
  const newId = (prefix) =>
    `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;

  function createDashboard(name = 'Untitled dashboard') {
    return {
      schemaVersion: SCHEMA_VERSION,
      id: newId('dash'),
      name: cleanName(name, 'Untitled dashboard'),
      canvas: { ...CANVAS, background: '#07090d' },
      layers: [],
    };
  }

  /** A complete, in-range layer built from whatever was supplied. */
  function normaliseLayer(input) {
    const type = TYPES[input.type];
    const layer = {
      id: typeof input.id === 'string' && input.id ? input.id : newId('layer'),
      type: input.type,
      name: cleanName(input.name, type.label),
      visible: input.visible !== false,
      locked: input.locked === true,
    };
    for (const [key, spec] of Object.entries(FRAME)) {
      const fallback = key === 'width' ? type.width : key === 'height' ? type.height : spec.value;
      layer[key] = coerce(spec, input[key], fallback);
    }
    layer.props = {};
    const props = isObject(input.props) ? input.props : {};
    for (const [key, spec] of Object.entries(type.props)) {
      layer.props[key] = coerce(spec, props[key]);
    }
    return layer;
  }

  /**
   * Check something loaded from outside.
   *
   * Structural problems are refused; an individual bad or missing property
   * falls back to its default, so one damaged value does not lose a design.
   * @returns {{ok:true, dashboard:object} | {ok:false, errors:string[]}}
   */
  function validate(data) {
    if (!isObject(data)) return { ok: false, errors: ['not a dashboard object'] };
    if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1) {
      return { ok: false, errors: ['missing schemaVersion'] };
    }
    if (data.schemaVersion > SCHEMA_VERSION) {
      return {
        ok: false,
        errors: [`schema ${data.schemaVersion} is newer than this app understands`],
      };
    }
    if (!Array.isArray(data.layers)) return { ok: false, errors: ['layers must be a list'] };
    if (data.layers.length > MAX_LAYERS) return { ok: false, errors: ['too many layers'] };

    const errors = [];
    const ids = new Set();
    data.layers.forEach((layer, i) => {
      if (!isObject(layer)) errors.push(`layer ${i} is not an object`);
      else if (!Object.hasOwn(TYPES, layer.type)) {
        errors.push(`layer ${i} has unknown type ${String(layer.type)}`);
      } else if (typeof layer.id !== 'string' || !layer.id) errors.push(`layer ${i} has no id`);
      else if (ids.has(layer.id)) errors.push(`layer ${i} repeats id ${layer.id}`);
      else ids.add(layer.id);
    });
    if (errors.length) return { ok: false, errors };

    const base = createDashboard(data.name);
    const canvas = isObject(data.canvas) ? data.canvas : {};
    return {
      ok: true,
      dashboard: {
        ...base,
        id: typeof data.id === 'string' && data.id ? data.id : base.id,
        canvas: {
          ...CANVAS,
          background: isColor(canvas.background) ? canvas.background : base.canvas.background,
        },
        layers: data.layers.map(normaliseLayer),
      },
    };
  }

  const find = (dashboard, id) => dashboard.layers.find((l) => l.id === id) || null;
  const withLayers = (dashboard, layers) => ({ ...dashboard, layers });

  /** Add on top, centred unless a position is given. */
  function addLayer(dashboard, type, overrides = {}) {
    if (!Object.hasOwn(TYPES, type) || dashboard.layers.length >= MAX_LAYERS) {
      return { dashboard, id: null };
    }
    const spec = TYPES[type];
    const sameType = dashboard.layers.filter((l) => l.type === type).length;
    const width = overrides.width ?? spec.width;
    const height = overrides.height ?? spec.height;
    const layer = normaliseLayer({
      name: sameType ? `${spec.label} ${sameType + 1}` : spec.label,
      x: Math.round((CANVAS.width - width) / 2),
      y: Math.round((CANVAS.height - height) / 2),
      ...overrides,
      id: newId('layer'),
      type,
    });
    return { dashboard: withLayers(dashboard, [...dashboard.layers, layer]), id: layer.id };
  }

  /** Patch name, visibility, lock, frame values and/or `props`. */
  function updateLayer(dashboard, id, patch) {
    return withLayers(
      dashboard,
      dashboard.layers.map((layer) => {
        if (layer.id !== id) return layer;
        const next = { ...layer, props: { ...layer.props } };
        if ('name' in patch) next.name = cleanName(patch.name, layer.name);
        if ('visible' in patch) next.visible = !!patch.visible;
        if ('locked' in patch) next.locked = !!patch.locked;
        for (const [key, spec] of Object.entries(FRAME)) {
          if (key in patch) next[key] = coerce(spec, patch[key], layer[key]);
        }
        for (const [key, value] of Object.entries(patch.props || {})) {
          const spec = TYPES[layer.type].props[key];
          if (spec) next.props[key] = coerce(spec, value, layer.props[key]);
        }
        return next;
      })
    );
  }

  const removeLayer = (dashboard, id) =>
    withLayers(dashboard, dashboard.layers.filter((l) => l.id !== id));

  /** A copy directly above the original, offset so it can be seen. */
  function duplicateLayer(dashboard, id) {
    const index = dashboard.layers.findIndex((l) => l.id === id);
    if (index < 0 || dashboard.layers.length >= MAX_LAYERS) return { dashboard, id: null };
    const source = dashboard.layers[index];
    const copy = normaliseLayer({
      ...source,
      id: newId('layer'),
      name: `${source.name} copy`,
      x: source.x + 24,
      y: source.y + 24,
      locked: false,
    });
    const layers = [...dashboard.layers];
    layers.splice(index + 1, 0, copy);
    return { dashboard: withLayers(dashboard, layers), id: copy.id };
  }

  /** Move to a back-to-front index, clamped to the list. */
  function moveLayer(dashboard, id, toIndex) {
    const from = dashboard.layers.findIndex((l) => l.id === id);
    if (from < 0 || !Number.isInteger(toIndex)) return dashboard;
    const layers = [...dashboard.layers];
    const [layer] = layers.splice(from, 1);
    layers.splice(clamp(toIndex, 0, layers.length), 0, layer);
    return withLayers(dashboard, layers);
  }

  /**
   * The box that results from dragging a resize handle.
   *
   * hx/hy say which handle: -1 left/top, 0 neither, 1 right/bottom. dx/dy are
   * the pointer's travel in panel pixels. The opposite edge or corner stays put,
   * including on a rotated box.
   */
  function resizeFrame(frame, hx, hy, dx, dy) {
    const angle = ((frame.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;

    const width = Math.round(clamp(frame.width + hx * localX, MIN_SIZE, LIMIT));
    const height = Math.round(clamp(frame.height + hy * localY, MIN_SIZE, LIMIT));
    const shiftX = (hx * (width - frame.width)) / 2;
    const shiftY = (hy * (height - frame.height)) / 2;
    const cx = frame.x + frame.width / 2 + shiftX * cos - shiftY * sin;
    const cy = frame.y + frame.height / 2 + shiftX * sin + shiftY * cos;

    return { x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height };
  }

  const api = {
    SCHEMA_VERSION, CANVAS, MIN_SIZE, MAX_LAYERS, TYPES, FRAME,
    createDashboard, validate, find, addLayer, updateLayer, removeLayer,
    duplicateLayer, moveLayer, resizeFrame,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DashboardModel = api;
})(typeof window === 'object' ? window : this);
