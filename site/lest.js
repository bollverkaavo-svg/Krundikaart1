/* L-EST97 (EPSG:3301) <-> WGS84, sama valem mis andmetorustikus (pipeline/geo.py). */
(function (root) {
  'use strict';
  var A = 6378137, FI = 298.257222101, E2 = (2 - 1 / FI) / FI, E = Math.sqrt(E2), R = Math.PI / 180;
  var L1 = (59 + 1 / 3) * R, L2 = 58 * R, L0 = 57.51755393055556 * R, LON0 = 24 * R, X0 = 500000, Y0 = 6375000;
  function m(p) { return Math.cos(p) / Math.sqrt(1 - E2 * Math.sin(p) * Math.sin(p)); }
  function t(p) { var s = Math.sin(p); return Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - E * s) / (1 + E * s), E / 2); }
  var N = (Math.log(m(L1)) - Math.log(m(L2))) / (Math.log(t(L1)) - Math.log(t(L2)));
  var F = m(L1) / (N * Math.pow(t(L1), N)), RHO0 = A * F * Math.pow(t(L0), N);
  function toLest(lon, lat) {
    var rho = A * F * Math.pow(t(lat * R), N), th = N * (lon * R - LON0);
    return [X0 + rho * Math.sin(th), Y0 + RHO0 - rho * Math.cos(th)];
  }
  function toWgs(x, y) {
    var dx = x - X0, dy = RHO0 - (y - Y0), rho = (N < 0 ? -1 : 1) * Math.hypot(dx, dy);
    var tt = Math.pow(rho / (A * F), 1 / N), lon = Math.atan2(dx, dy) / N + LON0, p = Math.PI / 2 - 2 * Math.atan(tt);
    for (var i = 0; i < 15; i++) {
      var s = Math.sin(p), p2 = Math.PI / 2 - 2 * Math.atan(tt * Math.pow((1 - E * s) / (1 + E * s), E / 2));
      if (Math.abs(p2 - p) < 1e-12) { p = p2; break; }
      p = p2;
    }
    return [lon / R, p / R];
  }
  var api = { toLest: toLest, toWgs: toWgs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LEST = api;
})(typeof window !== 'undefined' ? window : this);
