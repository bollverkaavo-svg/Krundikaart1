/* Krundikaart 3.0 – avalik kaart.
   Andmed: Maa- ja Ruumiameti maakatastri avaandmed (töödeldud igapäevaselt kausta data/) ning otsepäringud ametlikust
   WFS-teenusest (otsing kõigi üksuste seast, andmete kontroll, kaardil klõpsamine). Puuduvaid andmeid ei asendata hinnangutega. */
(function () {
  'use strict';

  // ---------------- seadistus ----------------
  var CFG = window.KK_CONFIG || {};
  var WFS = 'https://gsavalik.envir.ee/geoserver/kataster/ows';
  var WMS = 'https://gsavalik.envir.ee/geoserver/kataster/wms';
  var TILES = 'https://tiles.maaamet.ee/tm/tms/1.0.0/';
  var ATT = '© <a href="https://maaruum.ee" target="_blank" rel="noopener">Maa- ja Ruumiamet</a>';
  var OSM_ATT = 'Tegevuskohad © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMapi kaastöölised</a>, <a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps Foundation</a>, kettide kodulehed, <a href="https://www.alltheplaces.xyz" target="_blank" rel="noopener">All the Places</a>';
  var PROPS = ['tunnus', 'l_aadress', 'ay_nimi', 'ov_nimi', 'mk_nimi', 'siht1', 'siht2', 'siht3', 'so_prts1', 'so_prts2', 'so_prts3',
    'pindala', 'omvorm', 'kinnistu', 'maks_hind', 'registr', 'muudet'];
  var CQL_DEV = "siht1 IN ('ARIMAA','TOOTMISMAA') OR siht2 IN ('ARIMAA','TOOTMISMAA') OR siht3 IN ('ARIMAA','TOOTMISMAA')";
  var PURPOSE = { ARIMAA: 'Ärimaa', TOOTMISMAA: 'Tootmismaa', ELAMUMAA: 'Elamumaa', MAATULUNDUSMAA: 'Maatulundusmaa',
    TRANSPORDIMAA: 'Transpordimaa', YHISKONDLIKE_EHITISTE_MAA: 'Ühiskondlike ehitiste maa', UHISKONDLIKE_EHITISTE_MAA: 'Ühiskondlike ehitiste maa',
    JAATMEHOIDLA_MAA: 'Jäätmehoidla maa', MAEERALDISE_MAA: 'Mäeeraldise maa', KAITSEALUNE_MAA: 'Kaitsealune maa', VEEKOGUDE_MAA: 'Veekogude maa',
    SOTSIAALMAA: 'Sotsiaalmaa', RIIGIKAITSEMAA: 'Riigikaitsemaa', TURBATOOSTUSMAA: 'Turbatööstusmaa', SIHTOTSTARBETA_MAA: 'Sihtotstarbeta maa' };
  var COLOR = { ari: '#0f7a55', toot: '#2a62c9', both: '#7b3fb5', other: '#6b7570' };
  var POI_COL = ['#d9480f', '#8f5b00', '#495057', '#c2255c', '#2f9e44', '#1971c2', '#7048e8', '#868e96'];
  var DEF = { purpose: 'all', amin: '', amax: '', traffic: '', empty: false, mk: '', ov: '', share: '', om: '', rect: '', group: '', view: false, type: '', sort: 'score' };
  var TCLS = [[25000, '#6d1a36', 5.5], [12000, '#b4232c', 4.5], [6000, '#eb5757', 3.6], [3000, '#f2994a', 2.8], [1000, '#e5b32f', 2.2], [0, '#9aa5b1', 1.6]];
  function tcls(k) { for (var i = 0; i < TCLS.length; i++) if (k >= TCLS[i][0]) return TCLS[i]; return TCLS[TCLS.length - 1]; }

  var S = { rows: [], byT: new Map(), list: [], f: Object.assign({}, DEF), mode: 'kinnistud', sel: null, hov: null, limit: 200,
    geom: Object.create(null), geomState: {}, pois: null, poiGrid: null, poiOn: false, cadOn: true, base: 'kaart',
    brand: null, brandR: 10, brandQ: '', brandCat: '', meta: null, changes: null, live: {} };
  var map = null, cv = null, g2 = null, layers = {}, legend = null;

  // ---------------- abifunktsioonid ----------------
  var $ = function (id) { return document.getElementById(id); };
  var NF = new Intl.NumberFormat('et-EE');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { if (v == null || v === '') return NaN; var n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : NaN; }
  function n0(v) { return v == null || !isFinite(v) ? '—' : NF.format(Math.round(v)); }
  function m2(v) { return v > 0 ? NF.format(Math.round(v)) + ' m²' : '—'; }
  function size(v) { return !(v > 0) ? '—' : v >= 10000 ? (v / 10000).toLocaleString('et-EE', { maximumFractionDigits: v >= 1e5 ? 1 : 2 }) + ' ha' : m2(v); }
  function eur(v) { return v == null || !isFinite(v) ? '—' : NF.format(Math.round(v)) + ' €'; }
  function pc(v) { return v == null || !isFinite(v) ? '—' : Math.round(v) + ' %'; }
  function pct1(v) { return v == null || !isFinite(v) ? '—' : (v * 100).toLocaleString('et-EE', { maximumFractionDigits: 1 }) + ' %'; }
  var TF = new Intl.DateTimeFormat('et-EE', { timeZone: 'Europe/Tallinn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  function ts(s) {
    if (!s) return null;
    var d = new Date(s); if (isNaN(d)) return null;
    var o = {}; TF.formatToParts(d).forEach(function (x) { o[x.type] = x.value; });
    return { d: o.day + '.' + o.month + '.' + o.year, t: o.hour + ':' + o.minute };
  }
  function dt(s) {
    if (!s) return '—';
    s = String(s);
    if (/T\d\d:\d\d/.test(s)) { var x = ts(s); if (x) return x.d + ' ' + x.t; }
    var m = s.match(/^(\d{4})-(\d\d)-(\d\d)/);
    return m ? m[3] + '.' + m[2] + '.' + m[1] : esc(s);
  }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(function () { t.style.display = 'none'; }, 3500); }
  function debounce(fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; }
  function store(k, v) {
    try {
      if (arguments.length < 2) { var x = localStorage.getItem('kk3-' + k); return x ? JSON.parse(x) : null; }
      if (v == null) localStorage.removeItem('kk3-' + k); else localStorage.setItem('kk3-' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  function getJSON(url, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, ms || 30000) : null;
    return fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).finally(function () { if (t) clearTimeout(t); });
  }
  function download(text, name, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  function copy(text) {
    var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject();
    p.then(function () { toast('Kopeeritud'); }, function () { window.prompt('Kopeeri:', text); });
  }
  function cap(s) { s = String(s).replace(/_/g, ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); }
  function kv(k, v) { return '<dt>' + esc(k) + '</dt><dd>' + v + '</dd>'; }
  function mercY(lat) { var s = Math.sin(lat * Math.PI / 180); return 0.5 * Math.log((1 + s) / (1 - s)); }
  function distM(lat1, lon1, lat2, lon2) {
    var kx = 111320 * Math.cos((lat1 + lat2) * Math.PI / 360), dy = (lat2 - lat1) * 111320, dx = (lon2 - lon1) * kx;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // ---------------- krüpteeritud andmed ----------------
  // Andmefailid on krüpteeritud (vt pipeline/crypt.mjs). Võti tuletatakse paroolist brauseris ja seda ei saadeta kuhugi.
  var CRYPT = null, TE = new TextEncoder();
  function b64d(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function b64e(buf) { var u = new Uint8Array(buf), s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
  function openBlob(key, buf, aad) {
    var u = new Uint8Array(buf);
    if (u.length < 30 || u[0] !== 1) return Promise.reject(new Error('tundmatu failivorming'));
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(2, 14), additionalData: TE.encode(aad), tagLength: 128 }, key, u.slice(14)).then(function (pt) {
      if (!(u[1] & 1)) return pt;
      return new Response(new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    });
  }
  function getBuf(url, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, ms || 30000) : null;
    return fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .finally(function () { if (t) clearTimeout(t); });
  }
  function getData(rel, ms) {
    if (!CRYPT) return getJSON(rel, ms);
    return getBuf(rel + '.enc', ms).then(function (b) { return openBlob(CRYPT.key, b, rel); }).then(function (b) { return JSON.parse(new TextDecoder().decode(b)); });
  }
  function keyOk(key, kj) {
    return openBlob(key, b64d(kj.check).buffer, 'check').then(function (b) { return new TextDecoder().decode(b) === 'krundikaart'; }, function () { return false; });
  }
  function savedKey(kj) {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem('kk3-key') || sessionStorage.getItem('kk3-key') || 'null'); } catch (e) { raw = null; }
    if (!raw || raw.salt !== kj.salt) return Promise.resolve(null);
    return crypto.subtle.importKey('raw', b64d(raw.k), 'AES-GCM', true, ['decrypt']).then(function (k) { return keyOk(k, kj).then(function (ok) { return ok ? k : null; }); }, function () { return null; });
  }
  function remembered() { try { return !!localStorage.getItem('kk3-key'); } catch (e) { return false; } }
  function forgetKey() { try { localStorage.removeItem('kk3-key'); sessionStorage.removeItem('kk3-key'); } catch (e) { /* ignore */ } }
  function askPassword(kj) {
    return new Promise(function (resolve) {
      var lock = $('lock'), form = $('lockForm'), pw = $('lockPw'), err = $('lockErr'), btn = $('lockBtn');
      lock.hidden = false; $('loading').style.display = 'none'; pw.focus();
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!pw.value.trim()) return;
        btn.disabled = true; err.textContent = ''; btn.textContent = 'Kontrollin…';
        crypto.subtle.importKey('raw', TE.encode(pw.value.trim().normalize('NFC')), 'PBKDF2', false, ['deriveKey']).then(function (base) {
          return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64d(kj.salt), iterations: kj.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
        }).then(function (k) {
          return keyOk(k, kj).then(function (ok) {
            if (!ok) throw new Error('vale');
            return crypto.subtle.exportKey('raw', k).then(function (raw) {
              var v = JSON.stringify({ salt: kj.salt, k: b64e(raw) });
              try { forgetKey(); ($('lockRem').checked ? localStorage : sessionStorage).setItem('kk3-key', v); } catch (e2) { /* privaatne režiim */ }
              pw.value = ''; lock.hidden = true; $('loading').style.display = '';
              resolve(k);
            });
          });
        }).catch(function () {
          err.textContent = 'Parool ei sobi.'; btn.disabled = false; btn.textContent = 'Ava'; pw.select();
        });
      });
    });
  }
  function unlock() {
    return getJSON('data/key.json', 20000).then(function (kj) {
      if (!window.crypto || !crypto.subtle || typeof DecompressionStream !== 'function') {
        $('loading').textContent = 'See brauser ei toeta krüpteeritud andmeid. Kasuta uuemat Chrome\'i, Safari, Firefoxi või Edge\'i.';
        return new Promise(function () {});
      }
      return savedKey(kj).then(function (k) { return k || askPassword(kj); }).then(function (k) { CRYPT = { key: k, salt: kj.salt }; });
    }, function () { /* krüpteerimata andmestik, nt kohalik arendus */ });
  }

  // ---------------- sihtotstarbed ----------------
  function shares(p) {
    var ar = 0, tt = 0, other = [];
    for (var i = 1; i <= 3; i++) {
      var s = p['siht' + i], pr = +p['so_prts' + i] || 0;
      if (!s) continue;
      if (s === 'ARIMAA') ar += pr; else if (s === 'TOOTMISMAA') tt += pr; else other.push((PURPOSE[s] || cap(s)) + ' ' + pr + '%');
    }
    return { ar: ar, tt: tt, other: other.join(', ') };
  }
  function kindOf(p) { return p.ar > 0 && p.tt > 0 ? 'both' : p.ar > 0 ? 'ari' : p.tt > 0 ? 'toot' : 'other'; }
  function purposeText(p) {
    var a = [];
    if (p.ar > 0) a.push('Ärimaa ' + p.ar + '%');
    if (p.tt > 0) a.push('Tootmismaa ' + p.tt + '%');
    if (p.muud) a.push(p.muud);
    return a.join(', ') || '—';
  }
  function purposeChips(p) {
    var h = '';
    if (p.ar > 0) h += '<span class="chip ari">Ärimaa ' + p.ar + '%</span>';
    if (p.tt > 0) h += '<span class="chip toot">Tootmismaa ' + p.tt + '%</span>';
    if (p.muud) h += '<span class="chip m">' + esc(p.muud) + '</span>';
    return h;
  }

  // ---------------- ametlik WFS-teenus ----------------
  // Teenus ei tõlgenda GET-päringus täpitähti, seega asendame need üksikmärgi metamärgiga "_".
  function likePat(s, prefix) { return "'%" + (prefix || '') + String(s).replace(/['%_\\]/g, '').replace(/[^\x20-\x7e]/g, '_') + "%'"; }
  function lit(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }
  // Ruumifiltris ootab teenus L-EST97 koordinaate järjekorras põhja-, siis idakoordinaat.
  function pointCql(lat, lon) { var p = LEST.toLest(lon, lat); return 'POINT(' + p[1].toFixed(2) + ' ' + p[0].toFixed(2) + ')'; }
  function wfs(cql, o) {
    o = o || {};
    var q = { service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'kataster:ky_kehtiv', outputFormat: 'application/json', count: o.count || 10 };
    if (o.props) q.propertyName = o.props.join(',');
    if (cql) q.CQL_FILTER = cql;
    return getJSON(WFS + '?' + Object.keys(q).map(function (k) { return k + '=' + encodeURIComponent(q[k]); }).join('&'), o.timeout || 25000);
  }
  function geomRings(g) {
    var polys = !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return polys.map(function (poly) {
      return poly.map(function (ring) {
        var out = [];
        ring.forEach(function (c) { var w = LEST.toWgs(c[0], c[1]); out.push(+w[0].toFixed(7), +w[1].toFixed(7)); });
        return out;
      });
    });
  }
  function ringsCentroid(polys) {
    var A = 0, X = 0, Y = 0, best = null, bestA = -1;
    polys.forEach(function (poly) {
      var r = poly[0], a = 0, x = 0, y = 0;
      for (var i = 0, n = r.length / 2; i < n; i++) {
        var j = (i + 1) % n, x0 = r[2 * i], y0 = r[2 * i + 1], x1 = r[2 * j], y1 = r[2 * j + 1], c = x0 * y1 - x1 * y0;
        a += c; x += (x0 + x1) * c; y += (y0 + y1) * c;
      }
      if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = [y / (3 * a), x / (3 * a)]; }
      A += a; X += x; Y += y;
    });
    return Math.abs(A) > 1e-14 ? [Y / (3 * A), X / (3 * A)] : best;
  }
  function fromFeature(f) {
    var p = f.properties || {}, sh = shares(p);
    var o = { t: p.tunnus, adr: p.l_aadress || '', ay: p.ay_nimi || '', ov: p.ov_nimi || '', mk: p.mk_nimi || '', ar: sh.ar, tt: sh.tt, muud: sh.other,
      ala: p.pindala, om: p.omvorm || '', kin: p.kinnistu || '', tax: p.maks_hind, muudet: String(p.muudet || '').slice(0, 10),
      reg: String(p.registr || '').slice(0, 10), live: true, nb: [], gN: 1 };
    if (f.geometry) {
      o.rings = geomRings(f.geometry);
      var c = o.rings.length ? ringsCentroid(o.rings) : null;
      if (c && isFinite(c[0])) { o.lat = c[0]; o.lon = c[1]; o.my = mercY(o.lat); }
    }
    return o;
  }

  // ---------------- andmestik ----------------
  function mkRows(d) {
    var c = {}; d.cols.forEach(function (k, i) { c[k] = i; });
    var L = function (arr, i) { return arr && i != null && arr[i] != null ? arr[i] : ''; };
    return d.rows.map(function (r, i) {
      var p = { i: i, t: r[c.tunnus], adr: r[c.aadress] || '', ay: L(d.ay, r[c.ay]), ov: L(d.ov, r[c.ov]), mk: L(d.mk, r[c.mk]), mki: r[c.mk],
        ar: r[c.ari] || 0, tt: r[c.tootmis] || 0, muud: r[c.muud] || '', ala: r[c.pindala], om: L(d.om, r[c.omvorm]), kin: r[c.registriosa] || '',
        tax: r[c.maksustamishind], muudet: r[c.muudet] || '', reg: r[c.registreeritud] || '', lat: r[c.lat], lon: r[c.lon],
        pp: r[c.kompaktsus], rect: r[c.taituvus], short: r[c.lyhemKylg], nb: r[c.naabrid] || [], gA: r[c.grupiPindala], gN: r[c.grupiArv] || 1,
        tk: c.liiklus != null ? r[c.liiklus] : null, td: c.teeKaugus != null ? r[c.teeKaugus] : null, tn: c.tee != null && r[c.tee] != null ? (d.tee || [])[r[c.tee]] || '' : '',
        bN: c.hooneid != null ? r[c.hooneid] : null, bA: c.hooneala != null ? r[c.hooneala] : null, bP: c.hooneidOsaliselt != null ? r[c.hooneidOsaliselt] : null };
      if (p.lat != null) p.my = mercY(p.lat);
      return p;
    });
  }
  function ringsOf(p) { return p ? p.rings || (p.i != null ? S.geom[p.i] : null) || null : null; }

  // ---------------- tegevuskohad (OpenStreetMap + kettide puuduvad asukohad Overture Mapsist) ----------------
  var CY = 0.02, CX = 0.04;
  function cellKey(lat, lon) { return Math.floor(lat / CY) * 10000 + Math.floor(lon / CX); }
  function gridOf(items, latOf, lonOf) {
    var g = new Map();
    items.forEach(function (it) { var la = latOf(it); if (la == null) return; var k = cellKey(la, lonOf(it)), c = g.get(k); if (c) c.push(it); else g.set(k, [it]); });
    return g;
  }
  function eachNear(grid, lat, lon, radius, fn) {
    var dLat = radius / 111320, dLon = radius / (111320 * Math.cos(lat * Math.PI / 180));
    var y0 = Math.floor((lat - dLat) / CY), y1 = Math.floor((lat + dLat) / CY), x0 = Math.floor((lon - dLon) / CX), x1 = Math.floor((lon + dLon) / CX);
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { var c = grid.get(y * 10000 + x); if (c) for (var j = 0; j < c.length; j++) fn(c[j]); }
  }
  function nearCount(lat, lon, radius, cat) {
    var n = 0, kx = 111320 * Math.cos(lat * Math.PI / 180), r2 = radius * radius;
    eachNear(S.poiGrid, lat, lon, radius, function (r) {
      if (cat != null && r[2] !== cat) return;
      var dy = (r[0] - lat) * 111320, dx = (r[1] - lon) * kx;
      if (dx * dx + dy * dy <= r2) n++;
    });
    return n;
  }
  function loadPois() {
    if (S.poisP) return S.poisP;
    S.poisP = getData('data/pois.json', 90000).then(function (d) {
      S.pois = d; S.poiGrid = gridOf(d.rows, function (r) { return r[0]; }, function (r) { return r[1]; });
      NEAR = {}; SC.key = ''; S.bstats = null; AN = null;
      if (map && map.attributionControl) map.attributionControl.addAttribution(OSM_ATT);
      sortList(); renderList(); schedDraw(); renderLegend();
      if (S.sel && S.mode === 'kinnistud') showDetail(S.sel);
      if (S.mode === 'ettevotted') renderBrandPanel();
    }, function () { S.poisErr = true; if (S.mode === 'ettevotted') renderBrandPanel(); });
    return S.poisP;
  }

  // ---------------- hindamine ----------------
  var NEAR = {}, SC = { key: '' };
  function curType() { return S.f.type ? KKScore.TYPES.filter(function (t) { return t.id === S.f.type; })[0] || null : null; }
  function weightsOf(t) { var w = store('w-' + t.id); return w ? Object.assign({}, t.w, w) : t.w; }
  function cachedNear(p, r, c) {
    if (!S.poiGrid || p.lat == null) return null;
    if (p.i == null) return nearCount(p.lat, p.lon, r, c);
    var k = r + ':' + c, a = NEAR[k] || (NEAR[k] = new Int32Array(S.rows.length).fill(-1));
    if (a[p.i] < 0) a[p.i] = nearCount(p.lat, p.lon, r, c);
    return a[p.i];
  }
  function scoreOf(p, t, w) {
    return KKScore.score(p, t, S.poiGrid ? { near: function (la, lo, r, c) { return cachedNear(p, r, c); } } : null, w || weightsOf(t));
  }
  function ensureSC(t) {
    var w = weightsOf(t), key = t.id + '|' + JSON.stringify(w) + '|' + (S.poiGrid ? 1 : 0) + '|' + S.rows.length;
    if (SC.key !== key) { SC = { key: key, w: w, v: new Float32Array(S.rows.length).fill(NaN), r: new Uint8Array(S.rows.length), done: new Uint8Array(S.rows.length) }; }
    return SC;
  }
  function rowScore(p, t, sc) {
    sc = sc || ensureSC(t);
    if (!sc.done[p.i]) { var s = scoreOf(p, t, sc.w); sc.v[p.i] = s.overall == null ? NaN : s.overall; sc.r[p.i] = s.reliability; sc.done[p.i] = 1; }
    return sc.v[p.i];
  }

  // ---------------- filtrid ----------------
  function filterRows(opt) {
    var f = S.f, out = [], amin = num(f.amin), amax = num(f.amax), share = num(f.share), rect = num(f.rect) / 100, grp = num(f.group), tmin = num(f.traffic), unkT = 0, unkB = 0;
    var region = !(opt && opt.region === false), vb = f.view && map && !(opt && opt.view === false) ? map.getBounds() : null, unknown = 0;
    for (var i = 0; i < S.rows.length; i++) {
      var p = S.rows[i];
      if (f.purpose === 'ari' && !(p.ar > 0)) continue;
      if (f.purpose === 'toot' && !(p.tt > 0)) continue;
      if (f.purpose === 'both' && !(p.ar > 0 && p.tt > 0)) continue;
      if (amin > 0 && !(p.ala >= amin)) continue;
      if (tmin > 0) { if (p.tk == null) { unkT++; continue; } if (p.tk < tmin) continue; }
      if (f.empty) { if (p.bN == null) { unkB++; continue; } if (p.bN > 0 || p.bP > 0) continue; }
      if (amax > 0 && !(p.ala <= amax)) continue;
      if (region && f.mk && p.mk !== f.mk) continue;
      if (region && f.ov && p.ov !== f.ov) continue;
      if (share > 0 && !((f.purpose === 'ari' ? p.ar : f.purpose === 'toot' ? p.tt : p.ar + p.tt) >= share)) continue;
      if (f.om && p.om !== f.om) continue;
      if (grp > 0 && !(((p.gN > 1 ? p.gA : p.ala) || 0) >= grp)) continue;
      if (rect > 0) { if (p.rect == null) { unknown++; continue; } if (p.rect < rect) continue; }
      if (vb && !(p.lat != null && vb.contains([p.lat, p.lon]))) continue;
      out.push(p);
    }
    if (!opt) { S.unknownOut = unknown; S.unknownT = unkT; S.unknownB = unkB; }
    return out;
  }
  function sortList() {
    var s = S.f.sort, t = curType(), L = S.list;
    var byArea = function (a, b) { return (b.ala || 0) - (a.ala || 0) || (a.t < b.t ? -1 : 1); };
    if (s === 'score' && t) {
      var sc = ensureSC(t);
      L.forEach(function (p) { rowScore(p, t, sc); });
      var v = sc.v;
      L.sort(function (a, b) { var x = v[a.i], y = v[b.i]; if (isNaN(x)) return isNaN(y) ? byArea(a, b) : 1; if (isNaN(y)) return -1; return y - x || byArea(a, b); });
    } else if (s === 'areaA') L.sort(function (a, b) { return (a.ala || 0) - (b.ala || 0); });
    else if (s === 'group') L.sort(function (a, b) { return ((b.gN > 1 ? b.gA : b.ala) || 0) - ((a.gN > 1 ? a.gA : a.ala) || 0) || byArea(a, b); });
    else if (s === 'traffic') L.sort(function (a, b) { return (b.tk == null ? -1 : b.tk) - (a.tk == null ? -1 : a.tk) || byArea(a, b); });
    else if (s === 'tax') L.sort(function (a, b) {
      var x = a.tax > 0 && a.ala > 0 ? a.tax / a.ala : Infinity, y = b.tax > 0 && b.ala > 0 ? b.tax / b.ala : Infinity;
      return x - y || byArea(a, b);
    });
    else L.sort(byArea);
  }
  function refresh(keepLimit) {
    if (!keepLimit) S.limit = 200;
    S.list = filterRows();
    sortList();
    S.grid = gridOf(S.list, function (p) { return p.lat; }, function (p) { return p.lon; });
    var bub = {};
    S.list.forEach(function (p) {
      if (p.lat == null) return;
      var g = bub[p.mk] || (bub[p.mk] = { mk: p.mk, n: 0, la: 0, lo: 0, s: 90, w: 180, nn: -90, e: -180 });
      g.n++; g.la += p.lat; g.lo += p.lon; g.s = Math.min(g.s, p.lat); g.nn = Math.max(g.nn, p.lat); g.w = Math.min(g.w, p.lon); g.e = Math.max(g.e, p.lon);
    });
    S.bubbles = Object.keys(bub).map(function (k) { var g = bub[k]; g.lat = g.la / g.n; g.lon = g.lo / g.n; g.my = mercY(g.lat); return g; });
    renderList(); renderChips(); schedDraw(); writeHash();
    if (S.mode === 'piirkonnad') renderRegions();
    if (S.mode === 'ettevotted') renderBrandPanel();
  }
  var refreshSoon = debounce(function () { refresh(); }, 250);

  function renderList() {
    var el = $('list'), cnt = $('count'), t = curType(), h = '';
    if (t && S.rows.length) ensureSC(t);
    if (!S.rows.length) {
      cnt.textContent = S.loadErr ? 'Andmestik puudub' : 'Laadin…';
      el.innerHTML = S.loadErr ? '<div class="note">Arendusmaade andmestikku ei õnnestunud laadida. Otsing ja kaardil klõpsamine (suumil 14 ja lähemal) töötavad otse Maa- ja Ruumiameti teenusest.</div>' : '';
      return;
    }
    cnt.innerHTML = NF.format(S.list.length) + ' kinnistut <span class="src">/ ' + NF.format(S.rows.length) + '</span>';
    if (S.unknownOut) h += '<p class="src">' + NF.format(S.unknownOut) + ' üksust jäi kujufiltrist välja, sest nende kuju ei saanud arvutada.</p>';
    if (S.unknownT) h += '<p class="src">' + NF.format(S.unknownT) + ' kinnistut jäi liiklusfiltrist välja: 500 m piires pole liiklusloendusega teed.</p>';
    if (S.unknownB) h += '<p class="src">' + NF.format(S.unknownB) + ' kinnistu hoonestus on teadmata (piir muutus pärast hoonete analüüsi).</p>';
    if (S.f.sort === 'score' && !t) h += '<p class="src">Sobivuse järjestuseks vali arendustüüp. Seni on järjestus suuruse järgi.</p>';
    S.list.slice(0, S.limit).forEach(function (p) { h += itemHtml(p, t); });
    if (S.list.length > S.limit) h += '<button type="button" class="morebtn" id="more">Näita veel ' + NF.format(Math.min(200, S.list.length - S.limit)) + '</button>';
    if (!S.list.length) h += '<p class="src">Filtritele vastavaid kinnistuid ei leitud. Otsing töötab filtritest sõltumata.</p>';
    el.innerHTML = h;
  }
  function itemHtml(p, t) {
    var sc = t ? rowScore(p, t, SC.key ? SC : null) : NaN;
    return '<button type="button" class="item" data-i="' + p.i + '"><span><b>' + esc(p.adr || p.t) + '</b><br><small>' +
      esc([p.ay, p.ov].filter(Boolean).join(', ')) + ' · ' + esc(p.t) + '</small><span class="chips">' + purposeChips(p) +
      '<span class="chip m">' + esc(size(p.ala)) + '</span>' + (p.tk != null ? '<span class="chip m" title="Liiklus: ' + esc(p.tn) + '">' + NF.format(p.tk) + ' / ööp</span>' : '') +
      (p.bN === 0 && p.bP === 0 ? '<span class="chip ok2">Hooneta</span>' : p.bN > 0 ? '<span class="chip m">' + p.bN + (p.bN === 1 ? ' hoone' : ' hoonet') + '</span>' : '') +
      (p.gN > 1 ? '<span class="chip m">liidetav ' + esc(size(p.gA)) + '</span>' : '') + anchorChip(p) +
      '</span></span>' + (t ? '<span class="sc" title="Sobivus: ' + esc(t.name) + '">' + (isNaN(sc) ? '—' : Math.round(sc)) + '<small>usaldus ' + SC.r[p.i] + '%</small></span>' : '<span></span>') + '</button>';
  }
  function renderChips() {
    var f = S.f, c = [];
    if (f.purpose !== 'all') c.push(['purpose', { ari: 'ainult ärimaa', toot: 'ainult tootmismaa', both: 'äri ja tootmine koos' }[f.purpose]]);
    if (num(f.traffic) > 0) c.push(['traffic', 'liiklus ≥ ' + NF.format(num(f.traffic)) + ' / ööp']);
    if (f.empty) c.push(['empty', 'hooneta']);
    if (num(f.amin) > 0) c.push(['amin', 'vähemalt ' + size(num(f.amin))]);
    if (num(f.amax) > 0) c.push(['amax', 'kuni ' + size(num(f.amax))]);
    if (f.mk) c.push(['mk', f.mk]);
    if (f.ov) c.push(['ov', f.ov]);
    if (num(f.share) > 0) c.push(['share', 'osakaal ≥ ' + num(f.share) + '%']);
    if (f.om) c.push(['om', f.om]);
    if (num(f.rect) > 0) c.push(['rect', 'täituvus ≥ ' + num(f.rect) + '%']);
    if (num(f.group) > 0) c.push(['group', 'liidetav ≥ ' + size(num(f.group))]);
    if (f.view) c.push(['view', 'kaardil nähtav ala']);
    if (f.type) { var t = curType(); c.push(['type', 'hinnang: ' + (t ? t.name : f.type)]); }
    $('active').innerHTML = c.map(function (x) { return '<button type="button" class="chip" data-x="' + x[0] + '" aria-label="Eemalda filter: ' + esc(x[1]) + '">' + esc(x[1]) + ' ✕</button>'; }).join('');
  }
  function fillSelects() {
    var d = S.data, coll = function (a, b) { return a.localeCompare(b, 'et'); };
    $('fMk').innerHTML = '<option value="">Kõik maakonnad</option>' + d.mk.filter(Boolean).slice().sort(coll).map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('');
    $('fOm').innerHTML = '<option value="">Kõik</option>' + d.om.filter(Boolean).slice().sort(coll).map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('');
    fillOv();
  }
  function fillOv() {
    var set = new Set();
    S.rows.forEach(function (p) { if (p.ov && (!S.f.mk || p.mk === S.f.mk)) set.add(p.ov); });
    $('fOv').innerHTML = '<option value="">Kõik</option>' + Array.from(set).sort(function (a, b) { return a.localeCompare(b, 'et'); }).map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('');
    $('fOv').value = S.f.ov;
  }
  function syncControls() {
    var f = S.f;
    document.querySelectorAll('#fPurpose [data-v]').forEach(function (b) { b.setAttribute('aria-pressed', String(f.purpose === 'all' || f.purpose === 'both' || b.dataset.v === f.purpose)); });
    $('fEmpty').checked = !!f.empty;
    ['amin', 'amax', 'traffic', 'share', 'rect', 'group'].forEach(function (k) { $('f' + k.charAt(0).toUpperCase() + k.slice(1)).value = f[k]; });
    $('fMk').value = f.mk; fillOv();
    $('fOm').value = f.om; $('fType').value = f.type; $('fSort').value = f.sort; $('fView').checked = !!f.view;
  }

  // ---------------- otsing ----------------
  var SQ = { seq: 0, act: -1, opts: [] };
  function hay(p) { return p.h || (p.h = norm(p.t + ' ' + p.adr + ' ' + p.ay + ' ' + p.ov + ' ' + p.mk + ' ' + p.kin)); }
  function localSearch(raw, max) {
    var qn = norm(raw).replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(), toks = qn.split(' ').filter(Boolean), out = [];
    if (!toks.length) return out;
    for (var i = 0; i < S.rows.length && out.length < 3000; i++) {
      var p = S.rows[i], h = hay(p), ok = true, j;
      for (j = 0; j < toks.length; j++) if (h.indexOf(toks[j]) < 0) { ok = false; break; }
      if (!ok) continue;
      var a = norm(p.adr), rank = 4;
      if (p.t === raw.trim()) rank = 0; else if (a === qn) rank = 1; else if (a && qn.indexOf(a) === 0) rank = 1.5; else if (a.indexOf(toks[0]) === 0) rank = 2.5;
      for (j = 0; j < toks.length; j++) if (/^\d+[a-z]?$/.test(toks[j]) && !new RegExp('(^|[\\s/-])' + toks[j] + '($|[\\s/-])').test(a)) rank += 2;
      out.push({ p: p, rank: rank });
    }
    out.sort(function (x, y) { return x.rank - y.rank || x.p.adr.length - y.p.adr.length; });
    return out.slice(0, max);
  }
  function liveCql(raw) {
    var q = raw.trim();
    if (/^\d{5}:\d{3}:\d{4}$/.test(q)) return 'tunnus=' + lit(q);
    if (/^\d{5}:\d{3}(:\d{0,4})?$/.test(q)) return "tunnus LIKE '" + q + "%'";
    if (/^\d{5,8}$/.test(q)) return 'kinnistu=' + lit(q);
    var toks = q.split(/[\s,;]+/).filter(function (t) { return t.length >= 2 || /^\d$/.test(t); });
    if (!toks.length) return null;
    return toks.map(function (t) {
      if (/^\d+[a-zA-Z]?$/.test(t)) return 'l_aadress ILIKE ' + likePat(t, ' ');
      var x = likePat(t);
      return '(l_aadress ILIKE ' + x + ' OR ay_nimi ILIKE ' + x + ' OR ov_nimi ILIKE ' + x + ' OR mk_nimi ILIKE ' + x + ')';
    }).join(' AND ');
  }
  function onSearch() {
    var raw = $('q').value.trim(), seq = ++SQ.seq;
    clearTimeout(SQ.t);
    if (raw.length < 2) { hideSugg(); return; }
    var loc = localSearch(raw, 8);
    renderSugg(loc, raw.length >= 3 ? 'wait' : null);
    if (raw.length < 3) return;
    SQ.t = setTimeout(function () {
      var cql = liveCql(raw);
      if (!cql) { renderSugg(loc, []); return; }
      wfs(cql, { count: 10, props: PROPS }).then(function (js) {
        if (seq === SQ.seq) renderSugg(loc, (js.features || []).map(fromFeature));
      }, function () { if (seq === SQ.seq) renderSugg(loc, 'err'); });
    }, 300);
  }
  function renderSugg(loc, live) {
    var sg = $('sugg'), h = '', opts = [], seen = new Set();
    var opt = function (o, sub) {
      var k = opts.push(o) - 1, p = o.p;
      return '<button type="button" class="sg" role="option" id="sg' + k + '" data-k="' + k + '" aria-selected="false"><b>' + esc(p.adr || p.t) + '</b><small>' +
        esc([p.ay, p.ov].filter(Boolean).join(', ')) + ' · ' + esc(p.t) + ' · ' + esc(sub) + '</small></button>';
    };
    if (loc.length) {
      h += '<div class="sgh">Arendusmaad</div>';
      loc.forEach(function (x) { seen.add(x.p.t); h += opt({ kind: 'l', p: x.p }, purposeText(x.p) + ' · ' + size(x.p.ala)); });
    }
    if (Array.isArray(live)) {
      var more = live.filter(function (o) { return !seen.has(o.t); });
      if (more.length) {
        h += '<div class="sgh">Kõik katastriüksused · Maa- ja Ruumiameti teenusest</div>';
        more.forEach(function (o) { var d = S.byT.get(o.t); h += d ? opt({ kind: 'l', p: d }, purposeText(d) + ' · ' + size(d.ala)) : opt({ kind: 'w', p: o }, purposeText(o) + ' · ' + size(o.ala)); });
      }
      if (!opts.length) h += '<div class="sgh">Ei leitud. Proovi aadressi, katastritunnust või asula nime.</div>';
    } else if (live === 'wait') h += '<div class="sgh">Otsin kõigi katastriüksuste seast…</div>';
    else if (live === 'err') h += '<div class="sgh">Ametlik otsinguteenus ei vastanud. Näidatud on ainult arendusmaad.</div>';
    SQ.opts = opts; SQ.act = -1;
    sg.innerHTML = h; sg.classList.add('on'); $('q').setAttribute('aria-expanded', 'true');
    if (SQ.enter && Array.isArray(live) && opts.length) { SQ.enter = false; pickSugg(opts[0]); }
  }
  function hideSugg() { $('sugg').classList.remove('on'); $('q').setAttribute('aria-expanded', 'false'); $('q').removeAttribute('aria-activedescendant'); SQ.act = -1; }
  function moveAct(d) {
    if (!SQ.opts.length) return;
    SQ.act = (SQ.act + d + SQ.opts.length) % SQ.opts.length;
    document.querySelectorAll('#sugg .sg').forEach(function (b) { var on = +b.dataset.k === SQ.act; b.classList.toggle('act', on); b.setAttribute('aria-selected', String(on)); if (on) b.scrollIntoView({ block: 'nearest' }); });
    $('q').setAttribute('aria-activedescendant', 'sg' + SQ.act);
  }
  function pickSugg(o) {
    if (!o) return;
    hideSugg(); SQ.enter = false;
    $('q').value = o.p.adr || o.p.t;
    if (o.kind === 'l') select(o.p, { fly: true }); else openLive(o.p.t);
  }
  function openLive(t) {
    var d = S.byT.get(t);
    if (d) { select(d, { fly: true }); return Promise.resolve(); }
    toast('Laadin ametlikust teenusest…');
    return wfs('tunnus=' + lit(t), { count: 1, props: PROPS.concat('geom') }).then(function (js) {
      var f = (js.features || [])[0];
      if (!f) { toast('Katastriüksust ' + t + ' ei leitud kehtivate üksuste hulgast'); return; }
      var o = fromFeature(f); o.checked = new Date();
      select(o, { fly: true });
    }, function () { toast('Ametlik teenus ei vastanud. Proovi hiljem uuesti.'); });
  }

  // ---------------- valik ja detailvaade ----------------
  function select(p, o) {
    o = o || {};
    S.sel = p; S.mode = 'kinnistud';
    setModeUI(); showDetail(p);
    if (o.fly !== false) focusMap(p);
    writeHash(o.push !== false);
    schedDraw();
    var pn = $('panel'); if (pn) pn.scrollTop = 0;
  }
  function closeDetail() { S.sel = null; setModeUI(); writeHash(true); schedDraw(); }
  function ringsBounds(rg) {
    var s = 90, n = -90, w = 180, e = -180;
    rg.forEach(function (poly) { var r = poly[0]; for (var i = 0; i < r.length; i += 2) { w = Math.min(w, r[i]); e = Math.max(e, r[i]); s = Math.min(s, r[i + 1]); n = Math.max(n, r[i + 1]); } });
    return [[s, w], [n, e]];
  }
  function focusMap(p) {
    if (!map) return;
    var rg = ringsOf(p);
    if (rg && rg.length) map.fitBounds(ringsBounds(rg), { maxZoom: 17, padding: [40, 40] });
    else if (p.lat != null) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 16));
  }
  function kinnUrl(t) { return 'https://kinnistusraamat.rik.ee/PealeheOtsinguTulemus.aspx?lang=Est&kadasterAadress=&nimi=&regNrIsikuKood=' + encodeURIComponent(t); }
  function poiInfo(p) {
    if (!S.pois) return kv('Tegevuskohad 1 km', S.poisErr ? 'andmed puuduvad' : 'laadin…');
    if (p.lat == null) return '';
    var list = [], cats = {};
    eachNear(S.poiGrid, p.lat, p.lon, 1000, function (r) { var d = distM(p.lat, p.lon, r[0], r[1]); if (d <= 1000) { list.push([d, r]); cats[r[2]] = (cats[r[2]] || 0) + 1; } });
    list.sort(function (a, b) { return a[0] - b[0]; });
    var catTxt = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a]; }).map(function (c) { return S.pois.cats[c] + ' ' + cats[c]; }).join(', ');
    return kv('Tegevuskohad 1 km', list.length ? list.length + ' <span class="src">(' + esc(catTxt) + ')</span>' : '0 <span class="src">andmetes märgitud kohti pole</span>') +
      (list.length ? kv('Lähimad', list.slice(0, 4).map(function (x) { return esc(x[1][3]) + ' <span class="src">' + n0(x[0]) + ' m</span>'; }).join('<br>')) : '');
  }
  function trafficKv(p) {
    var has = S.data && S.data.layers && S.data.layers.traffic;
    return kv('Liiklus', p.tk != null ? NF.format(p.tk) + ' sõidukit ööpäevas <span class="src">' + esc(p.tn || 'tee') + ', ' + (p.td ? n0(p.td) + ' m kaugusel' : 'krundi piiril') + '</span>' : has ? '<span class="src">500 m piires pole liiklusloendusega teed</span>' : '<span class="src">andmed puuduvad</span>');
  }
  function buildingKv(p) {
    if (p.bN == null) return kv('Hooned', '<span class="src">' + (S.data && S.data.layers && S.data.layers.buildings ? 'teadmata (piir muutus pärast hoonete analüüsi)' : 'andmed puuduvad') + '</span>');
    if (!p.bN && !p.bP) return kv('Hooned', '<b>Hooneta</b> <span class="src">ETAK-is pole kinnistul hooneid</span>');
    return kv('Hooned', (p.bN ? p.bN + (p.bN === 1 ? ' hoone' : ' hoonet') + ', hoonealune ≈ ' + m2(p.bA) + (p.ala > 0 ? ' (' + Math.round(100 * p.bA / p.ala) + ' %)' : '') : '') +
      (p.bP ? '<br><span class="src">' + p.bP + (p.bP === 1 ? ' naaberhoone ulatub' : ' naaberhoonet ulatuvad') + ' kinnistule</span>' : ''));
  }
  function scoreTable(p) {
    var arr = KKScore.TYPES.map(function (t) { return { t: t, s: scoreOf(p, t) }; });
    arr.sort(function (a, b) { return (b.s.overall == null ? -1 : b.s.overall) - (a.s.overall == null ? -1 : a.s.overall); });
    return '<table class="t"><thead><tr><th>Arendustüüp</th><th class="n">Kokku</th><th class="n">Asukoht</th><th class="n">Arendus</th><th class="n">Usaldus</th></tr></thead><tbody>' +
      arr.map(function (x) {
        var s = x.s;
        return '<tr' + (S.f.type === x.t.id ? ' style="background:var(--gbg)"' : '') + '><td><button type="button" class="lnk" data-type="' + x.t.id + '" style="padding:0;min-height:0;text-align:left">' + esc(x.t.name) + '</button></td><td class="n"><b>' + pc(s.overall) + '</b></td><td class="n">' + pc(s.loc) + '</td><td class="n">' + pc(s.dev) + '</td><td class="n">' + s.reliability + ' %</td></tr>';
      }).join('') + '</tbody></table>';
  }
  var CALC = [['land', 'Maa hind, €'], ['gba', 'Brutopind, m²'], ['nla', 'Üüripind, m²'], ['buildCost', 'Ehitushind, €/m² brutopinda'],
    ['rent', 'Üür, €/m² kuus'], ['vacancyPct', 'Vakantsus, %'], ['opex', 'Omaniku kulud, €/m² kuus'], ['capPct', 'Väljumise tootlus, %'],
    ['targetYocPct', 'Sihttootlus kuludelt, %'], ['ltcPct', 'Laen kogumaksumusest, %'], ['ratePct', 'Intress, % aastas'], ['termYears', 'Laenu periood, aastat']];
  function showDetail(p) {
    var el = $('vDetail'), place = [p.ay, p.ov, p.mk].filter(Boolean).join(', '), cv0 = store('calc') || {}, h = '';
    var gen = S.meta && ts(S.meta.generated);
    h += '<div class="lh" style="margin-top:0"><button type="button" class="lnk" id="dBack">← Loendisse</button><span><button type="button" class="lnk" id="dCopyT">Kopeeri tunnus</button><button type="button" class="lnk" id="dCopy">Kopeeri link</button></span></div>';
    h += '<h2>' + esc(p.adr || p.t) + '</h2><div class="src">' + esc(place) + '</div><div class="chips">' + purposeChips(p) + '<span class="chip m">' + esc(size(p.ala)) + '</span></div>';
    if (p.live && !S.byT.has(p.t)) {
      h += '<div class="note">' + (p.ar > 0 || p.tt > 0 ? 'Seda üksust ei olnud viimases andmestikus (võib olla uus). Andmed on loetud otse ametlikust teenusest.' : 'See üksus ei ole äri- ega tootmismaa, seetõttu pole see arendusmaade loendis. Andmed on loetud otse ametlikust teenusest.') + '</div>';
    }
    h += aiBox(p);
    h += '<div class="box ver"><h3 style="margin-top:0">Kontrollitud andmed</h3><dl class="kv">' +
      kv('Katastritunnus', esc(p.t)) + kv('Pindala', m2(p.ala)) + kv('Sihtotstarve', esc(purposeText(p))) + kv('Omandivorm', esc(p.om || '—')) +
      kv('Kinnistu registriosa', p.kin ? '<a href="' + kinnUrl(p.t) + '" target="_blank" rel="noopener">' + esc(p.kin) + '</a>' : '—') +
      kv('Maksustamishind', p.tax != null ? eur(p.tax) + (p.ala > 0 ? ' <span class="src">' + (p.tax / p.ala).toLocaleString('et-EE', { maximumFractionDigits: 2 }) + ' €/m²</span>' : '') : '—') +
      kv('Katastrisse kantud', dt(p.reg)) + kv('Katastris muudetud', dt(p.muudet)) + '</dl>' +
      '<div class="src">Allikas: Maa- ja Ruumiamet, maakatastri avaandmed' + (p.live ? ', otsepäring' : gen ? ', andmestik ' + gen.d + ' ' + gen.t : '') +
      '. Maksustamishind on avaandmete väljast maks_hind. Ametlik kiirpäring võib näidata maamaksu arvestuses kasutatavat teistsugust väärtust.</div>' +
      '<div class="src" id="liveChk" style="margin-top:6px">Kontrollin ametlikust teenusest…</div></div>';
    if (!p.live) {
      h += '<div class="box calc"><h3 style="margin-top:0">Arvutatud näitajad</h3><dl class="kv">' +
        kv('Kuju täituvus', p.rect != null ? pct1(p.rect) + ' <span class="src">pindala ja ümbritseva ristküliku suhe</span>' : '—') +
        kv('Lühem külg', p.short != null ? '≈ ' + n0(p.short) + ' m' : '—') +
        kv('Kompaktsus', p.pp != null ? pct1(p.pp) : '—') +
        kv('Naaberüksused', p.nb.length ? p.nb.length + ' äri- või tootmismaa üksust' : 'äri- või tootmismaa naabreid pole') +
        kv('Liidetav ala', p.gN > 1 ? size(p.gA) + ' <span class="src">' + p.gN + ' üksust</span>' : '—') + trafficKv(p) + buildingKv(p) + poiInfo(p) + '</dl>' +
        (p.nb.length ? '<div class="links">' + p.nb.slice(0, 12).map(function (i) { var q = S.rows[i]; return q ? '<a href="#p=' + encodeURIComponent(q.t) + '" data-sel="' + i + '">' + esc(q.adr || q.t) + '</a>' : ''; }).join('') + '</div>' : '') +
        '<div class="src">Arvutatud katastri geomeetriast. Naaber on ühise piiripunktiga äri- või tootmismaa üksus.</div></div>';
    } else if (p.lat != null) h += '<div class="box calc"><h3 style="margin-top:0">Arvutatud näitajad</h3><dl class="kv">' + poiInfo(p) + '</dl></div>';
    h += anchorBox(p);
    h += '<div class="box"><h3 style="margin-top:0">Sobivus arendustüüpide kaupa</h3>' + scoreTable(p) +
      '<div class="src">Hinne arvestab ainult näitajaid, mille andmed on olemas. Usaldus näitab, kui suure osa kaaludest andmed katavad. Vali tüüp, et järjestada loend selle järgi.</div></div>';
    h += '<div class="box unk"><h3 style="margin-top:0">Andmed puuduvad</h3><ul class="ul">' +
      KKScore.CRITERIA.filter(function (c) { return !c.data; }).map(function (c) { return '<li>' + esc(c.name) + ': <span class="src">' + esc(c.why) + '</span></li>'; }).join('') +
      (S.pois ? '' : '<li>Tegevuskohad: <span class="src">' + (S.poisErr ? 'andmeid ei õnnestunud laadida' : 'laadin') + '</span></li>') +
      '</ul><div class="src">Puuduvad andmed ei anna hindes plusse ega miinuseid.</div></div>';
    h += '<div class="box"><h3 style="margin-top:0">Kiire tasuvusarvutus</h3><p class="src">Sisesta oma eeldused. Krundi pindala on katastrist (' + m2(p.ala) +
      '). Lubatud ehitusmahu leiad detailplaneeringust.</p><div class="grid2" id="calcIn">' +
      CALC.map(function (c) { return '<label class="f">' + esc(c[1]) + '<input inputmode="decimal" data-c="' + c[0] + '" value="' + esc(cv0[c[0]] || '') + '"></label>'; }).join('') +
      '</div><div id="calcOut" style="margin-top:8px"></div>' +
      (CFG.workspaceUrl ? '<p class="src">Täpsem kvartaalne arendusmudel on privaatsel töölaual: <a href="' + esc(CFG.workspaceUrl) + '" target="_blank" rel="noopener">Minu projektid → Arendusmudel</a>.</p>' : '') + '</div>';
    h += '<div class="links">' +
      '<a href="https://ky.kataster.ee/ky/' + encodeURIComponent(p.t) + '" target="_blank" rel="noopener">Maa-ameti kiirpäring</a>' +
      '<a href="https://xgis.maaamet.ee/xgis2/page/app/maainfo?searchid=FUUKAT101x2&amp;TUNNUS=' + encodeURIComponent(p.t) + '" target="_blank" rel="noopener">X-GIS maainfo</a>' +
      '<a href="https://xgis.maaamet.ee/xgis2/page/app/kitsendused?searchid=FUUKAT101x2&amp;TUNNUS=' + encodeURIComponent(p.t) + '" target="_blank" rel="noopener">Kitsendused</a>' +
      '<a href="' + kinnUrl(p.t) + '" target="_blank" rel="noopener">Kinnistusraamat</a>' +
      (p.lat != null ? '<a href="https://www.google.com/maps/@?api=1&amp;map_action=pano&amp;viewpoint=' + p.lat.toFixed(6) + ',' + p.lon.toFixed(6) + '" target="_blank" rel="noopener">Tänavavaade</a>' : '') +
      '</div>';
    el.innerHTML = h;
    calcRun(p, true);
    liveCheck(p);
  }
  function calcRun(p, quiet) {
    var v = {}, out = $('calcOut'); if (!out) return;
    document.querySelectorAll('#calcIn input').forEach(function (i) { v[i.dataset.c] = i.value.trim(); });
    if (!quiet) store('calc', v);
    var need = ['gba', 'nla', 'buildCost', 'rent'].filter(function (k) { return !(num(v[k]) > 0); });
    if (need.length) { out.innerHTML = '<p class="src">Arvutuseks täida vähemalt brutopind, üüripind, ehitushind ja üür.</p>'; return; }
    var nla = num(v.nla), m = KKFinance.model({ land: num(v.land) || 0, gba: num(v.gba), nla: nla, buildCost: num(v.buildCost),
      tenants: [{ name: 'Üüripind', area: nla, rent: num(v.rent) }], vacancyPct: num(v.vacancyPct) || 0, opex: num(v.opex) || 0,
      capPct: num(v.capPct) || 0, targetYocPct: num(v.targetYocPct) || 0, ltcPct: num(v.ltcPct) || 0, ratePct: num(v.ratePct) || 0,
      termYears: num(v.termYears) || 0, horizon: 10 });
    out.innerHTML = '<dl class="kv">' + kv('Kogumaksumus', eur(m.tdc)) + kv('Puhas üüritulu (NOI)', eur(m.noi) + ' aastas') + kv('Tootlus kuludelt', pct1(m.yoc)) +
      kv('Väärtus', m.value > 0 ? eur(m.value) : '—') + kv('Arenduskasum', isFinite(m.profit) ? eur(m.profit) + ' <span class="src">' + pct1(m.profitOnCost) + ' kuludelt</span>' : '—') +
      kv('Maa hind sihttootlusega', isFinite(m.maxLandYoc) ? eur(m.maxLandYoc) + (p.ala > 0 ? ' <span class="src">' + (m.maxLandYoc / p.ala).toLocaleString('et-EE', { maximumFractionDigits: 1 }) + ' €/m²</span>' : '') : '—') +
      kv('Laenukate (DSCR)', isFinite(m.dscr) ? m.dscr.toLocaleString('et-EE', { maximumFractionDigits: 2 }) : '—') +
      kv('Omakapitali IRR, 10 a', isFinite(m.equityIrr) ? pct1(m.equityIrr) : '—') + '</dl>' +
      (m.warnings.length ? '<div class="note">' + m.warnings.map(esc).join('<br>') + '</div>' : '') +
      '<p class="src">Arvutus kasutab sinu sisestatud eeldusi. Need salvestuvad ainult selles brauseris.</p>';
  }
  function liveCheck(p) {
    var el = $('liveChk'); if (!el) return;
    if (p.live) { var tm = (p.checked || new Date()).toLocaleTimeString('et-EE', { hour: '2-digit', minute: '2-digit' }); el.innerHTML = '<span class="ok">✓ Loetud otse ametlikust teenusest kell ' + tm + '.</span>'; return; }
    var c = S.live[p.t];
    if (c && Date.now() - c.at < 300000) { el.innerHTML = c.html; return; }
    var my = p;
    wfs('tunnus=' + lit(p.t), { count: 1, props: PROPS.concat('geom') }).then(function (js) {
      var f = (js.features || [])[0], html;
      if (!f) html = '<span class="dif">Üksust ei leitud praegu kehtivate üksuste hulgast.</span> See võib olla pärast andmestiku koostamist jagatud, liidetud või lõpetatud.';
      else {
        var o = fromFeature(f), d = [];
        if (Math.round(o.ala) !== Math.round(p.ala)) d.push('pindala ' + m2(p.ala) + ' → ' + m2(o.ala));
        if (o.ar !== p.ar || o.tt !== p.tt) d.push('sihtotstarve ' + purposeText(p) + ' → ' + purposeText(o));
        if ((o.om || '') !== (p.om || '')) d.push('omandivorm ' + (p.om || '—') + ' → ' + (o.om || '—'));
        if (String(o.kin || '') !== String(p.kin || '')) d.push('kinnistu ' + (p.kin || '—') + ' → ' + (o.kin || '—'));
        if ((o.tax == null ? null : Math.round(o.tax)) !== (p.tax == null ? null : Math.round(p.tax))) d.push('maksustamishind ' + eur(p.tax) + ' → ' + eur(o.tax));
        if ((o.adr || '') !== (p.adr || '')) d.push('aadress ' + (p.adr || '—') + ' → ' + (o.adr || '—'));
        if (o.rings && o.rings.length && !ringsOf(p)) { p.rings = o.rings; schedDraw(); }
        var tm2 = new Date().toLocaleTimeString('et-EE', { hour: '2-digit', minute: '2-digit' });
        html = d.length ? '<span class="dif">Ametlikus teenuses on pärast andmestiku koostamist muutunud:</span> ' + esc(d.join('; ')) + '. Järgmine igapäevane uuendus toob muudatuse ka loendisse.'
          : '<span class="ok">✓ Kontrollitud otse ametlikust teenusest kell ' + tm2 + ': andmed kattuvad.</span>';
      }
      S.live[p.t] = { at: Date.now(), html: html };
      if (S.sel === my && $('liveChk')) $('liveChk').innerHTML = html;
    }, function () { if (S.sel === my && $('liveChk')) $('liveChk').textContent = 'Ametlikku teenust ei õnnestunud praegu kontrollida. Näidatud on andmestiku seis.'; });
  }

  // ---------------- piirkonnad ----------------
  function median(a) { if (!a.length) return NaN; a.sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  function renderRegions() {
    var el = $('vRegions'); if (!el || S.mode !== 'piirkonnad') return;
    if (!S.rows.length) { el.innerHTML = '<h2>Piirkonnad</h2><p class="src">' + (S.loadErr ? 'Arendusmaade andmestik puudub.' : 'Laadin…') + '</p>'; return; }
    var lvl = S.f.mk ? 'ov' : 'mk', groups = new Map();
    filterRows({ region: false, view: false }).forEach(function (p) {
      if (S.f.mk && p.mk !== S.f.mk) return;
      var k = p[lvl] || '—', g = groups.get(k);
      if (!g) groups.set(k, g = { k: k, n: 0, ar: 0, tt: 0, sum: 0, big: 0, a: [], s: 90, w: 180, nn: -90, e: -180 });
      g.n++; if (p.ar > 0) g.ar++; if (p.tt > 0) g.tt++; g.sum += p.ala || 0; if (p.ala >= 10000) g.big++; if (p.ala > 0) g.a.push(p.ala);
      if (p.lat != null) { g.s = Math.min(g.s, p.lat); g.nn = Math.max(g.nn, p.lat); g.w = Math.min(g.w, p.lon); g.e = Math.max(g.e, p.lon); }
    });
    var arr = Array.from(groups.values()).sort(function (a, b) { return b.n - a.n; });
    S.regionGroups = arr;
    var h = '<div class="lh" style="margin-top:0"><h2>Piirkonnad</h2>' + (S.f.mk ? '<button type="button" class="lnk" id="rUp">← Kõik maakonnad</button>' : '') + '</div>' +
      '<p class="src">' + (S.f.mk ? esc(S.f.mk) + ': omavalitsused' : 'Maakonnad') + ' kehtivate filtrite järgi. Vali rida, et kitsendada.</p>' +
      '<table class="t"><thead><tr><th>' + (lvl === 'mk' ? 'Maakond' : 'Omavalitsus') + '</th><th class="n">Kinnistuid</th><th class="n">Äri</th><th class="n">Tootmis</th><th class="n">Pindala</th><th class="n">Mediaan</th><th class="n">≥ 1 ha</th></tr></thead><tbody>' +
      arr.map(function (g, i) {
        return '<tr><td><button type="button" class="lnk" data-rg="' + i + '" style="padding:0;min-height:0;text-align:left">' + esc(g.k) + '</button></td><td class="n">' + n0(g.n) + '</td><td class="n">' + n0(g.ar) + '</td><td class="n">' + n0(g.tt) + '</td><td class="n">' + esc(size(g.sum)) + '</td><td class="n">' + esc(size(median(g.a))) + '</td><td class="n">' + n0(g.big) + '</td></tr>';
      }).join('') + '</tbody></table>';
    h += '<h3>Muutused katastris</h3>';
    if (S.changes && S.changes.length) {
      h += '<table class="t"><thead><tr><th>Uuendus</th><th class="n">Lisandus</th><th class="n">Kadus</th><th class="n">Muutus</th><th class="n">Sihtotstarve</th></tr></thead><tbody>' +
        S.changes.slice(0, 10).map(function (c) { return '<tr><td>' + dt(c.date) + (c.mode ? ' <span class="src">' + esc(c.mode) + '</span>' : '') + '</td><td class="n">' + n0(c.added) + '</td><td class="n">' + n0(c.removed) + '</td><td class="n">' + n0(c.changed) + '</td><td class="n">' + n0((c.purposeChanges || []).length) + '</td></tr>'; }).join('') + '</tbody></table>';
      var pcs = S.changes[0].purposeChanges || [];
      if (pcs.length) h += '<p class="src">Viimases uuenduses muutus sihtotstarve: ' + pcs.slice(0, 20).map(function (x) { return '<a href="#p=' + encodeURIComponent(x[0]) + '" data-live="' + esc(x[0]) + '">' + esc(x[0]) + '</a>'; }).join(', ') + '</p>';
    } else h += '<p class="src">Muutuste ajalugu koguneb igapäevaste uuenduste käigus.</p>';
    h += '<div class="box unk"><h3 style="margin-top:0">Veel puudu</h3><p class="src" style="margin:0">Sõiduaja analüüs (5–30 minutit), elanike arv teeninduspiirkonnas ja liiklussagedus vajavad teedevõrgu, rahvastikuruudustiku ja liiklusloenduse andmeid. Need lisanduvad järgmises etapis. Seni neid hinnetes ei arvestata.</p></div>';
    el.innerHTML = h;
  }
  function pickRegion(g) {
    if (!S.f.mk) { S.f.mk = g.k; S.f.ov = ''; }
    else { S.f.ov = g.k; S.mode = 'kinnistud'; setModeUI(); }
    syncControls(); refresh();
    if (map && g.s <= g.nn) map.fitBounds([[g.s, g.w], [g.nn, g.e]], { padding: [30, 30], maxZoom: 14 });
  }

  // ---------------- ettevõtted (brändid) ----------------
  function brandStats() {
    if (S.bstats) return S.bstats;
    var P = S.pois, m = new Map();
    P.rows.forEach(function (r) {
      if (!(r[4] >= 0)) return;
      var s = m.get(r[4]);
      if (!s) m.set(r[4], s = { id: r[4], name: P.brands[r[4]], n: 0, cats: {} });
      s.n++; if (r[6] === 1) s.ov = (s.ov || 0) + 1; s.cats[r[2]] = (s.cats[r[2]] || 0) + 1;
      if (P.official && P.official[s.name]) s.off = P.official[s.name];
    });
    var arr = Array.from(m.values());
    arr.forEach(function (s) { s.cat = +Object.keys(s.cats).sort(function (a, b) { return s.cats[b] - s.cats[a]; })[0]; s.nn = norm(s.name); });
    arr.sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name, 'et'); });
    return (S.bstats = arr);
  }
  function brandPts() { if (!S.brand || !S.pois) return []; var id = S.pois.brands.indexOf(S.brand); return id < 0 ? [] : S.pois.rows.filter(function (r) { return r[4] === id; }); }
  function nearestMk(lat, lon) {
    if (!S.allGrid) S.allGrid = gridOf(S.rows, function (p) { return p.lat; }, function (p) { return p.lon; });
    var best = null, bd = Infinity;
    eachNear(S.allGrid, lat, lon, 6000, function (p) { var d = distM(lat, lon, p.lat, p.lon); if (d < bd) { bd = d; best = p; } });
    return best ? best.mk : '';
  }
  function renderBrandPanel() {
    var el = $('vBrands'); if (!el || S.mode !== 'ettevotted') return;
    var lay = S.meta && (S.meta.layers || []).filter(function (l) { return l.id === 'pois'; })[0], when = lay && ts(lay.lastSuccess);
    if (!S.pois) {
      el.innerHTML = '<h2>Ettevõtted</h2><p class="src">' + (S.poisErr ? 'Tegevuskohtade andmeid ei õnnestunud laadida.' : 'Laadin tegevuskohti…') + '</p>';
      if (!S.poisErr) loadPois();
      return;
    }
    if (S.brand) { renderBrandDetail(el); return; }
    var st = brandStats(), qn = norm(S.brandQ), list = st.filter(function (s) { return (!qn || s.nn.indexOf(qn) >= 0) && (S.brandCat === '' || s.cat === +S.brandCat); });
    el.innerHTML = '<h2>Ettevõtted ja brändid</h2><p class="src">Tegevuskohad: ' + NF.format(S.pois.rows.length) + ' kohta, ' + NF.format(st.length) + ' brändi' + (when ? ', seis ' + when.d : '') +
      '. Märgisega „ametlik“ kettide asukohad on keti enda kodulehe nimekirjast (' + NF.format(Object.keys(S.pois.official || {}).length) + ' ketti). Teiste allikas on OpenStreetMap; tuntud kettide puuduvad asukohad on lisatud Overture Mapsist, ketid on tuvastatud ka nime järgi (nt „Coop Konsum“ → Coop) ja sama koha topeltkirjed ühendatud.</p>' +
      '<div class="grid2"><label class="f">Otsi brändi<input id="bQ" type="search" value="' + esc(S.brandQ) + '" placeholder="nt Rimi, Bauhof"></label><label class="f">Valdkond<select id="bCat"><option value="">Kõik</option>' +
      S.pois.cats.map(function (c, i) { return '<option value="' + i + '"' + (String(i) === S.brandCat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label></div>' +
      '<table class="t" style="margin-top:8px"><thead><tr><th>Bränd</th><th>Valdkond</th><th class="n">Asukohti</th></tr></thead><tbody>' +
      list.slice(0, 150).map(function (s) { return '<tr><td><button type="button" class="lnk" data-brand="' + esc(s.name) + '" style="padding:0;min-height:0;text-align:left">' + esc(s.name) + '</button></td><td>' + esc(S.pois.cats[s.cat] || '') + '</td><td class="n">' + n0(s.n) + (s.off ? ' <span class="offb" title="keti kodulehe nimekiri">ametlik</span>' : s.ov ? ' <span class="src" title="neist Overture Mapsist">(' + s.ov + ' Overture)</span>' : '') + '</td></tr>'; }).join('') +
      '</tbody></table>' + (list.length > 150 ? '<p class="src">Näidatud 150 / ' + list.length + '. Täpsusta otsingut.</p>' : '') + (!list.length ? '<p class="src">Ei leitud.</p>' : '');
  }
  function renderBrandDetail(el) {
    var pts = brandPts(), byMk = {}, t = curType(), R = S.brandR * 1000;
    if (!pts.length) { S.brand = null; renderBrandPanel(); return; }
    pts.forEach(function (r) { var k = nearestMk(r[0], r[1]) || 'määramata'; byMk[k] = (byMk[k] || 0) + 1; });
    var bg = gridOf(pts, function (r) { return r[0]; }, function (r) { return r[1]; }), cand = [];
    S.list.forEach(function (p) {
      if (p.lat == null) return;
      var dmin = Infinity;
      eachNear(bg, p.lat, p.lon, R, function (r) { var d = distM(p.lat, p.lon, r[0], r[1]); if (d < dmin) dmin = d; });
      if (dmin > R) cand.push(p);
    });
    var sc = t ? ensureSC(t) : null;
    if (t) cand.sort(function (a, b) { var x = rowScore(a, t, sc), y = rowScore(b, t, sc); return (isNaN(y) ? -1 : y) - (isNaN(x) ? -1 : x) || (b.ala || 0) - (a.ala || 0); });
    else cand.sort(function (a, b) { return (b.ala || 0) - (a.ala || 0); });
    var st = brandStats().filter(function (s) { return s.name === S.brand; })[0];
    el.innerHTML = '<div class="lh" style="margin-top:0"><button type="button" class="lnk" id="bBack">← Kõik brändid</button></div><h2>' + esc(S.brand) + '</h2>' +
      '<p class="src">' + esc(st ? S.pois.cats[st.cat] : '') + ' · ' + NF.format(pts.length) + ' asukohta' + (st && st.off ? ' (keti kodulehe nimekiri' + (st.off.via === 'atp' ? ' All the Places kaudu' : '') + (ts(st.off.at) ? ', seis ' + ts(st.off.at).d : '') + ')' : st && st.ov ? ' (OpenStreetMap ' + (pts.length - st.ov) + ', Overture Maps ' + st.ov + ')' : ' (OpenStreetMap)') + '</p>' +
      '<h3>Asukohad maakonniti</h3><table class="t"><tbody>' + Object.keys(byMk).sort(function (a, b) { return byMk[b] - byMk[a]; }).map(function (k) { return '<tr><td>' + esc(k) + '</td><td class="n">' + byMk[k] + '</td></tr>'; }).join('') +
      '</tbody></table><p class="src">Maakond on määratud lähima arendusmaa järgi, seega ligikaudne.</p>' +
      '<h3>Laienemisvõimalused</h3><p class="src">Praeguse filtriga arendusmaad, mille <select id="bR" aria-label="Raadius" style="width:auto;min-height:32px;padding:2px 6px">' +
      [3, 5, 10, 20, 30].map(function (r) { return '<option' + (r === S.brandR ? ' selected' : '') + '>' + r + '</option>'; }).join('') +
      '</select> km raadiuses selle brändi asukohta pole. Järjestus: ' + (t ? 'sobivus (' + esc(t.name) + ')' : 'suurus. Vali arendustüüp, et järjestada sobivuse järgi') + '.</p>' +
      '<p><b>' + NF.format(cand.length) + '</b> kinnistut</p><div id="bList">' + cand.slice(0, 40).map(function (p) { return itemHtml(p, t); }).join('') + '</div>';
  }

  // ---------------- olek ja andmeallikad ----------------
  function renderStatusBtn() {
    var b = $('statusBtn'), m = S.meta;
    var ic = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6M12 7.5v.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
    if (!m) { b.innerHTML = ic + '<span class="sbt">Andmete seis</span>'; b.setAttribute('aria-label', 'Andmete seis'); b.classList.add('warn'); b.title = 'Andmestiku kirjeldust ei õnnestunud laadida'; return; }
    var x = ts(m.generated), age = (Date.now() - new Date(m.generated).getTime()) / 36e5;
    b.innerHTML = ic + '<span class="sbt">Andmed ' + (x ? x.d : '') + '</span>'; b.setAttribute('aria-label', 'Andmete seis' + (x ? ', ' + x.d : ''));
    b.classList.toggle('warn', !(age < 36) || (m.layers || []).some(function (l) { return l.status && l.status !== 'ok'; }));
    b.title = 'Andmestik koostatud ' + (x ? x.d + ' ' + x.t : '');
  }
  function renderStatus() {
    var m = S.meta, h = '';
    if (!m) h += '<div class="note">Andmestiku kirjeldust (data/meta.json) ei õnnestunud laadida. Otsing ja kaardil klõpsamine kasutavad otse ametlikku teenust.</div>';
    else {
      var x = ts(m.generated), age = (Date.now() - new Date(m.generated).getTime()) / 36e5;
      h += '<p>Andmestik koostati <b>' + (x ? x.d + ' kell ' + x.t : '—') + '</b> (Eesti aeg). Uuendus käib automaatselt iga päev. Kui uuendus ebaõnnestub, jääb lehele viimane kontrollitud andmestik.</p>';
      if (!(age < 36)) h += '<div class="note">Viimane edukas uuendus on vanem kui 36 tundi. Automaatne uuendus võib olla katkenud.</div>';
      h += '<table class="t"><thead><tr><th>Andmed</th><th>Seis</th><th>Viimati uuendatud</th><th class="n">Arv</th></tr></thead><tbody>' +
        (m.layers || []).map(function (l) {
          var st = l.status === 'ok' ? '<span class="chip">korras</span>' : l.status === 'vana' ? '<span class="chip w">vana seis</span>' : '<span class="chip w">' + esc(l.status || '—') + '</span>';
          var y = ts(l.lastSuccess);
          return '<tr><td><b>' + esc(l.name) + '</b><br><span class="src">' + (l.url ? '<a href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.source) + '</a>' : esc(l.source || '')) + '. ' + esc(l.coverage || '') + (l.error ? ' ' + esc(l.error) : '') + '</span></td><td>' + st +
            (l.live ? '<br><span class="src">otse teenusest</span>' : '') + '</td><td>' + (y ? y.d + ' ' + y.t : l.live ? 'reaalajas' : '—') + '</td><td class="n">' + (l.count != null ? n0(l.count) : '') + (l.official != null ? '<br><span class="src">ametlik ' + n0(l.official) + '</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>';
      if (m.validation) h += '<h3>Kontrollid enne avaldamist</h3><ul class="ul">' + (m.validation.checks || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>';
    }
    h += '<p><button type="button" id="chkNow">Võrdle ametliku arvuga praegu</button> <span id="chkOut" class="src"></span></p>';
    h += '<h3>Teadaolevad piirangud</h3><ul class="ul">' + KKScore.CRITERIA.filter(function (c) { return !c.data; }).map(function (c) { return '<li>' + esc(c.name) + ': <span class="src">' + esc(c.why) + '</span></li>'; }).join('') +
      '<li>Maksustamishind: <span class="src">avaandmete väli maks_hind võib erineda kiirpäringus näidatud väärtusest (nt 66201:001:0582 puhul 58 813 € ja 33 443 €, kontrollitud 20.12.2026).</span></li>' +
      '<li>Tegevuskohad: <span class="src">Suuremate kettide asukohad tulevad iga päev keti enda kodulehe nimekirjast (või All the Places kaudu, mis kogub kettide kodulehtede andmeid). Teised kohad on OpenStreetMapist (vabatahtlike kaart), tuntud kettide puuduvad asukohad Overture Mapsist. Mõni kett (nt K-Rauta, Bauhaus, Espak, 24-7 Fitness) ei luba oma lehte automaatselt lugeda; nende andmed on avaandmetest.</span></li></ul>';
    if (CRYPT) h += '<h3>Ligipääs</h3><p class="src">Andmed on krüpteeritud ja avanevad ainult parooliga.' + (remembered() ? ' Parool on selles seadmes meelde jäetud.' : '') + '</p><p><button type="button" id="forget">Unusta parool selles seadmes</button></p>';
    h += '<h3>Allikad ja litsentsid</h3><p class="src">Maakataster, aluskaart, ortofoto ja katastripiirid: © Maa- ja Ruumiamet. Tegevuskohad: © OpenStreetMapi kaastöölised, ODbL; © Overture Maps Foundation, CDLA Permissive 2.0; kettide kodulehed; All the Places, CC0. Lehe kood ja töötlus: Krundikaart.</p>';
    $('statusBody').innerHTML = h;
  }
  function checkNow() {
    var o = $('chkOut'); o.textContent = 'Küsin…';
    wfs(CQL_DEV, { count: 1, props: ['tunnus'] }).then(function (js) {
      var n = js.numberMatched != null ? js.numberMatched : js.totalFeatures;
      o.innerHTML = 'Ametlik arv praegu: <b>' + n0(n) + '</b>, andmestikus ' + n0(S.rows.length) + (n === S.rows.length ? ' ✓' : '. Erinevus jõuab loendisse järgmise uuendusega.');
    }, function () { o.textContent = 'Ametlik teenus ei vastanud.'; });
  }

  // ---------------- kaalud ----------------
  function openWeights() {
    var t = curType();
    if (!t) { toast('Vali esmalt arendustüüp'); $('fType').focus(); return; }
    var w = weightsOf(t);
    $('dWeightsT').textContent = 'Hindamise kaalud: ' + t.name;
    $('weightsBody').innerHTML = '<p class="src">Kaal 0 jätab näitaja välja. Näitajad, mille andmed puuduvad, ei mõjuta hinnet enne andmete lisandumist.</p>' +
      KKScore.CRITERIA.map(function (c) {
        var v = +w[c.id] || 0;
        return '<div class="wrow"><span>' + esc(c.name) + (c.data ? '' : '<br><small class="src">Andmed puuduvad: ' + esc(c.why) + '</small>') + '</span><input type="range" min="0" max="5" step="1" value="' + v + '" data-w="' + c.id + '" aria-label="' + esc(c.name) + '"' + (c.data ? '' : ' disabled') + '><b>' + v + '</b></div>';
      }).join('') + '<p><button type="button" id="wReset">Taasta vaikekaalud</button></p>';
    $('dWeights').showModal();
  }
  function saveWeights() {
    var t = curType(); if (!t) return;
    var w = {};
    document.querySelectorAll('#weightsBody [data-w]').forEach(function (i) { if (+i.value !== +t.w[i.dataset.w]) w[i.dataset.w] = +i.value; });
    store('w-' + t.id, Object.keys(w).length ? w : null);
    refresh(true);
    if (S.sel) showDetail(S.sel);
  }

  // ---------------- CSV ----------------
  function csvCell(v) {
    if (v == null || (typeof v === 'number' && !isFinite(v))) return '';
    if (typeof v === 'number') return String(v).replace('.', ',');
    v = String(v);
    return /[;"\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function csvExport() {
    if (!S.list.length) { toast('Loend on tühi'); return; }
    var t = curType(), w = t && weightsOf(t);
    var head = ['Katastritunnus', 'Aadress', 'Asustusüksus', 'Omavalitsus', 'Maakond', 'Ärimaa %', 'Tootmismaa %', 'Muud sihtotstarbed', 'Pindala m²', 'Omandivorm',
      'Kinnistu registriosa', 'Maksustamishind € (avaandmete väli)', 'Kompaktsus', 'Kuju täituvus', 'Lühem külg m', 'Liidetav ala m²', 'Liidetavaid üksusi', 'Liiklus, sõidukit ööpäevas', 'Kaugus teest m', 'Tee', 'Hooneid', 'Hoonealune m²', 'Naaberhooneid ulatub', 'Katastris muudetud', 'Laiuskraad', 'Pikkuskraad'];
    if (t) head.push('Sobivus: ' + t.name + ' %', 'Asukoht %', 'Arendus %', 'Hinde usaldus %');
    var lines = [head.map(csvCell).join(';')];
    S.list.forEach(function (p) {
      var r = [p.t, p.adr, p.ay, p.ov, p.mk, p.ar, p.tt, p.muud, p.ala, p.om, p.kin, p.tax, p.pp, p.rect, p.short, p.gN > 1 ? p.gA : null, p.gN, p.tk, p.td, p.tn, p.bN, p.bA, p.bP, p.muudet, p.lat, p.lon];
      if (t) { var s = scoreOf(p, t, w); r.push(s.overall, s.loc, s.dev, s.reliability); }
      lines.push(r.map(csvCell).join(';'));
    });
    var gen = S.meta && S.meta.generated ? String(S.meta.generated).slice(0, 10) : new Date().toISOString().slice(0, 10);
    download('\ufeff' + lines.join('\r\n') + '\r\n', 'krundikaart-' + gen + '.csv', 'text/csv;charset=utf-8');
    toast('CSV: ' + NF.format(S.list.length) + ' rida');
  }

  // ---------------- URL ja ajalugu ----------------
  function filterDiff() {
    var d = {};
    Object.keys(DEF).forEach(function (k) { if (S.f[k] !== DEF[k] && !(S.f[k] === '' && DEF[k] === '')) d[k] = S.f[k]; });
    return Object.keys(d).length ? JSON.stringify(d) : '';
  }
  function writeHash(push) {
    var parts = [];
    if (S.sel) parts.push('p=' + encodeURIComponent(S.sel.t));
    if (S.mode !== 'kinnistud') parts.push('m=' + S.mode);
    var fd = filterDiff(); if (fd) parts.push('f=' + encodeURIComponent(fd));
    if (S.brand && S.mode === 'ettevotted') parts.push('b=' + encodeURIComponent(S.brand));
    var h = parts.length ? '#' + parts.join('&') : '';
    if (h === (location.hash || '')) return;
    try { history[push ? 'pushState' : 'replaceState'](null, '', h || location.pathname + location.search); } catch (e) { /* ignore */ }
  }
  function parseHash() {
    var o = {};
    (location.hash || '').replace(/^#/, '').split('&').forEach(function (kv2) { var i = kv2.indexOf('='); if (i > 0) o[kv2.slice(0, i)] = decodeURIComponent(kv2.slice(i + 1)); });
    return o;
  }
  function applyHash(phase, o0) {
    var o = o0 || parseHash();
    if (phase !== 'sel') {
      var f = Object.assign({}, DEF);
      if (o.f) { try { var x = JSON.parse(o.f); Object.keys(DEF).forEach(function (k) { if (x[k] != null) f[k] = typeof DEF[k] === 'boolean' ? !!x[k] : String(x[k]); }); } catch (e) { /* vigane link */ } }
      S.f = f;
      S.mode = ['kinnistud', 'piirkonnad', 'ettevotted'].indexOf(o.m) >= 0 ? o.m : 'kinnistud';
      S.brand = o.b || null;
    }
    if (phase === 'init') return;
    if (o.p) {
      if (!S.sel || S.sel.t !== o.p) { var d = S.byT.get(o.p); if (d) select(d, { push: false }); else if (/^\d{5}:\d{3}:\d{4}$/.test(o.p)) openLive(o.p); }
    } else if (S.sel) { S.sel = null; }
    setModeUI();
  }

  // ---------------- kaart ----------------
  var EE_VIEW = [[57.5, 21.7], [59.8, 28.3]];
  function initMap() {
    if (!window.L) { $('map').innerHTML = '<div class="note" style="margin:16px">Kaarditeeki ei õnnestunud laadida. Otsing ja loend töötavad.</div>'; return; }
    map = L.map('map', { zoomControl: false, minZoom: 6, maxZoom: 19, maxBounds: [[56.6, 20.2], [60.4, 29.6]], maxBoundsViscosity: 0.6 });
    map.fitBounds(EE_VIEW);
    // suumi- ja „Kogu Eesti“ nupud paremas alanurgas, kus need ei jää kaardinuppude ega legendi alla
    var Home = L.Control.extend({ options: { position: 'bottomright' }, onAdd: function () {
      var bar = L.DomUtil.create('div', 'leaflet-bar leaflet-control kk-home'), a = L.DomUtil.create('a', '', bar);
      a.href = '#'; a.title = 'Kogu Eesti'; a.setAttribute('role', 'button'); a.setAttribute('aria-label', 'Näita kogu Eestit');
      a.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      L.DomEvent.disableClickPropagation(bar);
      L.DomEvent.on(a, 'click', function (e) { L.DomEvent.preventDefault(e); map.flyToBounds(EE_VIEW, { duration: 0.6 }); });
      return bar;
    } });
    new Home().addTo(map);
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Suumi sisse', zoomOutTitle: 'Suumi välja' }).addTo(map);
    layers.kaart = L.tileLayer(TILES + 'kaart@GMC/{z}/{x}/{y}.png', { tms: true, maxNativeZoom: 18, maxZoom: 19, attribution: ATT });
    layers.foto = L.tileLayer(TILES + 'foto@GMC/{z}/{x}/{y}.jpg', { tms: true, maxNativeZoom: 18, maxZoom: 19, attribution: ATT });
    layers.hyb = L.tileLayer(TILES + 'hybriid@GMC/{z}/{x}/{y}.png', { tms: true, maxNativeZoom: 18, maxZoom: 19 });
    layers.cad = L.tileLayer.wms(WMS, { layers: 'kataster:ky_kehtiv', format: 'image/png', transparent: true, minZoom: 14, maxZoom: 19, opacity: 0.85 });
    layers.kaart.addTo(map);
    if (S.cadOn) layers.cad.addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:absolute;left:0;top:0;z-index:450;pointer-events:none';
    map.getContainer().appendChild(cv);
    g2 = cv.getContext('2d');
    legend = document.createElement('div'); legend.className = 'legend'; map.getContainer().appendChild(legend);
    L.DomEvent.disableClickPropagation(legend); L.DomEvent.disableScrollPropagation(legend);
    renderLegend();
    map.on('move zoom resize viewreset', schedDraw);
    map.on('zoomstart', function () { cv.style.opacity = '0'; });
    map.on('zoomend', function () { cv.style.opacity = '1'; schedDraw(); });
    map.on('moveend', function () { loadGeomInView(); if (S.f.view) refreshSoon(); });
    map.on('click', onMapClick);
    map.on('mousemove', debounce(function (e) { map.getContainer().style.cursor = hitParcel(e.containerPoint) ? 'pointer' : ''; }, 40));
    schedDraw();
  }
  function loadTraffic() {
    if (S.trafficP) return S.trafficP;
    S.trafficP = getData('data/traffic.json', 90000).then(function (d) {
      S.traffic = d.rows.map(function (r) {
        var c = r[2], xs = [], ys = [], s = 90, n = -90, w = 180, e = -180;
        for (var i = 0; i < c.length; i += 2) { xs.push(c[i]); ys.push(mercY(c[i + 1])); w = Math.min(w, c[i]); e = Math.max(e, c[i]); s = Math.min(s, c[i + 1]); n = Math.max(n, c[i + 1]); }
        return { k: r[0], n: d.names[r[1]] || '', xs: xs, ys: ys, bb: [s, w, n, e] };
      }).sort(function (a, b) { return a.k - b.k; });
      renderLegend(); schedDraw();
    }, function () { S.trafficErr = true; renderLegend(); toast('Liiklusandmeid ei õnnestunud laadida'); });
    return S.trafficP;
  }
  function drawTraffic(b, z) {
    g2.lineCap = 'round'; g2.lineJoin = 'round';
    var f = z >= 14 ? 1.5 : z >= 12 ? 1.15 : z <= 9 ? 0.6 : 0.85;
    S.traffic.forEach(function (r) {
      if (z <= 9 && r.k < 3000) return;
      if (r.bb[2] < b.s || r.bb[0] > b.n || r.bb[3] < b.w || r.bb[1] > b.e) return;
      var c = tcls(r.k);
      g2.beginPath();
      for (var i = 0; i < r.xs.length; i++) { var x = PJ.x0 + PJ.ax * (r.xs[i] - PJ.lon0), y = PJ.y0 + PJ.ay * (r.ys[i] - PJ.my0); if (i) g2.lineTo(x, y); else g2.moveTo(x, y); }
      g2.strokeStyle = c[1]; g2.globalAlpha = 0.9; g2.lineWidth = c[2] * f; g2.stroke(); g2.globalAlpha = 1;
    });
  }
  function hitTraffic(cp) {
    var best = null, bd = 81, ll = map.containerPointToLatLng(cp), tol = 0.01;
    S.traffic.forEach(function (r) {
      if (ll.lat < r.bb[0] - tol || ll.lat > r.bb[2] + tol || ll.lng < r.bb[1] - tol * 2 || ll.lng > r.bb[3] + tol * 2) return;
      for (var i = 1; i < r.xs.length; i++) {
        var x1 = PJ.x0 + PJ.ax * (r.xs[i - 1] - PJ.lon0), y1 = PJ.y0 + PJ.ay * (r.ys[i - 1] - PJ.my0), x2 = PJ.x0 + PJ.ax * (r.xs[i] - PJ.lon0), y2 = PJ.y0 + PJ.ay * (r.ys[i] - PJ.my0);
        var dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((cp.x - x1) * dx + (cp.y - y1) * dy) / L2)) : 0;
        var ex = x1 + t * dx - cp.x, ey = y1 + t * dy - cp.y, d = ex * ex + ey * ey;
        if (d < bd) { bd = d; best = r; }
      }
    });
    return best;
  }
  // ---------------- ankurrentnikud ----------------
  // Kategooria → arendustüüp, mille järgi hinnatakse krundi sobivust brändi tüüpilisele asukohale.
  var ANCHOR_TYPE = { 0: 'toidupood', 1: 'ehitus', 2: 'tankla', 3: 'kiirtoit', 4: 'arihoone', 5: 'arihoone', 7: 'arihoone' }, AN = null;
  function anchorProfiles() {
    if (AN || !S.pois) return AN;
    var P = S.pois, by = new Map();
    P.rows.forEach(function (r) { if (!(r[4] >= 0)) return; var a = by.get(r[4]); if (!a) by.set(r[4], a = []); a.push(r); });
    AN = [];
    by.forEach(function (pts, id) {
      if (pts.length < 3) return;
      var cats = {};
      pts.forEach(function (r) { cats[r[2]] = (cats[r[2]] || 0) + 1; });
      var cat = +Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a]; })[0], type = ANCHOR_TYPE[cat];
      if (!type) return;
      var nn = pts.map(function (a) { var m = Infinity; pts.forEach(function (q) { if (q !== a) { var d = distM(a[0], a[1], q[0], q[1]); if (d < m) m = d; } }); return m; }).sort(function (a, b) { return a - b; });
      AN.push({ id: id, name: P.brands[id], n: pts.length, cat: cat, type: type, pts: pts, spacing: Math.max(1500, Math.min(30000, nn[nn.length >> 1])) });
    });
    return AN;
  }
  function anchors(p, max) {
    var A = anchorProfiles();
    if (!A || p.lat == null) return [];
    var fit = {}, act = cachedNear(p, 2000, null) || 0, res = [];
    A.forEach(function (b) {
      var d = Infinity;
      for (var i = 0; i < b.pts.length; i++) { var q = b.pts[i], x = distM(p.lat, p.lon, q[0], q[1]); if (x < d) d = x; }
      var gap = Math.max(0, Math.min(1, (d / b.spacing - 0.6) / 1.4));
      if (gap <= 0) return;
      if (!(b.type in fit)) { var t = KKScore.TYPES.filter(function (x) { return x.id === b.type; })[0], sc = t ? scoreOf(p, t) : null; fit[b.type] = sc && sc.overall != null ? sc.overall / 100 : null; }
      var f = fit[b.type];
      if (f == null || f < 0.45) return;
      var strength = Math.min(1, Math.log(1 + b.n) / Math.log(81)), demand = Math.min(1, act / 60);
      if (p.tk != null && /^(tankla|kiirtoit|toidupood)$/.test(b.type)) demand = Math.max(demand, Math.min(1, p.tk / 12000));
      res.push({ b: b, s: f * (0.45 * gap + 0.3 * strength + 0.25 * demand), d: d, f: f });
    });
    res.sort(function (a, b) { return b.s - a.s; });
    return res.slice(0, max || 5);
  }
  function anchorChip(p) {
    if (!S.pois || p.lat == null) return '';
    var a = anchors(p, 1)[0];
    return a ? '<span class="chip anc1" title="Soovitatud ankurrentnik">Sobiks: ' + esc(a.b.name) + '</span>' : '';
  }
  function km(m) { return m >= 10000 ? Math.round(m / 1000) + ' km' : (m / 1000).toLocaleString('et-EE', { maximumFractionDigits: 1 }) + ' km'; }
  function anchorBox(p) {
    var h = '<div class="box"><h3 style="margin-top:0">Soovitatud ankurrentnikud</h3>';
    if (!S.pois) return h + '<p class="src">' + (S.poisErr ? 'Ettevõtete andmeid ei õnnestunud laadida.' : 'Laadin ettevõtete andmeid…') + '</p></div>';
    var list = anchors(p, 5);
    if (!list.length) return h + '<p class="src">Sobivat ketti ei leitud: lähedal on juba sama ketiga kohti või krunt ei sobi ketile tüüpilise asukoha suuruse ja kujuga.</p></div>';
    list.forEach(function (a, i) {
      var t = KKScore.TYPES.filter(function (x) { return x.id === a.b.type; })[0];
      h += '<div class="anc"><span class="r">' + (i + 1) + '</span><b>' + esc(a.b.name) + '</b><span class="n">' + Math.round(a.s * 100) + '</span><small>' +
        (a.d === Infinity ? 'Eestis lähedal asukohta pole' : 'Lähim ' + esc(a.b.name) + ' ' + km(a.d) + ' kaugusel, ketil on asukohti tavaliselt ' + km(a.b.spacing) + ' vahega') +
        ' · ' + a.b.n + ' asukohta Eestis · krunt sobib tüübile „' + esc(t ? t.name : a.b.type) + '“ ' + Math.round(a.f * 100) + ' %</small></div>';
    });
    return h + '<p class="src" style="margin-bottom:0">Soovitus arvestab keti asukohtade tühimikku, krundi sobivust keti tüüpilisele asukohale, keti suurust ja ümbruse aktiivsust (tegevuskohtade andmed). Huvi tuleb kinnitada rentnikuga.</p></div>';
  }
  // ---------------- AI analüüs ----------------
  // Kinnistu faktid ja kettide asukohad koondatakse küsimuseks, mis avatakse Claude'is. Saadetakse ainult avalikud andmed
  // (maakataster, liiklus, tegevuskohad); kasutaja enda tasuvusarvutuse sisendeid ei saadeta.
  var CAT_SHORT = ['toidupood', 'ehitus ja kodu', 'tankla või autoteenus', 'söögikoht', 'tervis', 'sport', 'teenus', 'kauplus'];
  function chainDist(p) {
    if (!S.pois || p.lat == null) return [];
    var P = S.pois, by = new Map(), sp = {};
    (anchorProfiles() || []).forEach(function (a) { sp[a.id] = a.spacing; });
    P.rows.forEach(function (r) {
      if (!(r[4] >= 0)) return;
      var b = by.get(r[4]), d = distM(p.lat, p.lon, r[0], r[1]);
      if (!b) by.set(r[4], b = { id: r[4], n: 0, d: Infinity, n10: 0, c: {} });
      b.n++; b.c[r[2]] = (b.c[r[2]] || 0) + 1;
      if (d < b.d) b.d = d;
      if (d <= 10000) b.n10++;
    });
    var out = [];
    by.forEach(function (b) {
      if (b.n < 3) return;
      var cat = +Object.keys(b.c).sort(function (x, y) { return b.c[y] - b.c[x]; })[0];
      out.push({ name: P.brands[b.id], n: b.n, d: b.d, n10: b.n10, cat: cat, sp: sp[b.id] || null });
    });
    return out;
  }
  function kmT(m) { return (m / 1000).toLocaleString('et-EE', { maximumFractionDigits: m < 10000 ? 1 : 0 }) + ' km'; }
  function aiPrompt(p) {
    var L = [], place = [p.ay, p.ov, p.mk].filter(Boolean).join(', '), gen = S.meta && ts(S.meta.generated);
    L.push('Oled Eesti ärikinnisvara arendusanalüütik. Hinda, millised ettevõtted või ketid tahaksid kõige tõenäolisemalt sellele kinnistule laieneda (rentnikuna või ise ehitades) ja miks. Toetu allolevatele andmetele; kui mõni oluline andmestik puudub, ütle seda ja ära oleta. Kontrolli võimalusel veebist kettide hiljutisi laienemisplaane Eestis. Vasta eesti keeles.');
    L.push('', 'KINNISTU (Maa- ja Ruumiameti kataster' + (gen ? ', seis ' + gen.d : '') + ')');
    L.push('Aadress: ' + (p.adr || '—') + '; ' + place);
    L.push('Katastritunnus: ' + p.t + '; pindala ' + (p.ala > 0 ? NF.format(Math.round(p.ala)) + ' m²' : 'teadmata') + '; sihtotstarve: ' + purposeText(p));
    if (p.om || p.tax != null) L.push('Omandivorm: ' + (p.om || '—') + (p.tax != null ? '; maksustamishind ' + eur(p.tax) : ''));
    if (p.rect != null || p.short != null) L.push('Kuju: täituvus ' + pct1(p.rect) + ', lühem külg ≈ ' + n0(p.short) + ' m' + (p.gN > 1 ? '; naabritega liidetav ala ' + size(p.gA) + ' (' + p.gN + ' üksust)' : ''));
    if (p.bN != null) L.push('Hooned: ' + (!p.bN && !p.bP ? 'hooneta (ETAK)' : p.bN + ' hoonet, hoonealune ≈ ' + m2(p.bA)));
    L.push('Liiklus: ' + (p.tk != null ? NF.format(p.tk) + ' sõidukit ööpäevas (' + (p.tn || 'tee') + (p.td ? ', ' + n0(p.td) + ' m kaugusel' : ', krundi piiril') + ')' : 'loendusandmed puuduvad 500 m piires'));
    var D = chainDist(p);
    if (S.pois && p.lat != null) {
      var near = [], cats = {};
      eachNear(S.poiGrid, p.lat, p.lon, 1000, function (r) { var d = distM(p.lat, p.lon, r[0], r[1]); if (d <= 1000) { near.push([d, r]); cats[r[2]] = (cats[r[2]] || 0) + 1; } });
      near.sort(function (a, b) { return a[0] - b[0]; });
      L.push('Tegevuskohti 1 km raadiuses: ' + near.length + (near.length ? ' (' + Object.keys(cats).map(function (c) { return S.pois.cats[c] + ' ' + cats[c]; }).join(', ') + ')' : ''));
      if (near.length) L.push('Lähimad: ' + near.slice(0, 8).map(function (x) { return x[1][3] + ' ' + n0(x[0]) + ' m'; }).join('; '));
      var gap = D.filter(function (c) { return c.sp ? c.d >= 0.6 * c.sp : c.d >= 5000; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 28);
      L.push('', 'KETID, MILLE LÄHIM ASUKOHT ON KAUGEL (võimalik tühimik)');
      gap.forEach(function (c) { L.push('- ' + c.name + ' (' + CAT_SHORT[c.cat] + '): lähim ' + kmT(c.d) + ', 10 km sees ' + c.n10 + ', Eestis ' + c.n + (c.sp ? ', ketil tavaliselt ' + kmT(c.sp) + ' vahega' : '')); });
      var close = D.filter(function (c) { return c.d <= 2000; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 20);
      L.push('', 'KETID JUBA LÄHEDAL (kuni 2 km): ' + (close.length ? close.map(function (c) { return c.name + ' ' + kmT(c.d); }).join('; ') : 'puuduvad'));
      var an = anchors(p, 6);
      if (an.length) {
        L.push('', 'KRUNDIKAARDI EELVALIK (keti tühimik, krundi sobivus keti tüüpilisele asukohale, keti suurus, ümbruse aktiivsus; 0–100)');
        an.forEach(function (a, i) { L.push((i + 1) + '. ' + a.b.name + ' – ' + Math.round(a.s * 100) + (a.d === Infinity ? '' : ' (lähim ' + kmT(a.d) + ')')); });
      }
    } else L.push('Ettevõtete asukohtade andmed ei olnud laaditud.');
    L.push('', 'VASTA NII:', '1. 5–8 kõige tõenäolisemat ettevõtet järjekorras: miks just siia (tühimik, liiklus, krundi suurus ja kuju, naabrus), sobiv formaat (hoone suurus, parkimine), kui kindel hinnang on.',
      '2. Millised ettevõtted siia ilmselt ei sobi ja miks.', '3. Mida kontrollida enne läbirääkimisi (detailplaneering, juurdepääs, tehnovõrgud, kitsendused).', '4. Lühike järeldus: parim kasutus sellele kinnistule.');
    return L.join('\n');
  }
  function aiBox(p) {
    var q = aiPrompt(p);
    S.aiQ = q;
    return '<div class="box aibox"><h3 style="margin-top:0">AI analüüs: kes siia laieneks?</h3>' +
      '<p class="src" style="margin-top:0">Paneb kinnistu andmed ja kettide asukohad kokku ning avab need Claude\'is. Claude hindab, millised ettevõtted siia kõige tõenäolisemalt laieneda tahaksid, ja kontrollib kettide värskeid plaane.</p>' +
      '<a class="aibtn" id="aiGo" href="https://claude.ai/new?q=' + esc(encodeURIComponent(q)) + '" target="_blank" rel="noopener">Tee AI analüüs</a>' +
      (S.pois ? '' : '<p class="src">' + (S.poisErr ? 'Ettevõtete andmeid ei õnnestunud laadida, analüüs tugineb ainult kinnistu andmetele.' : 'Laadin ettevõtete andmeid, hetke pärast on analüüs täpsem.') + '</p>') +
      '<details class="aiq"><summary>Mida Claude\'ile saadetakse</summary><pre>' + esc(q) + '</pre><button type="button" class="lnk" id="aiCopy">Kopeeri tekst</button></details></div>';
  }
  function renderLegend() {
    if (!legend) return;
    var h = '<span><i style="background:' + COLOR.ari + '"></i>Ärimaa</span><span><i style="background:' + COLOR.toot + '"></i>Tootmismaa</span><span><i style="background:' + COLOR.both + '"></i>Mõlemad</span>';
    if (S.poiOn && S.pois) h += S.pois.cats.map(function (c, i) { return '<span><i style="background:' + POI_COL[i] + ';border-radius:2px"></i>' + esc(c) + '</span>'; }).join('');
    if (S.trafficOn) h += '<span class="src" style="flex-basis:100%">Liiklus, sõidukit ööpäevas' + (S.traffic ? '' : S.trafficErr ? ': andmed puuduvad' : ': laadin…') + '</span>' + TCLS.slice().reverse().map(function (c, i, a) { return '<span><i style="background:' + c[1] + ';border-radius:2px;height:' + Math.max(3, c[2]) + 'px;width:16px;vertical-align:2px"></i>' + (c[0] ? NF.format(c[0]) + (i < a.length - 1 ? '–' + NF.format(a[i + 1][0]) : '+') : '< 1000') + '</span>'; }).join('');
    if (map && map.getZoom() <= 9) h += '<span class="src">Arv ringis = kinnistuid maakonnas. Klõpsa, et suurendada.</span>';
    else if (map && S.cadOn && map.getZoom() < 14) h += '<span class="src">Kõik katastripiirid paistavad suumil 14+</span>';
    legend.innerHTML = h;
  }
  function setBase(k) {
    S.base = k;
    document.querySelectorAll('[data-base]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.base === k)); });
    if (!map) return;
    ['kaart', 'foto', 'hyb'].forEach(function (n) { if (map.hasLayer(layers[n])) map.removeLayer(layers[n]); });
    if (k === 'foto') { layers.foto.addTo(map); layers.hyb.addTo(map); } else layers.kaart.addTo(map);
    if (S.cadOn) layers.cad.bringToFront();
  }
  function loadGeomInView() {
    renderLegend();
    if (!map || map.getZoom() < 11 || !S.data || !S.data.mkBbox) return;
    var b = map.getBounds(), pad = 0.03;
    Object.keys(S.data.mkBbox).forEach(function (k) {
      var bb = S.data.mkBbox[k];
      if (S.geomState[k] || bb[2] + pad < b.getWest() || bb[0] - pad > b.getEast() || bb[3] + pad < b.getSouth() || bb[1] - pad > b.getNorth()) return;
      S.geomState[k] = 'loading';
      getData('data/geom/' + k + '.json', 120000).then(function (g) { g.i.forEach(function (ri, j) { S.geom[ri] = g.g[j]; }); S.geomState[k] = 'ok'; schedDraw(); }, function () { S.geomState[k] = 'err'; });
    });
  }
  var PJ = null, drawQ = false;
  function schedDraw() { if (!drawQ && map) { drawQ = true; requestAnimationFrame(draw); } }
  function proj() {
    var c = map.getCenter(), a = map.latLngToContainerPoint([c.lat, c.lng]), b = map.latLngToContainerPoint([c.lat + 0.5, c.lng + 1]);
    var my0 = mercY(c.lat);
    return { lon0: c.lng, x0: a.x, ax: b.x - a.x, my0: my0, y0: a.y, ay: (b.y - a.y) / (mercY(c.lat + 0.5) - my0) };
  }
  function px(p) { return [PJ.x0 + PJ.ax * (p.lon - PJ.lon0), PJ.y0 + PJ.ay * (p.my - PJ.my0)]; }
  function pathRings(rg) {
    g2.beginPath();
    rg.forEach(function (poly) {
      poly.forEach(function (r) {
        for (var i = 0; i < r.length; i += 2) {
          var x = PJ.x0 + PJ.ax * (r[i] - PJ.lon0), y = PJ.y0 + PJ.ay * (mercY(r[i + 1]) - PJ.my0);
          if (i) g2.lineTo(x, y); else g2.moveTo(x, y);
        }
        g2.closePath();
      });
    });
  }
  function viewBox(padPx) {
    var sz = map.getSize(), a = map.containerPointToLatLng([-padPx, sz.y + padPx]), b = map.containerPointToLatLng([sz.x + padPx, -padPx]);
    return { s: a.lat, w: a.lng, n: b.lat, e: b.lng };
  }
  function eachInBox(grid, b, fn) {
    if (!grid) return;
    var y0 = Math.floor(b.s / CY), y1 = Math.floor(b.n / CY), x0 = Math.floor(b.w / CX), x1 = Math.floor(b.e / CX);
    if ((y1 - y0 + 1) * (x1 - x0 + 1) > grid.size) { grid.forEach(function (c) { for (var j = 0; j < c.length; j++) fn(c[j]); }); return; }
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { var c = grid.get(y * 10000 + x); if (c) for (var j = 0; j < c.length; j++) fn(c[j]); }
  }
  function draw() {
    drawQ = false;
    if (!map || !g2) return;
    var sz = map.getSize(), r = window.devicePixelRatio || 1, W = Math.round(sz.x * r), H = Math.round(sz.y * r);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = sz.x + 'px'; cv.style.height = sz.y + 'px'; }
    g2.setTransform(r, 0, 0, r, 0, 0); g2.clearRect(0, 0, sz.x, sz.y);
    PJ = proj();
    var z = map.getZoom(), b = viewBox(20), inB = function (la, lo) { return la >= b.s && la <= b.n && lo >= b.w && lo <= b.e; };
    if (S.poiOn && S.pois && z >= 11) {
      var labels = z >= 16 ? [] : null;
      eachInBox(S.poiGrid, b, function (q) {
        if (!inB(q[0], q[1])) return;
        var p = px({ lon: q[1], my: mercY(q[0]) }); g2.fillStyle = POI_COL[q[2]] || '#666'; g2.fillRect(p[0] - 3, p[1] - 3, 6, 6);
        if (labels && labels.length < 150) labels.push([p, q[3]]);
      });
      if (labels) { g2.font = '600 11px Figtree,system-ui,sans-serif'; g2.lineWidth = 3; g2.strokeStyle = '#fff'; g2.fillStyle = '#222'; labels.forEach(function (l) { g2.strokeText(l[1], l[0][0] + 6, l[0][1] + 4); g2.fillText(l[1], l[0][0] + 6, l[0][1] + 4); }); }
    }
    if (S.trafficOn && S.traffic) drawTraffic(b, z);
    if (z <= 9) {
      g2.font = '700 12px Figtree,system-ui,sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle';
      (S.bubbles || []).forEach(function (g) {
        var q = px(g), r = Math.min(34, 13 + Math.sqrt(g.n) * 0.45);
        g.cx = q[0]; g.cy = q[1]; g.r = r;
        g2.beginPath(); g2.arc(q[0], q[1], r, 0, 6.2832); g2.fillStyle = 'rgba(15,90,68,.9)'; g2.fill(); g2.lineWidth = 2; g2.strokeStyle = '#fff'; g2.stroke();
        g2.fillStyle = '#fff'; g2.fillText(NF.format(g.n), q[0], q[1] + 0.5);
      });
      g2.textAlign = 'start'; g2.textBaseline = 'alphabetic';
    }
    var poly = z >= 11, rad = z < 11 ? 2.2 : z < 13 ? 3.2 : 4.5, mpp = 156543.03 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, z);
    if (z > 9) eachInBox(S.grid, b, function (p) {
      if (!inB(p.lat, p.lon)) return;
      var col = COLOR[kindOf(p)], rg = poly && Math.sqrt(p.ala || 0) / mpp >= 4 ? ringsOf(p) : null;
      if (rg) { pathRings(rg); g2.fillStyle = col + '40'; g2.fill('evenodd'); g2.strokeStyle = col; g2.lineWidth = z >= 14 ? 1.8 : 1.2; g2.stroke(); return; }
      var q = px(p); g2.fillStyle = col;
      if (z < 11) g2.fillRect(q[0] - rad, q[1] - rad, rad * 2, rad * 2);
      else { g2.beginPath(); g2.arc(q[0], q[1], rad, 0, 6.2832); g2.fill(); g2.strokeStyle = '#fff'; g2.lineWidth = 1; g2.stroke(); }
    });
    if (S.mode === 'ettevotted' && S.brand) brandPts().forEach(function (q) {
      if (!inB(q[0], q[1])) return;
      var p = px({ lon: q[1], my: mercY(q[0]) });
      g2.beginPath(); g2.arc(p[0], p[1], 6, 0, 6.2832); g2.fillStyle = POI_COL[q[2]] || '#c00'; g2.fill(); g2.lineWidth = 2; g2.strokeStyle = '#fff'; g2.stroke();
    });
    [S.hov, S.sel].forEach(function (p, k) {
      if (!p || p.lat == null) return;
      var rg = ringsOf(p), col = k ? '#e03131' : '#111';
      if (rg && z >= 13) { pathRings(rg); g2.lineWidth = 5; g2.strokeStyle = '#fff'; g2.stroke(); g2.lineWidth = 2.6; g2.strokeStyle = col; g2.stroke(); return; }
      var q = px(p); g2.beginPath(); g2.arc(q[0], q[1], 9, 0, 6.2832); g2.lineWidth = 4; g2.strokeStyle = '#fff'; g2.stroke(); g2.lineWidth = 2.4; g2.strokeStyle = col; g2.stroke();
    });
  }
  function pip(x, y, rg) {
    var inside = false;
    rg.forEach(function (poly) { poly.forEach(function (r) {
      for (var i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) {
        var xi = r[2 * i], yi = r[2 * i + 1], xj = r[2 * j], yj = r[2 * j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
      }
    }); });
    return inside;
  }
  function hitParcel(cp) {
    if (!map || !S.grid || map.getZoom() <= 9) return null;
    PJ = proj();
    var ll = map.containerPointToLatLng(cp), z = map.getZoom(), best = null, bd = 144;
    eachInBox(S.grid, { s: ll.lat - 0.02, n: ll.lat + 0.02, w: ll.lng - 0.04, e: ll.lng + 0.04 }, function (p) {
      if (bd < 0) return;
      if (z >= 15) { var rg = ringsOf(p); if (rg && pip(ll.lng, ll.lat, rg)) { best = p; bd = -1; return; } }
      var q = px(p), dx = q[0] - cp.x, dy = q[1] - cp.y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = p; }
    });
    return best;
  }
  function hitPoi(cp, rows) {
    var best = null, bd = 100;
    rows.forEach(function (q) { var p = px({ lon: q[1], my: mercY(q[0]) }), dx = p[0] - cp.x, dy = p[1] - cp.y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = q; } });
    return best;
  }
  function onMapClick(e) {
    if (!PJ) PJ = proj();
    if (map.getZoom() <= 9 && S.bubbles) {
      var gb = S.bubbles.filter(function (g) { var dx = g.cx - e.containerPoint.x, dy = g.cy - e.containerPoint.y; return g.r && dx * dx + dy * dy <= g.r * g.r; })[0];
      if (gb) { map.fitBounds([[gb.s, gb.w], [gb.nn, gb.e]], { padding: [30, 30], maxZoom: 13 }); return; }
    }
    if (S.mode === 'ettevotted' && S.brand) {
      var bq = hitPoi(e.containerPoint, brandPts());
      if (bq) { poiPopup(bq); return; }
    }
    var p = hitParcel(e.containerPoint);
    if (p) { select(p, { fly: false }); return; }
    if (S.trafficOn && S.traffic) {
      var tr = hitTraffic(e.containerPoint);
      if (tr) { L.popup().setLatLng(e.latlng).setContent('<b>' + esc(tr.n || 'Tee') + '</b><br>' + NF.format(tr.k) + ' sõidukit ööpäevas<br><span class="src">Aasta keskmine, Transpordiamet</span>').openOn(map); return; }
    }
    if (S.poiOn && S.pois && map.getZoom() >= 11) {
      var near = [];
      eachNear(S.poiGrid, e.latlng.lat, e.latlng.lng, 400, function (q) { near.push(q); });
      var q = hitPoi(e.containerPoint, near);
      if (q) { poiPopup(q); return; }
    }
    if (map.getZoom() >= 14) liveAt(e.latlng.lat, e.latlng.lng);
    else toast('Suumi lähemale (14+), et valida mis tahes katastriüksus');
  }
  function poiPopup(q) {
    var br = q[4] >= 0 ? S.pois.brands[q[4]] : '';
    L.popup().setLatLng([q[0], q[1]]).setContent('<b>' + esc(q[3]) + '</b><br>' + esc(S.pois.cats[q[2]] || '') + (br && br !== q[3] ? ' · ' + esc(br) : '') + '<br><span class="src">Allikas: ' + esc((S.pois.src || [])[q[6] || 0] || 'OpenStreetMap') + '</span>').openOn(map);
  }
  function liveAt(lat, lon) {
    toast('Küsin ametlikust teenusest…');
    wfs('INTERSECTS(geom,' + pointCql(lat, lon) + ')', { count: 1, props: PROPS.concat('geom') }).then(function (js) {
      var f = (js.features || [])[0];
      if (!f) { toast('Selles kohas katastriüksust ei ole'); return; }
      var o = fromFeature(f), d = S.byT.get(o.t);
      if (d) { if (!ringsOf(d) && o.rings) d.rings = o.rings; select(d, { fly: false }); }
      else { o.checked = new Date(); select(o, { fly: false }); }
    }, function () { toast('Ametlik teenus ei vastanud. Proovi uuesti.'); });
  }

  // ---------------- režiimid ja sündmused ----------------
  function setModeUI() {
    document.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mode === S.mode)); });
    $('vList').hidden = !(S.mode === 'kinnistud' && !S.sel);
    $('vDetail').hidden = !(S.mode === 'kinnistud' && !!S.sel);
    $('vRegions').hidden = S.mode !== 'piirkonnad';
    $('vBrands').hidden = S.mode !== 'ettevotted';
  }
  function setMode(m) {
    S.mode = m; setModeUI();
    if (m === 'piirkonnad') renderRegions();
    if (m === 'ettevotted') renderBrandPanel();
    writeHash(true); schedDraw();
  }
  function savedList() { return store('saved') || []; }
  function renderSaved() {
    var s = savedList();
    $('savedFilters').innerHTML = '<option value="">Salvestatud filtrid</option>' + s.map(function (x, i) { return '<option value="' + i + '">' + esc(x.name) + '</option>'; }).join('') +
      (s.length ? '<option value="del">Kustuta kõik salvestatud filtrid</option>' : '');
  }
  function bindUI() {
    var ws = CFG.workspaceUrl;
    ['wsLink', 'wsLink2'].forEach(function (id) { var a = $(id); if (!a) return; if (ws) { a.href = ws; a.title = 'Privaatne töölaud: avaneb ainult omanikule'; } else a.hidden = true; });
    document.querySelectorAll('[data-mode]').forEach(function (b) { b.addEventListener('click', function () { setMode(b.dataset.mode); }); });
    $('fPurpose').addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]'); if (!b) return;
      var on = { ari: S.f.purpose !== 'toot', toot: S.f.purpose !== 'ari' }, k = b.dataset.v, o = k === 'ari' ? 'toot' : 'ari';
      on[k] = !on[k];
      if (!on.ari && !on.toot) on[o] = true;  // vähemalt üks jääb valituks
      S.f.purpose = on.ari && on.toot ? 'all' : on.ari ? 'ari' : 'toot'; syncControls(); refresh();
    });
    $('fEmpty').addEventListener('change', function (e) { S.f.empty = e.target.checked; refresh(); });
    $('tgTraffic').addEventListener('click', function () {
      S.trafficOn = !S.trafficOn; this.setAttribute('aria-pressed', String(S.trafficOn));
      if (S.trafficOn) loadTraffic(); renderLegend(); schedDraw();
    });
    ['amin', 'amax', 'traffic', 'share', 'rect', 'group'].forEach(function (k) {
      $('f' + k.charAt(0).toUpperCase() + k.slice(1)).addEventListener('input', function (e) { S.f[k] = e.target.value.trim(); refreshSoon(); });
    });
    $('fMk').addEventListener('change', function (e) { S.f.mk = e.target.value; S.f.ov = ''; fillOv(); refresh(); });
    $('fOv').addEventListener('change', function (e) { S.f.ov = e.target.value; refresh(); });
    $('fOm').addEventListener('change', function (e) { S.f.om = e.target.value; refresh(); });
    $('fType').innerHTML = '<option value="">Vali arendustüüp</option>' + KKScore.TYPES.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + '</option>'; }).join('');
    $('fType').addEventListener('change', function (e) { S.f.type = e.target.value; if (S.f.type) S.f.sort = 'score'; syncControls(); refresh(); if (S.f.type) loadPois(); if (S.sel) showDetail(S.sel); });
    $('fSort').addEventListener('change', function (e) { S.f.sort = e.target.value; refresh(); });
    $('fView').addEventListener('change', function (e) { S.f.view = e.target.checked; refresh(); });
    $('reset').addEventListener('click', function () { S.f = Object.assign({}, DEF); syncControls(); refresh(); });
    $('active').addEventListener('click', function (e) {
      var b = e.target.closest('[data-x]'); if (!b) return;
      var k = b.dataset.x; S.f[k] = DEF[k]; if (k === 'mk') S.f.ov = ''; syncControls(); refresh();
    });
    $('list').addEventListener('click', function (e) {
      if (e.target.id === 'more') { S.limit += 200; renderList(); return; }
      var b = e.target.closest('.item'); if (b) select(S.rows[+b.dataset.i], { fly: true });
    });
    $('list').addEventListener('mouseover', function (e) { var b = e.target.closest('.item'); var p = b ? S.rows[+b.dataset.i] : null; if (p !== S.hov) { S.hov = p; schedDraw(); } });
    $('list').addEventListener('mouseleave', function () { S.hov = null; schedDraw(); });
    $('weightsBtn').addEventListener('click', openWeights);
    $('weightsBody').addEventListener('input', function (e) { if (e.target.dataset.w) e.target.nextElementSibling.textContent = e.target.value; });
    $('weightsBody').addEventListener('change', function (e) { if (e.target.dataset.w) saveWeights(); });
    $('weightsBody').addEventListener('click', function (e) { if (e.target.id === 'wReset') { var t = curType(); if (t) { store('w-' + t.id, null); openWeights(); refresh(true); if (S.sel) showDetail(S.sel); } } });
    $('saveFilter').addEventListener('click', function () {
      var name = window.prompt('Filtri nimi', [S.f.mk, S.f.ov, curType() && curType().name].filter(Boolean).join(', ') || 'Minu filter');
      if (!name) return;
      var s = savedList(); s.push({ name: name.slice(0, 60), f: Object.assign({}, S.f) }); store('saved', s); renderSaved(); toast('Filter salvestatud selles brauseris');
    });
    $('savedFilters').addEventListener('change', function (e) {
      var v = e.target.value; e.target.value = '';
      if (v === 'del') { if (window.confirm('Kustutan kõik salvestatud filtrid?')) { store('saved', null); renderSaved(); } return; }
      var x = savedList()[+v]; if (!x) return;
      S.f = Object.assign({}, DEF, x.f); syncControls(); refresh();
    });
    $('shareBtn').addEventListener('click', function () { writeHash(); copy(location.href); });
    $('csvBtn').addEventListener('click', csvExport);
    $('statusBtn').addEventListener('click', function () { renderStatus(); $('dStatus').showModal(); });
    $('statusBody').addEventListener('click', function (e) { if (e.target.id === 'chkNow') checkNow(); if (e.target.id === 'forget') { forgetKey(); location.reload(); } });
    document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { b.closest('dialog').close(); }); });
    document.querySelectorAll('[data-base]').forEach(function (b) { b.addEventListener('click', function () { setBase(b.dataset.base); }); });
    $('tgCad').addEventListener('click', function () {
      S.cadOn = !S.cadOn; this.setAttribute('aria-pressed', String(S.cadOn));
      if (map) { if (S.cadOn) layers.cad.addTo(map); else map.removeLayer(layers.cad); }
      renderLegend();
    });
    $('tgPoi').addEventListener('click', function () {
      S.poiOn = !S.poiOn; this.setAttribute('aria-pressed', String(S.poiOn));
      if (S.poiOn) loadPois().then(function () { if (!S.pois) toast('Tegevuskohtade andmed puuduvad'); });
      renderLegend(); schedDraw();
    });
    $('vDetail').addEventListener('click', function (e) {
      var t = e.target;
      if (t.id === 'dBack') { closeDetail(); return; }
      if (t.id === 'dCopy') { writeHash(); copy(location.href); return; }
      if (t.id === 'dCopyT' && S.sel) { copy(S.sel.t); return; }
      if (t.id === 'aiCopy' && S.aiQ) { copy(S.aiQ); return; }
      if (t.id === 'aiGo' && S.aiQ) {
        try { navigator.clipboard.writeText(S.aiQ).catch(function () {}); } catch (e2) { /* lõikelaud pole lubatud */ }
        toast('Avan Claude\'i. Kui küsimust seal ei ole, kleebi see: tekst on lõikelaual.');
        return;
      }
      if (t.dataset.type) { S.f.type = t.dataset.type; S.f.sort = 'score'; syncControls(); refresh(); loadPois(); showDetail(S.sel); return; }
      if (t.dataset.sel != null) { e.preventDefault(); select(S.rows[+t.dataset.sel], { fly: true }); }
    });
    $('vDetail').addEventListener('input', debounce(function (e) { if (e.target.dataset.c && S.sel) calcRun(S.sel); }, 200));
    $('vRegions').addEventListener('click', function (e) {
      var t = e.target;
      if (t.id === 'rUp') { S.f.mk = ''; S.f.ov = ''; syncControls(); refresh(); return; }
      if (t.dataset.rg != null) { pickRegion(S.regionGroups[+t.dataset.rg]); return; }
      if (t.dataset.live) { e.preventDefault(); openLive(t.dataset.live); }
    });
    $('vBrands').addEventListener('click', function (e) {
      var t = e.target, it = t.closest('.item');
      if (t.dataset.brand) { S.brand = t.dataset.brand; renderBrandPanel(); writeHash(true); schedDraw(); fitBrand(); return; }
      if (t.id === 'bBack') { S.brand = null; renderBrandPanel(); writeHash(true); schedDraw(); return; }
      if (it) select(S.rows[+it.dataset.i], { fly: true });
    });
    $('vBrands').addEventListener('input', debounce(function (e) { if (e.target.id === 'bQ') { S.brandQ = e.target.value; renderBrandPanel(); var q = $('bQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 250));
    $('vBrands').addEventListener('change', function (e) {
      if (e.target.id === 'bCat') { S.brandCat = e.target.value; renderBrandPanel(); }
      if (e.target.id === 'bR') { S.brandR = +e.target.value; renderBrandPanel(); }
    });
    var q = $('q'), sg = $('sugg');
    q.setAttribute('role', 'combobox'); q.setAttribute('aria-expanded', 'false'); q.setAttribute('aria-autocomplete', 'list');
    sg.setAttribute('aria-label', 'Otsingutulemused');
    q.addEventListener('input', onSearch);
    q.addEventListener('focus', function () { if (q.value.trim().length >= 2 && !sg.classList.contains('on')) onSearch(); });
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveAct(e.key === 'ArrowDown' ? 1 : -1); }
      else if (e.key === 'Enter') { e.preventDefault(); var o = SQ.opts[SQ.act >= 0 ? SQ.act : 0]; if (o) pickSugg(o); else { SQ.enter = true; onSearch(); } }
      else if (e.key === 'Escape') hideSugg();
    });
    sg.addEventListener('mousedown', function (e) { e.preventDefault(); });
    sg.addEventListener('click', function (e) { var b = e.target.closest('[data-k]'); if (b) pickSugg(SQ.opts[+b.dataset.k]); });
    document.addEventListener('click', function (e) { if (!e.target.closest('.search')) hideSugg(); });
    window.addEventListener('popstate', function () { applyHash('pop'); syncControls(); refresh(true); if (S.mode === 'piirkonnad') renderRegions(); if (S.mode === 'ettevotted') renderBrandPanel(); });
    renderSaved();
  }
  function fitBrand() {
    var pts = brandPts(); if (!map || !pts.length) return;
    var s = 90, n = -90, w = 180, e = -180;
    pts.forEach(function (q) { s = Math.min(s, q[0]); n = Math.max(n, q[0]); w = Math.min(w, q[1]); e = Math.max(e, q[1]); });
    map.fitBounds([[s, w], [n, e]], { padding: [30, 30], maxZoom: 13 });
  }

  // ---------------- käivitus ----------------
  function boot() {
    var h0 = parseHash();
    applyHash('init', h0);
    bindUI();
    initMap();
    syncControls(); setModeUI();
    getData('data/meta.json', 20000).then(function (m) { S.meta = m; }, function () { S.meta = null; }).then(renderStatusBtn);
    getData('data/changes.json', 20000).then(function (c) { S.changes = Array.isArray(c) ? c : null; if (S.mode === 'piirkonnad') renderRegions(); }, function () { /* ajalugu puudub */ });
    getData('data/parcels.json', 180000).then(function (d) {
      S.data = d; S.rows = mkRows(d);
      var ly = d.layers || {};
      KKScore.CRITERIA.forEach(function (c) {
        if (c.id === 'traffic' || c.id === 'access') { c.data = !!ly.traffic; if (!ly.traffic) c.why = 'liiklusandmed puuduvad'; }
        if (c.id === 'buildings') { c.data = !!ly.buildings; if (!ly.buildings) c.why = 'hoonete andmed puuduvad'; }
      });
      S.rows.forEach(function (p) { S.byT.set(p.t, p); });
      fillSelects();
    }, function (e) { S.loadErr = e; }).then(function () {
      $('loading').style.display = 'none';
      syncControls(); refresh(); applyHash('sel', h0);
      if (S.f.type || S.poiOn || S.mode === 'ettevotted') loadPois(); else setTimeout(loadPois, 1200);
      if (S.mode === 'ettevotted' && S.brand) S.poisP.then(fitBrand);
    });
  }
  window.KK = { S: S, select: select, openLive: openLive, get map() { return map; } };

  function start() {
    var go = function () { unlock().then(boot); };
    if (window.L) { go(); return; }
    // varutee, kui esimene sisuedastusvõrk ei vastanud
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
    var s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
    s.onload = go; s.onerror = go; document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
