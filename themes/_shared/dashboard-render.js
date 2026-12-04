'use strict';
/*
 * Paints a dashboard into a 1480x720 element.
 *
 * The one place a dashboard becomes pixels: the editor canvas uses it now and
 * the panel page will use the same function, so the two cannot drift. It draws
 * only the design - selection boxes and handles live outside the element it is
 * given and so can never reach the panel.
 *
 * Nodes are kept between calls and a layer's contents are rebuilt only when
 * what they show has changed, so a once-a-second sensor tick costs little.
 *
 * Needs dashboard-data.js loaded first.
 */

(function () {
  const D = window.DashboardData;
  const SVG = 'http://www.w3.org/2000/svg';
  const px = (n) => `${n}px`;
  const font = (family) => `'${family}', sans-serif`;

  function el(tag, style, parent) {
    const node = document.createElement(tag);
    Object.assign(node.style, style);
    if (parent) parent.appendChild(node);
    return node;
  }

  function svg(tag, attributes, parent) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (parent) parent.appendChild(node);
    return node;
  }

  const textShadow = '0 3px 10px rgba(0,0,0,0.75)';

  function filterFor(p) {
    const filters = [];
    if (p.shadow) filters.push('drop-shadow(0 6px 10px rgba(0,0,0,0.6))');
    if (p.glow) filters.push(`drop-shadow(0 0 ${p.glow}px ${p.glowColor})`);
    return filters.join(' ') || 'none';
  }

  /* ---------- value, unit and label ---------- */

  /** A line of text centred on a point. */
  function placed(parent, x, y, style, content) {
    const node = el('div', {
      position: 'absolute',
      left: px(x),
      top: px(y),
      transform: 'translate(-50%, -50%)',
      whiteSpace: 'pre',
      lineHeight: '1',
      fontVariantNumeric: 'tabular-nums',
      ...style,
    }, parent);
    node.textContent = content;
    return node;
  }

  function textParts(node, p, result, units, cx, cy) {
    const shown = D.format(result, p.decimals, units);
    const style = (prefix) => ({
      fontFamily: font(p.fontFamily),
      fontSize: px(p[`${prefix}Size`]),
      fontWeight: p[`${prefix}Weight`],
      color: p[`${prefix}Color`],
      textShadow: p.shadow ? textShadow : 'none',
    });

    if (p.showLabel) {
      const label = p.labelText || result.label.toUpperCase();
      const line = placed(node, cx + p.labelX, cy + p.labelY, style('label'), label);
      line.style.letterSpacing = px(p.labelSpacing);
      line.dataset.part = 'label';
    }

    let value = null;
    if (p.showValue) {
      value = placed(node, cx + p.valueX, cy + p.valueY, style('value'), shown.value);
      value.dataset.part = 'value';
    }

    if (p.showUnit && shown.unit) {
      if (p.unitAttached && value) {
        // Inside the value's line, so the pair stays together and centred.
        const unit = el('span', {
          ...style('unit'),
          position: 'relative',
          left: px(p.unitX),
          top: px(p.unitY),
        }, value);
        unit.textContent = shown.unit;
        unit.dataset.part = 'unit';
      } else {
        placed(node, cx + p.unitX, cy + p.unitY, style('unit'), shown.unit).dataset.part = 'unit';
      }
    }
  }

  /* ---------- widgets ---------- */

  function gauge(node, layer, p, result, context) {
    const { width, height } = layer;
    const g = D.arcGeometry({ width, height, ...p });
    const canvas = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}` }, node);
    Object.assign(canvas.style, {
      position: 'absolute', left: '0', top: '0', overflow: 'visible', filter: filterFor(p),
    });

    const stroke = (from, to, colour, extra = {}) =>
      svg('path', {
        d: D.arcPath(g.cx, g.cy, g.r, from, to),
        fill: 'none',
        stroke: colour,
        'stroke-width': p.thickness,
        'stroke-linecap': 'butt',
        ...extra,
      }, canvas);
    const end = (angle, colour, opacity = 1) => {
      const [x, y] = D.point(g.cx, g.cy, g.r, angle);
      svg('circle', { cx: x, cy: y, r: p.thickness / 2, fill: colour, 'fill-opacity': opacity }, canvas);
    };

    const start = p.startAngle;
    const full = g.sweep === 360;
    stroke(start, start + g.sweep, p.trackColor, {
      'stroke-opacity': p.trackOpacity,
      'stroke-linecap': p.cap === 'round' && !full ? 'round' : 'butt',
      'data-part': 'track',
    });

    const filled = g.sweep * D.fraction(result.value, p.min, p.max);
    if (filled > 0) {
      let first;
      let last;
      if (p.colorMode === 'gradient') {
        // SVG gradients run straight across, not round a curve, so the sweep
        // is painted in short slices. Colour follows position on the whole arc.
        const slice = 3;
        for (let a = 0; a < filled; a += slice) {
          const colour = D.mix(p.color, p.color2, Math.min(1, (a + slice / 2) / g.sweep));
          // A hair of overlap hides the seam between neighbouring slices.
          stroke(start + a, start + Math.min(filled, a + slice + 0.6), colour, { 'data-part': 'fill' });
        }
        first = p.color;
        last = D.mix(p.color, p.color2, filled / g.sweep);
      } else {
        first = last = D.fillColour(p, result.value);
        stroke(start, start + filled, first, { 'data-part': 'fill' });
      }
      if (p.cap === 'round' && filled < 360) {
        end(start, first);
        end(start + filled, last);
      }
    }

    textParts(node, p, result, context.units, g.cx, g.cy);
  }

  function readout(node, layer, p, result, context) {
    node.style.filter = filterFor(p);
    textParts(node, p, result, context.units, layer.width / 2, layer.height / 2);
  }

  function bar(node, layer, p, result, context) {
    const vertical = p.direction === 'vertical';
    const length = vertical ? layer.height : layer.width;
    const radius = p.cap === 'round' ? px(Math.min(layer.width, layer.height) / 2) : '0';
    const track = el('div', {
      position: 'absolute', inset: '0', borderRadius: radius, overflow: 'hidden',
      filter: filterFor(p),
    }, node);
    el('div', {
      position: 'absolute', inset: '0', background: p.trackColor, opacity: String(p.trackOpacity),
    }, track);

    const size = length * D.fraction(result.value, p.min, p.max);
    if (size > 0) {
      const colour = D.fillColour(p, result.value);
      const fill = el('div', {
        position: 'absolute', left: '0', bottom: '0', borderRadius: radius,
        width: vertical ? '100%' : px(size),
        height: vertical ? px(size) : '100%',
        background: p.colorMode === 'gradient'
          // Sized to the whole track, so the colour at a point never moves.
          ? `linear-gradient(${vertical ? '0deg' : '90deg'}, ${p.color}, ${p.color2}) ` +
            `left bottom / ${px(layer.width)} ${px(layer.height)} no-repeat`
          : colour,
      }, track);
      fill.dataset.part = 'fill';
    }
    textParts(node, p, result, context.units, layer.width / 2, layer.height / 2);
  }

  function graph(node, layer, p, result, context) {
    const { width, height } = layer;
    const canvas = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}` }, node);
    Object.assign(canvas.style, {
      position: 'absolute', left: '0', top: '0', overflow: 'visible', filter: filterFor(p),
    });
    svg('rect', { width, height, fill: p.trackColor, 'fill-opacity': p.trackOpacity }, canvas);

    const values = context.history ? context.history.last(p.sensor, p.seconds) : [];
    const step = width / Math.max(1, p.seconds - 1);
    const colour = D.fillColour(p, result.value);
    let paint = colour;
    if (p.colorMode === 'gradient') {
      const id = `g-${layer.id}`;
      const gradient = svg('linearGradient', {
        id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2: width, y2: 0,
      }, svg('defs', {}, canvas));
      svg('stop', { offset: 0, 'stop-color': p.color }, gradient);
      svg('stop', { offset: 1, 'stop-color': p.color2 }, gradient);
      paint = `url(#${id})`;
    }

    // Newest on the right; a gap in the data is a gap in the line.
    const runs = [[]];
    values.forEach((value, i) => {
      if (value === null) {
        runs.push([]);
        return;
      }
      const x = width - (values.length - 1 - i) * step;
      const y = height - D.fraction(value, p.min, p.max) * height;
      runs[runs.length - 1].push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
    });
    for (const run of runs) {
      if (run.length < 2) continue;
      const line = run.map(([x, y]) => `${x},${y}`).join(' ');
      if (p.fillOpacity) {
        svg('polygon', {
          points: `${run[0][0]},${height} ${line} ${run[run.length - 1][0]},${height}`,
          fill: paint,
          'fill-opacity': p.fillOpacity,
        }, canvas);
      }
      svg('polyline', {
        points: line, fill: 'none', stroke: paint, 'stroke-width': p.lineWidth,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'data-part': 'line',
      }, canvas);
    }
    textParts(node, p, result, context.units, width / 2, height / 2);
  }

  /* ---------- static elements ---------- */

  function textBox(node, p, content) {
    const justify = { left: 'flex-start', center: 'center', right: 'flex-end' };
    const box = el('div', {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: justify[p.align],
      textAlign: p.align,
      whiteSpace: 'pre',
      lineHeight: '1.1',
      fontFamily: font(p.fontFamily),
      fontSize: px(p.fontSize),
      fontWeight: p.fontWeight,
      fontVariantNumeric: 'tabular-nums',
      letterSpacing: px(p.letterSpacing),
      color: p.color,
      textShadow: p.shadow ? textShadow : 'none',
      webkitTextStroke: p.outline ? `${p.outline}px ${p.outlineColor}` : '0',
    }, node);
    el('span', {}, box).textContent = content;
  }

  function timeText(p, context) {
    const now = context.now;
    if (p.format === 'weekday') return now.toLocaleDateString(undefined, { weekday: 'long' });
    if (p.format === 'date') {
      return now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }
    if (p.format === 'date-long') {
      return now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    }
    const use24 = p.hours === '24' || (p.hours === 'app' && context.clock24);
    const two = (n) => String(n).padStart(2, '0');
    const hours = use24 ? two(now.getHours()) : String(now.getHours() % 12 || 12);
    const seconds = p.format === 'time-seconds' ? `:${two(now.getSeconds())}` : '';
    return `${hours}:${two(now.getMinutes())}${seconds}`;
  }

  function image(node, layer, p, asset) {
    node.style.overflow = 'hidden';
    node.style.borderRadius = px(p.radius);
    if (!asset) {
      textBox(node, {
        align: 'center', fontFamily: 'Segoe UI', fontSize: 28, fontWeight: '400',
        letterSpacing: 0, color: '#828b99',
      }, 'Image missing');
      return;
    }
    const fit = { contain: 'contain', cover: 'cover', stretch: 'fill', fit: 'scale-down' };
    const picture = el('img', {
      display: 'block', width: '100%', height: '100%', objectFit: fit[p.fit],
      filter: `brightness(${p.brightness}%) contrast(${p.contrast}%)`,
    }, node);
    picture.alt = '';
    picture.draggable = false;
    picture.src = asset.data;
  }

  const STATIC = {
    rect(node, layer) {
      const p = layer.props;
      Object.assign(node.style, {
        background: p.fill,
        borderRadius: px(p.radius),
        border: p.strokeWidth ? `${p.strokeWidth}px solid ${p.strokeColor}` : '0',
      });
    },
    ellipse(node, layer) {
      const p = layer.props;
      Object.assign(node.style, {
        background: p.fill,
        borderRadius: '50%',
        border: p.strokeWidth ? `${p.strokeWidth}px solid ${p.strokeColor}` : '0',
      });
    },
  };

  const WIDGETS = { gauge, readout, bar, graph };

  /** What a layer shows right now; a change here means repaint. */
  function liveKey(layer, context) {
    const p = layer.props;
    if (layer.type === 'clock') return timeText(p, context);
    if (!WIDGETS[layer.type]) return '';
    const result = D.resolve(p.sensor, context.feed);
    const history = layer.type === 'graph' && context.history
      ? context.history.last(p.sensor, p.seconds).join()
      : '';
    return `${result.label}|${result.value}|${result.unit}|${context.units}|${history}`;
  }

  function paintContent(node, layer, dashboard, context) {
    const p = layer.props;
    node.replaceChildren();
    node.removeAttribute('style');
    if (WIDGETS[layer.type]) {
      WIDGETS[layer.type](node, layer, p, D.resolve(p.sensor, context.feed), context);
    } else if (layer.type === 'text') {
      textBox(node, p, p.text);
    } else if (layer.type === 'clock') {
      textBox(node, p, timeText(p, context));
    } else if (layer.type === 'image') {
      image(node, layer, p, (dashboard.assets || {})[p.asset]);
    } else {
      STATIC[layer.type](node, layer);
    }
  }

  const caches = new WeakMap();

  /**
   * @param extra { feed, history, now } - all optional; without a feed every
   *              reading shows as unavailable.
   */
  function render(stage, dashboard, extra = {}) {
    const context = {
      feed: extra.feed || null,
      history: extra.history || null,
      now: extra.now || new Date(),
      units: (extra.feed && extra.feed.units) || 'C',
      clock24: !!(extra.feed && extra.feed.clock24),
    };
    Object.assign(stage.style, {
      position: 'relative',
      overflow: 'hidden',
      width: px(dashboard.canvas.width),
      height: px(dashboard.canvas.height),
      background: dashboard.canvas.background,
    });

    if (!caches.has(stage)) caches.set(stage, new Map());
    const cache = caches.get(stage);
    const visible = dashboard.layers.filter((l) => l.visible);

    const nodes = visible.map((layer) => {
      let entry = cache.get(layer.id);
      if (!entry) {
        const node = document.createElement('div');
        node.dataset.layer = layer.id;
        const content = el('div', {}, node);
        entry = { node, content, key: null };
        cache.set(layer.id, entry);
      }
      const { node, content } = entry;
      if (layer.locked) node.dataset.locked = '';
      else delete node.dataset.locked;
      Object.assign(node.style, {
        position: 'absolute',
        left: px(layer.x),
        top: px(layer.y),
        width: px(layer.width),
        height: px(layer.height),
        opacity: String(layer.opacity),
        transform: layer.rotation ? `rotate(${layer.rotation}deg)` : 'none',
      });

      // Moving a layer does not repaint it; resizing or restyling does.
      const key = JSON.stringify([
        layer.type, layer.props, layer.width, layer.height, liveKey(layer, context),
      ]);
      if (key !== entry.key) {
        entry.key = key;
        paintContent(content, layer, dashboard, context);
        Object.assign(content.style, {
          position: 'absolute',
          left: '0',
          top: '0',
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          // Widgets may place text or glow outside their box; text is clipped.
          overflow: layer.type === 'image' || layer.type === 'text' ? 'hidden' : 'visible',
        });
      }
      return node;
    });

    const shown = new Set(visible.map((l) => l.id));
    for (const [id, entry] of cache) {
      if (!shown.has(id)) {
        entry.node.remove();
        cache.delete(id);
      }
    }
    // Reattach only what is out of order; moving an image node reloads nothing
    // but costs a composite for no reason.
    nodes.forEach((node, i) => {
      if (stage.children[i] !== node) stage.insertBefore(node, stage.children[i] || null);
    });
  }

  window.DashboardRender = { render };
})();
