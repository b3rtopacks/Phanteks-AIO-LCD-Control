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

  const MAX_ASSETS = 40;
  const MAX_ASSET_CHARS = 40 * 1024 * 1024; // about 30 MB of image
  const WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

  const color = (label, value, extra) => ({ label, kind: 'color', value, ...extra });
  const number = (label, value, min, max, step = 1, extra) =>
    ({ label, kind: 'number', value, min, max, step, ...extra });
  const slider = (label, value, min, max, step = 1, extra) =>
    number(label, value, min, max, step, { slider: true, ...extra });
  const choice = (label, value, options, extra) =>
    ({ label, kind: 'choice', value, options, ...extra });
  const bool = (label, value, extra) => ({ label, kind: 'boolean', value, ...extra });
  const text = (label, value, extra) => ({ label, kind: 'text', value, ...extra });

  /** File every property of a set under one collapsible section. */
  const section = (group, props) => {
    for (const spec of Object.values(props)) spec.group = group;
    return props;
  };

  /* ---------- property sets shared by the data widgets ---------- */

  const dataProps = (min, max) => section('Data', {
    sensor: { label: 'Sensor', kind: 'binding', value: 'slot:cpuTemp' },
    min: number('Minimum', min, -1000000, 1000000),
    max: number('Maximum', max, -1000000, 1000000),
  });

  const colourProps = (track) => section('Colour', {
    colorMode: choice('Colouring', 'solid', ['solid', 'gradient', 'temperature']),
    color: color('Colour', '#00b5b8'),
    color2: color('Gradient end', '#a5acaf', { showIf: ['colorMode', 'gradient'] }),
    warnAt: number('Warn at', 75, -1000000, 1000000, 1, { showIf: ['colorMode', 'temperature'] }),
    warnColor: color('Warn colour', '#ffb340', { showIf: ['colorMode', 'temperature'] }),
    hotAt: number('Hot at', 90, -1000000, 1000000, 1, { showIf: ['colorMode', 'temperature'] }),
    hotColor: color('Hot colour', '#ff5470', { showIf: ['colorMode', 'temperature'] }),
    trackColor: color('Track', track),
    trackOpacity: slider('Track opacity', 0.25, 0, 1, 0.05),
  });

  /** Value, unit and label: each placed and styled on its own. */
  function textParts(d) {
    const place = (prefix, group, p) => section(group, {
      [`${prefix}X`]: number('Offset X', p.x, -LIMIT, LIMIT),
      [`${prefix}Y`]: number('Offset Y', p.y, -LIMIT, LIMIT),
      [`${prefix}Size`]: slider('Size', p.size, 6, 400),
      [`${prefix}Weight`]: choice('Weight', p.weight, WEIGHTS),
      [`${prefix}Color`]: color('Colour', p.color),
    });
    return {
      ...section('Value', {
        showValue: bool('Show value', true),
        decimals: number('Decimals', 0, 0, 3),
        fontFamily: choice('Font', 'Segoe UI', FONTS),
      }),
      ...place('value', 'Value', d.value),
      ...section('Unit', {
        showUnit: bool('Show unit', true),
        unitAttached: bool('Follow the value', d.attached),
      }),
      ...place('unit', 'Unit', d.unit),
      ...section('Label', {
        showLabel: bool('Show label', true),
        labelText: text('Text (blank = sensor)', ''),
        labelSpacing: number('Letter spacing', 3, -20, 100, 0.5),
      }),
      ...place('label', 'Label', d.label),
    };
  }

  const effects = () => section('Effects', {
    shadow: bool('Drop shadow', false),
    glow: slider('Glow', 0, 0, 60),
    glowColor: color('Glow colour', '#00b5b8'),
  });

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
        text: text('Text', 'Text'),
        fontFamily: choice('Font', 'Segoe UI', FONTS),
        fontSize: number('Size', 72, 6, 720),
        fontWeight: choice('Weight', '600', WEIGHTS),
        align: choice('Align', 'center', ['left', 'center', 'right']),
        color: color('Colour', '#ffffff'),
        letterSpacing: number('Letter spacing', 0, -20, 100, 0.5),
        outline: number('Outline width', 0, 0, 40, 0.5),
        outlineColor: color('Outline colour', '#000000'),
        shadow: bool('Drop shadow', false),
      },
    },
    gauge: {
      label: 'Gauge',
      width: 480,
      height: 480,
      props: {
        ...dataProps(0, 100),
        ...section('Arc', {
          startAngle: slider('Start angle', -135, -360, 360),
          endAngle: slider('End angle', 135, -360, 360),
          thickness: slider('Thickness', 36, 1, 400),
          radius: number('Radius (0 = fit)', 0, 0, LIMIT),
          cap: choice('Ends', 'round', ['round', 'flat']),
        }),
        ...colourProps('#a5acaf'),
        ...textParts({
          attached: false,
          value: { x: 0, y: -6, size: 140, weight: '300', color: '#ffffff' },
          unit: { x: 0, y: 88, size: 40, weight: '400', color: '#a5acaf' },
          label: { x: 0, y: 160, size: 30, weight: '600', color: '#a5acaf' },
        }),
        ...effects(),
      },
    },
    readout: {
      label: 'Readout',
      width: 360,
      height: 200,
      props: {
        ...section('Data', { sensor: { label: 'Sensor', kind: 'binding', value: 'slot:cpuTemp' } }),
        ...textParts({
          attached: true,
          value: { x: 0, y: 16, size: 112, weight: '300', color: '#ffffff' },
          unit: { x: 6, y: 0, size: 40, weight: '400', color: '#a5acaf' },
          label: { x: 0, y: -68, size: 26, weight: '600', color: '#a5acaf' },
        }),
        ...effects(),
      },
    },
    bar: {
      label: 'Progress bar',
      width: 600,
      height: 44,
      props: {
        ...dataProps(0, 100),
        ...section('Bar', {
          direction: choice('Direction', 'horizontal', ['horizontal', 'vertical']),
          cap: choice('Ends', 'round', ['round', 'flat']),
        }),
        ...colourProps('#a5acaf'),
        ...textParts({
          attached: true,
          value: { x: 0, y: 62, size: 44, weight: '400', color: '#ffffff' },
          unit: { x: 4, y: 0, size: 24, weight: '400', color: '#a5acaf' },
          label: { x: 0, y: -48, size: 24, weight: '600', color: '#a5acaf' },
        }),
        ...effects(),
      },
    },
    graph: {
      label: 'Line graph',
      width: 600,
      height: 240,
      props: {
        ...dataProps(0, 100),
        ...section('Graph', {
          seconds: slider('History (s)', 60, 10, 600, 5),
          lineWidth: slider('Line width', 4, 1, 40),
          fillOpacity: slider('Fill opacity', 0.2, 0, 1, 0.05),
        }),
        ...colourProps('#004c54'),
        ...textParts({
          attached: true,
          value: { x: 0, y: 0, size: 48, weight: '400', color: '#ffffff' },
          unit: { x: 4, y: 0, size: 24, weight: '400', color: '#a5acaf' },
          label: { x: 0, y: -146, size: 22, weight: '600', color: '#a5acaf' },
        }),
        ...effects(),
      },
    },
    clock: {
      label: 'Clock',
      width: 420,
      height: 120,
      props: {
        format: choice('Shows', 'time', ['time', 'time-seconds', 'date', 'weekday', 'date-long']),
        hours: choice('Hours', 'app', ['app', '12', '24']),
        fontFamily: choice('Font', 'Segoe UI', FONTS),
        fontSize: slider('Size', 88, 6, 720),
        fontWeight: choice('Weight', '300', WEIGHTS),
        align: choice('Align', 'center', ['left', 'center', 'right']),
        color: color('Colour', '#ffffff'),
        letterSpacing: number('Letter spacing', 0, -20, 100, 0.5),
        shadow: bool('Drop shadow', false),
      },
    },
    image: {
      label: 'Image',
      width: 480,
      height: 320,
      props: {
        asset: { label: 'Image', kind: 'asset', value: '' },
        fit: choice('Sizing', 'contain', ['contain', 'cover', 'stretch', 'fit']),
        brightness: slider('Brightness %', 100, 0, 200),
        contrast: slider('Contrast %', 100, 0, 200),
        radius: slider('Corner radius', 0, 0, 720),
      },
    },
  };

  /** The Studio's "add" buttons: a type plus a starting design. */
  const PRESETS = [
    { id: 'rect', label: 'Rectangle', type: 'rect' },
    { id: 'ellipse', label: 'Ellipse', type: 'ellipse' },
    { id: 'text', label: 'Text', type: 'text' },
    { id: 'circle', label: 'Circular gauge', type: 'gauge', name: 'Circular gauge' },
    {
      id: 'semi', label: 'Semicircle gauge', type: 'gauge', name: 'Semicircle gauge',
      width: 560, height: 320,
      props: { startAngle: -90, endAngle: 90, valueY: -80, unitY: -10, labelY: 34 },
    },
    { id: 'readout', label: 'Digital readout', type: 'readout' },
    { id: 'hbar', label: 'Horizontal bar', type: 'bar', name: 'Horizontal bar' },
    {
      id: 'vbar', label: 'Vertical bar', type: 'bar', name: 'Vertical bar',
      width: 56, height: 420,
      props: { direction: 'vertical', valueY: 248, labelY: -240 },
    },
    { id: 'graph', label: 'Line graph', type: 'graph' },
    { id: 'clock', label: 'Clock', type: 'clock' },
    {
      id: 'date', label: 'Date', type: 'clock', name: 'Date', height: 70,
      props: { format: 'date-long', fontSize: 36, color: '#a5acaf' },
    },
  ];

  const MIME_MAGIC = {
    'image/png': 'iVBORw0KGgo',
    'image/jpeg': '/9j/',
    'image/webp': 'UklGR',
  };

  /** A stored image, or null. The bytes must be what the type claims. */
  function checkAsset(asset) {
    if (!asset || typeof asset !== 'object' || typeof asset.data !== 'string') return null;
    if (asset.data.length > MAX_ASSET_CHARS) return null;
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(asset.data);
    if (!m || !m[2].startsWith(MIME_MAGIC[m[1]])) return null;
    const side = (n) => (Number.isInteger(n) && n > 0 && n <= 20000 ? n : null);
    if (!side(asset.width) || !side(asset.height)) return null;
    return {
      name: String(asset.name || 'image').slice(0, 120),
      width: asset.width,
      height: asset.height,
      data: asset.data,
    };
  }

  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

  /** A value fit for the property, or the fallback. */
  function coerce(spec, value, fallback = spec.value) {
    if (spec.kind === 'boolean') return typeof value === 'boolean' ? value : fallback;
    if (spec.kind === 'binding') {
      return typeof value === 'string' && /^(slot:[a-z0-9]+|sensor:.{1,300})?$/i.test(value)
        ? value
        : fallback;
    }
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
      assets: {},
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
        assets: keptAssets(data),
        canvas: {
          ...CANVAS,
          background: isColor(canvas.background) ? canvas.background : base.canvas.background,
        },
        layers: data.layers.map(normaliseLayer),
      },
    };
  }

  /** Valid assets that some layer still uses. */
  function keptAssets(data) {
    const source = isObject(data.assets) ? data.assets : {};
    const out = {};
    for (const layer of data.layers) {
      const id = layer.props && layer.props.asset;
      if (typeof id !== 'string' || !Object.hasOwn(source, id)) continue;
      const asset = checkAsset(source[id]);
      if (asset) out[id] = asset;
    }
    return out;
  }

  /** Store an image's original bytes. Returns id null if it is not acceptable. */
  function addAsset(dashboard, asset) {
    const checked = checkAsset(asset);
    if (!checked || Object.keys(dashboard.assets).length >= MAX_ASSETS) {
      return { dashboard, id: null };
    }
    // The app names a stored image by its content; anything else gets a new id.
    const id = /^img-[0-9a-f]{64}$/.test(asset.id) ? asset.id : newId('asset');
    return { dashboard: { ...dashboard, assets: { ...dashboard.assets, [id]: checked } }, id };
  }

  /** A new element from one of the PRESETS. */
  function addPreset(dashboard, presetId) {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return { dashboard, id: null };
    const { id, label, type, name, ...overrides } = preset;
    if (name) {
      const same = dashboard.layers.filter((l) => l.name.startsWith(name)).length;
      overrides.name = same ? `${name} ${same + 1}` : name;
    }
    return addLayer(dashboard, type, overrides);
  }

  /** An image element sized to the picture, shrunk to fit the canvas. */
  function addImage(dashboard, asset) {
    const stored = addAsset(dashboard, asset);
    if (!stored.id) return { dashboard, id: null };
    const { width, height, name } = stored.dashboard.assets[stored.id];
    const scale = Math.min(1, CANVAS.width / width, CANVAS.height / height);
    return addLayer(stored.dashboard, 'image', {
      name: name.replace(/\.[a-z]+$/i, ''),
      width: Math.max(MIN_SIZE, Math.round(width * scale)),
      height: Math.max(MIN_SIZE, Math.round(height * scale)),
      props: { asset: stored.id },
    });
  }

  /** Full canvas, behind everything, locked so it cannot be dragged by mistake. */
  function setAsBackground(dashboard, id) {
    if (!find(dashboard, id)) return dashboard;
    const placed = updateLayer(dashboard, id, {
      x: 0, y: 0, width: CANVAS.width, height: CANVAS.height, rotation: 0,
      locked: true, props: { fit: 'cover' },
    });
    return moveLayer(placed, id, 0);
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
    SCHEMA_VERSION, CANVAS, MIN_SIZE, MAX_LAYERS, TYPES, FRAME, PRESETS,
    checkAsset, addAsset, addPreset, addImage, setAsBackground,
    createDashboard, validate, find, addLayer, updateLayer, removeLayer,
    duplicateLayer, moveLayer, resizeFrame,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DashboardModel = api;
})(typeof window === 'object' ? window : this);
