'use strict';
/*
 * Ready-made starting designs. The background picture is supplied by the user;
 * no artwork ships with the app.
 */

(function (root) {
  /** A picture filling the left, one large CPU temperature gauge on the right. */
  function gaugeExample(M, asset) {
    let dashboard = M.createDashboard('CPU temperature');
    dashboard = { ...dashboard, canvas: { ...dashboard.canvas, background: '#03181b' } };

    const picture = M.addImage(dashboard, asset);
    if (!picture.id) return null;
    dashboard = M.setAsBackground(picture.dashboard, picture.id);
    dashboard = M.updateLayer(dashboard, picture.id, { name: 'Background' });

    const add = (type, patch) => {
      dashboard = M.addLayer(dashboard, type, patch).dashboard;
    };
    add('ellipse', {
      name: 'Gauge backing', x: 760, y: 62, width: 596, height: 596, opacity: 0.55,
      props: { fill: '#001a1d', strokeColor: '#004c54', strokeWidth: 3 },
    });
    add('gauge', {
      name: 'CPU temperature', x: 778, y: 80, width: 560, height: 560,
      props: {
        sensor: 'slot:cpuTemp', min: 20, max: 100, thickness: 34,
        colorMode: 'gradient', color: '#004c54', color2: '#00b5b8',
        trackColor: '#a5acaf', trackOpacity: 0.18,
        valueSize: 196, valueWeight: '300', valueY: -8,
        unitSize: 46, unitY: 118,
        labelText: 'CPU', labelSize: 40, labelY: -136, labelSpacing: 12,
      },
    });
    return dashboard;
  }

  const api = { gaugeExample };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DashboardExamples = api;
})(typeof window === 'object' ? window : this);
