'use strict';
/*
 * Paints a dashboard into a 1480x720 element.
 *
 * The one place a dashboard becomes pixels: the editor canvas uses it now and
 * the panel page will use the same function, so the two cannot drift. It draws
 * only the design - selection boxes and handles live outside the element it is
 * given and so can never reach the panel.
 */

(function () {
  const px = (n) => `${n}px`;

  const PAINT = {
    rect(node, p) {
      node.style.background = p.fill;
      node.style.borderRadius = px(p.radius);
      node.style.border = p.strokeWidth ? `${p.strokeWidth}px solid ${p.strokeColor}` : '0';
    },
    ellipse(node, p) {
      node.style.background = p.fill;
      node.style.borderRadius = '50%';
      node.style.border = p.strokeWidth ? `${p.strokeWidth}px solid ${p.strokeColor}` : '0';
    },
    text(node, p) {
      const justify = { left: 'flex-start', center: 'center', right: 'flex-end' };
      Object.assign(node.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: justify[p.align],
        textAlign: p.align,
        whiteSpace: 'pre',
        lineHeight: '1.1',
        fontFamily: `'${p.fontFamily}', sans-serif`,
        fontSize: px(p.fontSize),
        fontWeight: p.fontWeight,
        letterSpacing: px(p.letterSpacing),
        color: p.color,
      });
      const span = document.createElement('span');
      span.textContent = p.text;
      node.appendChild(span);
    },
  };

  function layerNode(layer) {
    const node = document.createElement('div');
    node.dataset.layer = layer.id;
    if (layer.locked) node.dataset.locked = '';
    Object.assign(node.style, {
      position: 'absolute',
      boxSizing: 'border-box',
      overflow: 'hidden',
      left: px(layer.x),
      top: px(layer.y),
      width: px(layer.width),
      height: px(layer.height),
      opacity: String(layer.opacity),
      transform: layer.rotation ? `rotate(${layer.rotation}deg)` : 'none',
    });
    PAINT[layer.type](node, layer.props);
    return node;
  }

  function render(stage, dashboard) {
    Object.assign(stage.style, {
      position: 'relative',
      overflow: 'hidden',
      width: px(dashboard.canvas.width),
      height: px(dashboard.canvas.height),
      background: dashboard.canvas.background,
    });
    stage.replaceChildren(...dashboard.layers.filter((l) => l.visible).map(layerNode));
  }

  window.DashboardRender = { render };
})();
