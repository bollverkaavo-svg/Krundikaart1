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
    SOTSIAALMAA: 'Sotsiaalmaa', RIIGIKAITSEMAA: 'Riigikaitsemaa', TURBATOOSTUSMAA: 'Turbatööstusmaa', SIHTOTSTARBETA_MAA: 'Sihtotstarbeta maa',
    ULDKASUTATAV_MAA: 'Üldkasutatav maa', MAETOOSTUSMAA: 'Mäetööstusmaa', KAITSEHALJASTUSE_MAA: 'Kaitsehaljastuse maa' };
  var COLOR = { ari: '#0f7a55', toot: '#2a62c9', both: '#7b3fb5', other: '#6b7570' };
  var POI_COL = ['#d9480f', '#8f5b00', '#495057', '#c2255c', '#2f9e44', '#1971c2', '#7048e8', '#868e96'];
  var DEF = { purpose: 'all', amin: '', amax: '', traffic: '', empty: false, mk: '', ov: '', ay: '', share: '', om: '', rect: '', group: '', view: false, type: '', sort: 'score' };
  var TCLS = [[25000, '#6d1a36', 5.5], [12000, '#b4232c', 4.5], [6000, '#eb5757', 3.6], [3000, '#f2994a', 2.8], [1000, '#e5b32f', 2.2], [0, '#9aa5b1', 1.6]];
  function tcls(k) { for (var i = 0; i < TCLS.length; i++) if (k >= TCLS[i][0]) return TCLS[i]; return TCLS[TCLS.length - 1]; }

  var S = { rows: [], byT: new Map(), list: [], f: Object.assign({}, DEF), mode: 'kinnistud', sel: null, hov: null, limit: 200,
    geom: Object.create(null), geomState: {}, pois: null, poiGrid: null, poiOn: false, cadOn: true, base: 'kaart',
    brand: null, brandR: 10, brandQ: '', brandCat: '', meta: null, changes: null, live: {} };
  var map = null, g2 = null, layers = {}, legend = null;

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
  function checked(k, kj) { return keyOk(k, kj).then(function (ok) { return ok ? k : null; }); }
  function savedKey(kj) {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem('kk3-key') || sessionStorage.getItem('kk3-key') || 'null'); } catch (e) { raw = null; }
    if (!raw || raw.salt !== kj.salt) return Promise.resolve(null);
    return crypto.subtle.importKey('raw', b64d(raw.k), 'AES-GCM', true, ['decrypt']).then(function (k) { return checked(k, kj); }, function () { return null; });
  }
  // Isiklik link: aadressi lõpus #v=<võti> avab kaardi ilma paroolita. #-osa brauser serverisse ei saada;
  // leht jätab võtme seadmesse meelde ja eemaldab selle kohe aadressiribalt, et see ei satuks kogemata jagatud linki.
  var LINK_RE = /(?:^|[#&?\s])v=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;
  function b64u(buf) { return b64e(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function linkKey(tok, kj) {
    var raw;
    try { raw = b64d(tok.replace(/-/g, '+').replace(/_/g, '/') + '='); } catch (e) { return Promise.resolve(null); }
    if (raw.length !== 32) return Promise.resolve(null);
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['decrypt']).then(function (k) { return checked(k, kj); }, function () { return null; });
  }
  function personalLink() {
    return crypto.subtle.exportKey('raw', CRYPT.key).then(function (raw) { return location.origin + location.pathname + '#v=' + b64u(raw); });
  }
  function keepKey(k, kj, persist) {
    return crypto.subtle.exportKey('raw', k).then(function (raw) {
      try { forgetKey(); (persist ? localStorage : sessionStorage).setItem('kk3-key', JSON.stringify({ salt: kj.salt, k: b64e(raw) })); } catch (e) { /* privaatne režiim */ }
      return k;
    });
  }
  function hashWithoutKey() {
    var h = (location.hash || '').replace(/^#/, '').split('&').filter(function (kv) { return kv && !/^v=/.test(kv); }).join('&');
    try { history.replaceState(null, '', h ? '#' + h : location.pathname + location.search); } catch (e) { /* ignore */ }
  }
  function remembered() { try { return !!localStorage.getItem('kk3-key'); } catch (e) { return false; } }
  function forgetKey() { try { localStorage.removeItem('kk3-key'); sessionStorage.removeItem('kk3-key'); } catch (e) { /* ignore */ } }
  function askPassword(kj, note) {
    return new Promise(function (resolve) {
      var lock = $('lock'), form = $('lockForm'), pw = $('lockPw'), err = $('lockErr'), btn = $('lockBtn');
      lock.hidden = false; $('loading').style.display = 'none'; pw.focus();
      if (note) err.textContent = note;
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var val = pw.value.trim(), m = LINK_RE.exec(val);
        if (!val) return;
        btn.disabled = true; err.textContent = ''; btn.textContent = 'Kontrollin…';
        var fromPw = function () {
          return crypto.subtle.importKey('raw', TE.encode(val.normalize('NFC')), 'PBKDF2', false, ['deriveKey']).then(function (base) {
            return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64d(kj.salt), iterations: kj.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
          }).then(function (k) { return checked(k, kj); });
        };
        // parooli lahtrisse võib kleepida ka isikliku lingi (nt avakuva rakenduses, millel on brauserist eraldi mälu)
        (m ? linkKey(m[1], kj).then(function (k) { return k || fromPw(); }) : fromPw()).then(function (k) {
          if (!k) throw new Error('vale');
          return keepKey(k, kj, $('lockRem').checked);
        }).then(function (k) {
          pw.value = ''; lock.hidden = true; $('loading').style.display = '';
          resolve(k);
        }).catch(function () {
          err.textContent = m ? 'See isiklik link ei kehti enam (parool on vahepeal vahetatud).' : 'Parool ei sobi.';
          btn.disabled = false; btn.textContent = 'Ava'; pw.select();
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
      var m = LINK_RE.exec(location.hash || ''), note = '';
      if (m) hashWithoutKey();
      return (m ? linkKey(m[1], kj).then(function (k) {
        if (k) return keepKey(k, kj, true);
        note = 'See isiklik link ei kehti enam (parool on vahepeal vahetatud). Sisesta parool.';
        return null;
      }) : Promise.resolve(null))
        .then(function (k) { return k || savedKey(kj); })
        .then(function (k) { return k || askPassword(kj, note); })
        .then(function (k) { CRYPT = { key: k, salt: kj.salt }; });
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
        bN: c.hooneid != null ? r[c.hooneid] : null, bA: c.hooneala != null ? r[c.hooneala] : null, bP: c.hooneidOsaliselt != null ? r[c.hooneidOsaliselt] : null,
        pop2: c.elanikud2 != null ? r[c.elanikud2] : null, pop5: c.elanikud5 != null ? r[c.elanikud5] : null, pop15: c.elanikud15 != null ? r[c.elanikud15] : null };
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
      renderAtt();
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
  // Kui arendustüüpi pole valitud, järjestatakse kinnistu sobivaima arendustüübi hinde järgi (sihtotstarbega sobivad tüübid).
  var BEST = { id: 'best', name: 'sobivaim arendustüüp' };
  function scoreType() { return curType() || BEST; }
  function bestScore(p) {
    var best = null;
    KKScore.TYPES.forEach(function (t, k) {
      if ((t.purpose === 'ari' && !(p.ar > 0)) || (t.purpose === 'tootmis' && !(p.tt > 0))) return;
      var s = scoreOf(p, t);
      if (s.overall != null && (!best || s.overall > best.overall)) best = { overall: s.overall, reliability: s.reliability, k: k };
    });
    return best;
  }
  function ensureSC(t) {
    var w = t === BEST ? null : weightsOf(t), key = t.id + '|' + (t === BEST ? (S.wv || 0) : JSON.stringify(w)) + '|' + (S.poiGrid ? 1 : 0) + '|' + S.rows.length;
    if (SC.key !== key) { SC = { key: key, w: w, v: new Float32Array(S.rows.length).fill(NaN), r: new Uint8Array(S.rows.length), ty: new Uint8Array(S.rows.length).fill(255), done: new Uint8Array(S.rows.length) }; }
    return SC;
  }
  function rowScore(p, t, sc) {
    sc = sc || ensureSC(t);
    if (p.i == null) { var s0 = t === BEST ? bestScore(p) : scoreOf(p, t); return s0 && s0.overall != null ? s0.overall : NaN; }
    if (!sc.done[p.i]) {
      if (t === BEST) { var b = bestScore(p); sc.v[p.i] = b ? b.overall : NaN; sc.r[p.i] = b ? b.reliability : 0; sc.ty[p.i] = b ? b.k : 255; }
      else { var s = scoreOf(p, t, sc.w); sc.v[p.i] = s.overall == null ? NaN : s.overall; sc.r[p.i] = s.reliability; }
      sc.done[p.i] = 1;
    }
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
      if (region && f.ay && p.ay !== f.ay) continue;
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
    var s = S.f.sort, t = scoreType(), L = S.list;
    var byArea = function (a, b) { return (b.ala || 0) - (a.ala || 0) || (a.t < b.t ? -1 : 1); };
    if (s === 'score') {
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
    else if (s === 'pop') L.sort(function (a, b) { return (b.pop5 == null ? -1 : b.pop5) - (a.pop5 == null ? -1 : a.pop5) || byArea(a, b); });
    else L.sort(byArea);
    var rk = S.rank = new Int32Array(S.rows.length);
    L.forEach(function (p, i) { if (p.i != null) rk[p.i] = i + 1; });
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
    renderList(); renderChips(); schedDraw(); writeHash(); syncSearchText();
    if (S.mode === 'piirkonnad') renderRegions();
    if (S.mode === 'ettevotted') renderBrandPanel();
  }
  var refreshSoon = debounce(function () { refresh(); }, 250);

  function renderList() {
    var el = $('list'), cnt = $('count'), t = scoreType(), h = '';
    if (S.rows.length) ensureSC(t);
    if (!S.rows.length) {
      cnt.textContent = S.loadErr ? 'Andmestik puudub' : 'Laadin…';
      el.innerHTML = S.loadErr ? '<div class="note">Arendusmaade andmestikku ei õnnestunud laadida. Otsing ja kaardil klõpsamine (suumil 14 ja lähemal) töötavad otse Maa- ja Ruumiameti teenusest.</div>' : '';
      return;
    }
    cnt.innerHTML = NF.format(S.list.length) + ' kinnistut <span class="src">/ ' + NF.format(S.rows.length) + '</span>';
    if (S.unknownOut) h += '<p class="src">' + NF.format(S.unknownOut) + ' üksust jäi kujufiltrist välja, sest nende kuju ei saanud arvutada.</p>';
    if (S.unknownT) h += '<p class="src">' + NF.format(S.unknownT) + ' kinnistut jäi liiklusfiltrist välja: 500 m piires pole liiklusloendusega teed.</p>';
    if (S.unknownB) h += '<p class="src">' + NF.format(S.unknownB) + ' kinnistu hoonestus on teadmata (piir muutus pärast hoonete analüüsi).</p>';
    if (S.f.sort === 'score' && t === BEST) h += '<p class="src">Punktid = kinnistu sobivaima arendustüübi hinne. Vali arendustüüp, et hinnata ühe tüübi järgi.</p>';
    S.list.slice(0, S.limit).forEach(function (p) { h += itemHtml(p, t); });
    if (S.list.length > S.limit) h += '<button type="button" class="morebtn" id="more">Näita veel ' + NF.format(Math.min(200, S.list.length - S.limit)) + '</button>';
    if (!S.list.length) h += '<p class="src">Filtritele vastavaid kinnistuid ei leitud. Otsing töötab filtritest sõltumata.</p>';
    el.innerHTML = h;
    observeThumbs();
  }
  function placeShort(p) {
    var a = (p.ay || '').replace(/ (küla|alevik|alev|linn|linnaosa)$/, ''), o = (p.ov || '').replace(/ (vald|linn)$/, '');
    return p.ov === 'Tallinn' ? 'Tallinn · ' + a : a || o;
  }
  function itemHtml(p, t) {
    t = t || scoreType();
    var sc = rowScore(p, t, SC.key ? SC : null), kind = kindOf(p), rk = rankOf(p), b = p.bN === 0 && p.bP === 0 ? 'Hooneta' : p.bN > 0 ? p.bN + (p.bN === 1 ? ' hoone' : ' hoonet') : '';
    var bt = t === BEST && SC.ty && p.i != null && SC.ty[p.i] < 255 ? KKScore.TYPES[SC.ty[p.i]] : null;
    var tip = isNaN(sc) ? 'Hinne puudub: andmeid ei piisa' : (bt ? 'Sobivaim: ' + bt.name : 'Sobivus: ' + t.name) + ', 100 punkti skaalal (usaldus ' + (p.i != null ? SC.r[p.i] : '—') + ' %)';
    return '<button type="button" class="item" data-i="' + p.i + '"><span class="th k-' + kind + '" data-th="' + p.i + '"><i class="rk k-' + kind + '">' + (rk || '') + '</i></span><span class="ib">' +
      '<b class="ad">' + esc(p.adr || p.t) + '</b><span class="sub">' + esc(placeShort(p)) + (b ? ' · ' + esc(b) : '') + '<span class="sp" title="' + esc(tip) + '">' + (isNaN(sc) ? '— p' : Math.round(sc) + ' p') + '</span></span>' +
      '<span class="pu k-' + kind + '">' + esc(purposeText(p)) + '</span>' +
      '<span class="mm"><span title="Pindala">' + ICA + esc(m2(p.ala)) + '</span>' + (p.tk != null ? '<span title="Liiklus: ' + esc(p.tn) + '">' + ICT + NF.format(p.tk) + ' / ööp</span>' : '<span class="src" title="500 m ulatuses liiklusnäit puudub">' + ICT + '—</span>') + '</span>' +
      ((p.gN > 1 || S.pois) ? '<span class="chips">' + (p.gN > 1 ? '<span class="chip m">liidetav ' + esc(m2(p.gA)) + '</span>' : '') + anchorChip(p) + '</span>' : '') +
      '</span></button>';
  }
  var ICA = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h4M12 4h4M20 4v4M20 12v4M20 20h-4M12 20H8M4 20v-4M4 12V8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  var ICT = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 16h14M4 16v-4l2-5h12l2 5v4M4 12h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  // Pisipilt: Maa- ja Ruumiameti ortofoto paanid ja kinnistu piir; laaditakse alles siis, kui kaart on nähtaval.
  var thumbIO = null;
  function observeThumbs() {
    if (!thumbIO && 'IntersectionObserver' in window) thumbIO = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { thumbIO.unobserve(e.target); drawThumb(e.target); } }); }, { rootMargin: '250px' });
    if (thumbIO) document.querySelectorAll('.item .th:not([data-ok])').forEach(function (el) { thumbIO.observe(el); });
  }
  function drawThumb(el) {
    var p = S.rows[+el.dataset.th]; if (!p || p.lat == null) return;
    el.dataset.ok = '1';
    if (!ringsOf(p) && p.mki != null && S.data && S.data.mkBbox) { var k = String(p.mki); if (!S.geomState[k] || S.geomState[k].s === 'loading') loadGeom(k).then(function () { if (el.isConnected) thumbFill(el, p); }); }
    thumbFill(el, p);
  }
  function thumbFill(el, p) {
    var W = el.clientWidth || 84, H = el.clientHeight || 84, rg = ringsOf(p), s, w, n, e;
    if (rg) { var bb = ringsBounds(rg); s = bb[0][0]; w = bb[0][1]; n = bb[1][0]; e = bb[1][1]; }
    else { var hf = Math.sqrt(p.ala || 2500) / 2, dLa = hf / 111320, dLo = hf / (111320 * Math.cos(p.lat * Math.PI / 180)); s = p.lat - dLa; n = p.lat + dLa; w = p.lon - dLo; e = p.lon + dLo; }
    var ms = mercY(s), mn = mercY(n), sx = (e - w) / 360 * 256, sy = 256 * (mn - ms) / (2 * Math.PI);
    var z = Math.max(12, Math.min(18, Math.floor(Math.log(Math.min(W, H) * 0.7 / Math.max(sx, sy, 1e-9)) / Math.LN2)));
    var ws = 256 * Math.pow(2, z), X = function (lon) { return ws * (lon + 180) / 360; }, Y = function (my) { return ws * (0.5 - my / (2 * Math.PI)); };
    var x0 = X((w + e) / 2) - W / 2, y0 = Y((ms + mn) / 2) - H / 2, imgs = [], pos = [];
    for (var tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + W) / 256); tx++) for (var ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + H) / 256); ty++) {
      imgs.push('url("' + TILES + 'foto@GMC/' + z + '/' + tx + '/' + (Math.pow(2, z) - 1 - ty) + '.jpg")');
      pos.push(Math.round(tx * 256 - x0) + 'px ' + Math.round(ty * 256 - y0) + 'px');
    }
    el.style.backgroundImage = imgs.join(','); el.style.backgroundPosition = pos.join(','); el.style.backgroundSize = '256px 256px'; el.style.backgroundRepeat = 'no-repeat';
    var d = '';
    if (rg) rg.forEach(function (poly) { poly.forEach(function (r) { for (var i = 0; i < r.length; i += 2) d += (i ? 'L' : 'M') + (X(r[i]) - x0).toFixed(1) + ' ' + (Y(mercY(r[i + 1])) - y0).toFixed(1); d += 'Z'; }); });
    var old = el.querySelector('svg'); if (old) old.remove();
    el.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + (d ? '<path d="' + d + '" fill-rule="evenodd"/>' : '<circle cx="' + W / 2 + '" cy="' + H / 2 + '" r="5"/>') + '</svg>');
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
    if (f.ay) c.push(['ay', f.ay]);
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
  // Kohad (maakond, omavalitsus, asula) koostatakse andmestikust: igaühel on kinnistute arv ja ulatus kaardil.
  function mkShort(mk) { return String(mk || '').replace(/ maakond$/, 'maa'); }
  function ayType(n) { var m = / (linn|alev|alevik|küla|linnaosa)$/.exec(n); return m ? cap(m[1]) : 'Asula'; }
  function buildPlaces() {
    var M = new Map(), add = function (k, key, name, p, extra) {
      var o = M.get(key);
      if (!o) M.set(key, o = Object.assign({ k: k, key: key, name: name, n: 0, s: 90, w: 180, nn: -90, e: -180 }, extra));
      o.n++;
      if (p.lat != null) { o.s = Math.min(o.s, p.lat); o.nn = Math.max(o.nn, p.lat); o.w = Math.min(o.w, p.lon); o.e = Math.max(o.e, p.lon); }
    };
    S.rows.forEach(function (p) {
      if (p.mk) add('mk', 'mk|' + p.mk, p.mk, p, { mk: p.mk });
      if (p.ov) add('ov', 'ov|' + p.mk + '|' + p.ov, p.ov, p, { mk: p.mk, ov: p.ov });
      if (p.ay) add('ay', 'ay|' + p.mk + '|' + p.ov + '|' + p.ay, p.ay, p, { mk: p.mk, ov: p.ov, ay: p.ay });
    });
    var same = new Set();
    M.forEach(function (o) { if (o.k === 'ay' && o.ay === o.ov) same.add(o.mk + '|' + o.ov); });
    var L2 = Array.from(M.values());
    L2.forEach(function (o) {
      if (o.k === 'mk') { o.type = 'Maakond'; o.sub = 'Maakond'; o.alias = norm(mkShort(o.name)); o.w0 = 0; }
      else if (o.k === 'ov') {
        var city = o.ov === 'Tallinn' || / linn$/.test(o.ov);
        o.type = city && !same.has(o.mk + '|' + o.ov) ? 'Linn' : / vald$/.test(o.ov) ? 'Vald' : 'Omavalitsus';
        o.sub = o.type + ' · ' + o.mk; o.alias = norm(o.ov.replace(/ (vald|linn)$/, '')); o.w0 = o.type === 'Linn' ? 1 : 2;
      } else {
        o.type = ayType(o.ay);
        o.sub = o.type + ' · ' + (o.ay === o.ov ? o.mk : o.ov + ', ' + o.mk);
        o.alias = norm(o.ay.replace(/ (linn|alev|alevik|küla|linnaosa)$/, ''));
        o.w0 = { Linn: 1.5, Linnaosa: 2.5, Alev: 3, Alevik: 3.5, 'Küla': 4 }[o.type] || 4;
      }
      o.nn0 = norm(o.name); o.par = norm([o.ov, o.mk].filter(Boolean).join(' ')); o.words = (o.nn0 + ' ' + o.alias).split(/[\s-]+/);
    });
    S.places = L2;
  }
  function placeFor(k, mk, ov, ay) {
    return (S.places || []).filter(function (o) { return o.k === k && o.mk === mk && (k === 'mk' || o.ov === ov) && (k !== 'ay' || o.ay === ay); })[0] || null;
  }
  function placeSearch(raw, max) {
    var qn = norm(raw).replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(), toks = qn.split(' ').filter(Boolean), out = [];
    if (!toks.length || !S.places) return out;
    S.places.forEach(function (o) {
      var rank;
      if (o.nn0 === qn || o.alias === qn) rank = 0;
      else if (o.nn0.indexOf(qn) === 0 || o.alias.indexOf(qn) === 0) rank = 1;
      else {
        var own = 0, par = 0;
        for (var j = 0; j < toks.length; j++) {
          var tk = toks[j];
          if (o.words.some(function (w) { return w.indexOf(tk) === 0; })) own++;
          else if (o.par.split(/[\s-]+/).some(function (w) { return w.indexOf(tk) === 0; })) par++;
          else return;
        }
        if (!own) return;
        rank = par ? 3 : 2;
      }
      out.push({ o: o, rank: rank });
    });
    out.sort(function (a, b) { return a.rank - b.rank || a.o.w0 - b.o.w0 || b.o.n - a.o.n; });
    return out.slice(0, max).map(function (x) { return x.o; });
  }
  function regionLabel() { return S.f.ay || S.f.ov || S.f.mk || ''; }
  function syncSearchText() {
    var q = $('q'); if (!q || document.activeElement === q) return;
    q.value = S.sel ? [S.sel.adr || S.sel.t, S.sel.ov, S.sel.ay !== S.sel.ov ? S.sel.ay : ''].filter(Boolean).join(' · ') : regionLabel() || 'Kogu Eesti';
  }
  function pickPlace(o) {
    hideSugg();
    S.sel = null; S.prevView = null;
    S.f.mk = o.k === 'all' ? '' : o.mk; S.f.ov = o.k === 'ov' || o.k === 'ay' ? o.ov : ''; S.f.ay = o.k === 'ay' ? o.ay : '';
    if (S.mode === 'ettevotted' || o.k === 'ay') S.mode = 'kinnistud';
    setModeUI(); syncControls(); refresh();
    var q = $('q'); q.blur(); syncSearchText();
    if (!map) return;
    if (o.k === 'all') flyB(EE_VIEW, { padding: [10, 10] });
    else if (o.s <= o.nn) flyB([[o.s, o.w], [o.nn, o.e]], { maxZoom: o.k === 'ay' ? 15 : 14, padding: [40, 40] });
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
    if (raw.length < 2) { renderSugg(null, null, raw ? null : 'start'); return; }
    var loc = localSearch(raw, 8), pl = placeSearch(raw, 7);
    renderSugg(loc, raw.length >= 3 ? 'wait' : null, pl);
    if (raw.length < 3 || (pl.length && pl[0].nn0 === norm(raw))) { if (raw.length >= 3) renderSugg(loc, [], pl); return; }
    SQ.t = setTimeout(function () {
      var cql = liveCql(raw);
      if (!cql) { renderSugg(loc, [], pl); return; }
      wfs(cql, { count: 10, props: PROPS }).then(function (js) {
        if (seq === SQ.seq) renderSugg(loc, (js.features || []).map(fromFeature), pl);
      }, function () { if (seq === SQ.seq) renderSugg(loc, 'err', pl); });
    }, 300);
  }
  var PIN = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  var PARC = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 8 8-4 8 4-8 4-8-4Zm0 0v8l8 4 8-4V8" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  function renderSugg(loc, live, pl) {
    var sg = $('sugg'), h = '', opts = [], seen = new Set();
    var opt = function (o, sub, cls) {
      var k = opts.push(o) - 1, p = o.p;
      return '<button type="button" class="sg' + (cls ? ' ' + cls : '') + '" role="option" id="sg' + k + '" data-k="' + k + '" aria-selected="false">' + PARC + '<span><b>' + esc(p.adr || p.t) + '</b><small>' +
        esc([p.ay, p.ov].filter(Boolean).join(', ')) + ' · ' + esc(p.t) + '</small><small>' + esc(sub) + '</small></span><em>' + esc(m2(p.ala)) + '</em></button>';
    };
    var popt = function (o) {
      var k = opts.push({ kind: 'place', o: o }) - 1;
      return '<button type="button" class="sg pl" role="option" id="sg' + k + '" data-k="' + k + '" aria-selected="false">' + PIN + '<span><b>' + esc(o.name) + '</b><small>' + esc(o.sub) + '</small></span><em>' + NF.format(o.n) + (o.n === 1 ? ' kinnistu' : ' kinnistut') + '</em></button>';
    };
    if (pl === 'start' || (!loc && !pl)) {
      h += '<div class="sgh">Otsi aadressi, katastritunnust, asulat, valda või maakonda</div>';
      var k0 = opts.push({ kind: 'place', o: { k: 'all', name: 'Kogu Eesti' } }) - 1;
      h += '<button type="button" class="sg pl" role="option" id="sg' + k0 + '" data-k="' + k0 + '" aria-selected="false">' + PIN + '<span><b>Kogu Eesti</b><small>Kõik ' + ((S.places || []).filter(function (o) { return o.k === 'mk'; }).length || 15) + ' maakonda</small></span><em>' + NF.format(S.rows.length) + ' kinnistut</em></button>';
      (S.places || []).filter(function (o) { return o.type === 'Linn'; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 7).forEach(function (o) { h += popt(o); });
      (S.places || []).filter(function (o) { return o.k === 'mk'; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'et'); }).forEach(function (o) { h += popt(o); });
    } else {
      if (pl && pl.length) { h += '<div class="sgh">Kohad</div>'; pl.forEach(function (o) { h += popt(o); }); }
      if (loc && loc.length) {
        h += '<div class="sgh">Arendusmaad</div>';
        loc.forEach(function (x) {
          seen.add(x.p.t);
          var out = S.list.indexOf(x.p) < 0;
          h += opt({ kind: 'l', p: x.p }, purposeText(x.p) + (out ? ' · väljaspool praegust valikut' : ''), out ? 'out' : '');
        });
      }
      if (Array.isArray(live)) {
        var more = live.filter(function (o) { return !seen.has(o.t); });
        if (more.length) {
          h += '<div class="sgh">Kõik katastriüksused · Maa- ja Ruumiameti teenusest</div>';
          more.forEach(function (o) { var d = S.byT.get(o.t); h += d ? opt({ kind: 'l', p: d }, purposeText(d)) : opt({ kind: 'w', p: o }, purposeText(o)); });
        }
        if (!opts.length) h += '<div class="sgh">Ei leitud. Proovi aadressi, katastritunnust, asula, valla või maakonna nime.</div>';
      } else if (live === 'wait') h += '<div class="sgh">Otsin kõigi katastriüksuste seast…</div>';
      else if (live === 'err') h += '<div class="sgh">Ametlik otsinguteenus ei vastanud. Näidatud on kohad ja arendusmaad.</div>';
    }
    SQ.opts = opts; SQ.act = -1;
    sg.innerHTML = h; sg.classList.add('on'); $('q').setAttribute('aria-expanded', 'true');
    if (SQ.enter && opts.length && (Array.isArray(live) || (pl && pl.length && pl[0].nn0 === norm($('q').value)))) { SQ.enter = false; pickSugg(opts[0]); }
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
    if (o.kind === 'place') { pickPlace(o.o); return; }
    $('q').blur();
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
    if (!S.sel && map) S.prevView = { c: map.getCenter(), z: map.getZoom() };
    S.sel = p; S.mode = 'kinnistud';
    if (document.body.classList.contains('wide')) setWide(false);
    setModeUI(); showDetail(p);
    if (o.fly !== false) focusMap(p);
    writeHash(o.push !== false);
    schedDraw(); updatePill(); syncSearchText();
    var pn = $('panel'); if (pn) pn.scrollTop = 0;
  }
  function closeDetail() { S.sel = null; setModeUI(); writeHash(true); schedDraw(); updatePill(); syncSearchText(); }
  function ringsBounds(rg) {
    var s = 90, n = -90, w = 180, e = -180;
    rg.forEach(function (poly) { var r = poly[0]; for (var i = 0; i < r.length; i += 2) { w = Math.min(w, r[i]); e = Math.max(e, r[i]); s = Math.min(s, r[i + 1]); n = Math.max(n, r[i + 1]); } });
    return [[s, w], [n, e]];
  }
  function focusMap(p) {
    if (!map) return;
    if (!ringsOf(p) && p.mki != null && S.data && S.data.mkBbox) {
      var k = String(p.mki);
      if (!S.geomState[k]) { loadGeom(k).then(function () { if (S.sel === p) closeUp(p); }); if (p.lat != null) flyC([p.lat, p.lon], 17); return; }
    }
    closeUp(p);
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
  function popKv(p) {
    if (p.pop2 == null) return kv('Elanikud', '<span class="src">' + (S.data && S.data.layers && S.data.layers.population ? 'teadmata' : 'andmed puuduvad') + '</span>');
    return kv('Elanikud', '2 km: <b>u ' + NF.format(p.pop2) + '</b> · 5 km: u ' + NF.format(p.pop5) + ' · 15 km: u ' + NF.format(p.pop15) + ' <span class="src">Statistikaameti 1 km ruudustik, hinnang</span>');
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
    var idx = S.list.indexOf(p);
    h += '<div class="dnav"><button type="button" class="pb2" id="dBack" aria-label="Tagasi eelmisesse vaatesse">‹ Tagasi</button>' +
      (idx >= 0 ? '<span class="pn"><button type="button" id="dPrev" aria-label="Eelmine kinnistu"' + (idx ? '' : ' disabled') + '>‹</button><span>' + NF.format(idx + 1) + ' / ' + NF.format(S.list.length) + '</span><button type="button" id="dNext" aria-label="Järgmine kinnistu"' + (idx < S.list.length - 1 ? '' : ' disabled') + '>›</button></span>' : '<span></span>') +
      '<button type="button" class="dx" id="dClose" aria-label="Sulge kinnistu">✕</button></div>';
    h += '<h2 class="dtitle">' + esc(p.adr || p.t) + '</h2><div class="src">' + esc(place) + '</div>' +
      '<div class="chips"><button type="button" class="chip m tun" id="dCopyT" title="Kopeeri katastritunnus">' + esc(p.t) + ' ⧉</button>' + purposeChips(p) + '</div>';
    h += '<div class="tiles"><div class="tile"><small>Pindala</small><b>' + m2(p.ala) + '</b></div><div class="tile"><small>Sõidukit ööpäevas</small><b>' + (p.tk != null ? NF.format(p.tk) : '—') + '</b></div>' +
      (p.pop2 != null ? '<div class="tile"><small>Elanikke 2 km raadiuses</small><b>u ' + NF.format(p.pop2) + '</b></div>' : '') + '</div>';
    h += projBox(p) + nearestBox(p);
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
        kv('Liidetav ala', p.gN > 1 ? m2(p.gA) + ' <span class="src">' + p.gN + ' üksust</span>' : '—') + trafficKv(p) + popKv(p) + buildingKv(p) + poiInfo(p) + '</dl>' +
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
    prepLinks(p);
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
    h += '<div class="box unk"><h3 style="margin-top:0">Veel puudu</h3><p class="src" style="margin:0">Sõiduaja analüüs (5–30 minutit) vajab teedevõrgu marsruutimist. Seni kasutatakse elanike arvu 2, 5 ja 15 km raadiuses (Statistikaameti ruudustik) ja liiklussagedust lähimal loendatud teel.</p></div>';
    el.innerHTML = h;
  }
  function pickRegion(g) {
    var pl = !S.f.mk ? placeFor('mk', g.k) : placeFor('ov', S.f.mk, g.k);
    if (!pl) return;
    pickPlace(pl);
    if (pl.k === 'ov') { S.mode = 'kinnistud'; setModeUI(); writeHash(true); }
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
    observeThumbs();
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
    if (CRYPT) h += '<h3>Ligipääs</h3><p class="src">Andmed on krüpteeritud ja avanevad ainult parooli või sinu isikliku lingiga.' + (remembered() ? ' Selles seadmes on ligipääs meelde jäetud, nii et kaart avaneb siin ilma paroolita.' : '') + '</p>' +
      '<p><button type="button" id="keyLink">Kopeeri isiklik link</button> <button type="button" id="forget">Unusta selles seadmes</button></p>' +
      '<p class="src">Isiklik link avab kaardi ilma paroolita igas seadmes ja brauseris, kus selle avad, ja jätab ligipääsu sinna meelde. Hoia linki nagu parooli: kes selle saab, näeb kaarti. Kui vahetad GitHubis parooli (KK_PASSWORD), lakkab vana link töötamast.</p>';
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
    S.wv = (S.wv || 0) + 1;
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
      'Kinnistu registriosa', 'Maksustamishind € (avaandmete väli)', 'Kompaktsus', 'Kuju täituvus', 'Lühem külg m', 'Liidetav ala m²', 'Liidetavaid üksusi', 'Liiklus, sõidukit ööpäevas', 'Kaugus teest m', 'Tee', 'Hooneid', 'Hoonealune m²', 'Naaberhooneid ulatub', 'Elanikke 2 km', 'Elanikke 5 km', 'Elanikke 15 km', 'Katastris muudetud', 'Laiuskraad', 'Pikkuskraad'];
    if (t) head.push('Sobivus: ' + t.name + ' %', 'Asukoht %', 'Arendus %', 'Hinde usaldus %');
    var lines = [head.map(csvCell).join(';')];
    S.list.forEach(function (p) {
      var r = [p.t, p.adr, p.ay, p.ov, p.mk, p.ar, p.tt, p.muud, p.ala, p.om, p.kin, p.tax, p.pp, p.rect, p.short, p.gN > 1 ? p.gA : null, p.gN, p.tk, p.td, p.tn, p.bN, p.bA, p.bP, p.pop2, p.pop5, p.pop15, p.muudet, p.lat, p.lon];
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
  // Kaart liigub nagu varasem versioon: murdosaline suum (0,25 sammu), joonistus liigub ja skaleerub kaardiga kaasa,
  // Eesti vaates maakonnad, keskmisel suumil klastrid ja lähedal kinnistud koos järjekorranumbri ja pindalaga.
  var EE_VIEW = [[57.5, 21.7], [59.8, 28.3]], Z_CLU = 8.5, Z_PAR = 15;
  var RM = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var overlay = null, marks = null, MK = new Map(), ctl = {}, P = null;
  var IC = {
    map: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4Zm0 0v13.5m6-11v13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    photo: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    car: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 16h14M6.5 16v2.5M17.5 16v2.5M4 16v-4l2-5h12l2 5v4M4 12h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="7.5" cy="14" r=".6" fill="currentColor"/><circle cx="16.5" cy="14" r=".6" fill="currentColor"/></svg>',
    shop: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16l-1.5-5h-13L4 9Zm0 0v1.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0V9M5.5 13v7h13v-7M10 20v-4h4v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    grid: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 11h9l3 9M13 11V4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    expand: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    shrink: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    focus: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
    back: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    zoomin: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="m15.5 15.5 5 5M10.5 7.5v6M7.5 10.5h6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    layers: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>'
  };
  function tier() { if (!map) return 'mk'; var z = map.getZoom(); return z < Z_CLU ? 'mk' : z < Z_PAR ? 'cl' : 'par'; }
  function flyB(b, o) {
    o = Object.assign({ padding: [48, 48] }, o || {});
    if (RM) map.fitBounds(b, Object.assign({ animate: false }, o)); else map.flyToBounds(b, Object.assign({ duration: 0.85 }, o));
  }
  function flyC(c, z) { if (RM) map.setView(c, z, { animate: false }); else map.flyTo(c, z, { duration: 0.85 }); }
  function makeOverlay() {
    var O = L.Layer.extend({
      options: { padding: 0.2, pane: 'kkPane' },
      onAdd: function () {
        if (!this._c) {
          this._c = L.DomUtil.create('canvas', 'kk-canvas leaflet-zoom-animated');
          this._c.setAttribute('aria-hidden', 'true');
          this._ctx = this._c.getContext('2d');
        }
        this.getPane().appendChild(this._c);
        this._update();
      },
      onRemove: function () { L.DomUtil.remove(this._c); },
      getEvents: function () {
        var e = { viewreset: this._reset, zoom: this._onZoom, moveend: this._update, move: this._onMove, resize: this._update };
        if (this._zoomAnimated) e.zoomanim = this._onAnimZoom;
        return e;
      },
      _onAnimZoom: function (ev) { this._tf(ev.center, ev.zoom); },
      _onZoom: function () { this._tf(this._map.getCenter(), this._map.getZoom()); },
      _tf: function (center, zoom) {
        if (!this._center) return;
        var m = this._map, scale = m.getZoomScale(zoom, this._zoom), half = m.getSize().multiplyBy(0.5 + this.options.padding),
          tl = half.multiplyBy(-scale).add(m.project(this._center, zoom)).subtract(m._getNewPixelOrigin(center, zoom));
        if (L.Browser.any3d) L.DomUtil.setTransform(this._c, tl, scale); else L.DomUtil.setPosition(this._c, tl);
      },
      _reset: function () { this._update(); this._tf(this._center, this._zoom); },
      _onMove: function () {
        var m = this._map;
        if (!this._bounds || m._animatingZoom || m.getZoom() !== this._zoom) return;
        var a = m.containerPointToLayerPoint([0, 0]), b = a.add(m.getSize()), B = this._bounds;
        if (a.x < B.min.x || a.y < B.min.y || b.x > B.max.x || b.y > B.max.y) this._update();
      },
      _update: function () {
        var m = this._map;
        if (!m || (m._animatingZoom && this._bounds)) return;
        var p = this.options.padding, size = m.getSize(), min = m.containerPointToLayerPoint(size.multiplyBy(-p)).round();
        this._bounds = new L.Bounds(min, min.add(size.multiplyBy(1 + p * 2)).round());
        this._center = m.getCenter(); this._zoom = m.getZoom(); this._po = m.getPixelOrigin();
        this._r = Math.min(2, window.devicePixelRatio || 1);
        var s = this._bounds.getSize(), c = this._c, a = m.layerPointToLatLng(this._bounds.min), b = m.layerPointToLatLng(this._bounds.max);
        this._llb = { s: b.lat, w: a.lng, n: a.lat, e: b.lng };
        L.DomUtil.setPosition(c, min);
        c.width = Math.round(s.x * this._r); c.height = Math.round(s.y * this._r);
        c.style.width = s.x + 'px'; c.style.height = s.y + 'px';
        paint();
      }
    });
    return new O();
  }
  function ctlBox(pos, cls, build) {
    var C = L.Control.extend({ options: { position: pos }, onAdd: function () {
      var el = L.DomUtil.create('div', 'leaflet-control ' + cls);
      L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el);
      build(el);
      return el;
    } });
    return new C().addTo(map);
  }
  function btn(parent, cls, label, html, fn) {
    var b = L.DomUtil.create('button', cls, parent);
    b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = html;
    L.DomEvent.on(b, 'click', function (e) { L.DomEvent.stop(e); fn(b); });
    return b;
  }
  function initMap() {
    if (!window.L) { $('map').innerHTML = '<div class="note" style="margin:16px">Kaarditeeki ei õnnestunud laadida. Otsing ja loend töötavad.</div>'; return; }
    map = L.map('map', { zoomControl: false, attributionControl: false, zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90,
      minZoom: 5.5, maxZoom: 19, maxBounds: [[54.6, 16], [62.2, 34]], maxBoundsViscosity: 0.75,
      zoomAnimation: !RM, fadeAnimation: !RM, markerZoomAnimation: !RM, inertia: !RM });
    map.fitBounds(EE_VIEW, { padding: [10, 10] });
    map.createPane('kkPane').style.zIndex = 450;
    map.createPane('kkMarks').style.zIndex = 620;
    layers.kaart = L.tileLayer(TILES + 'kaart@GMC/{z}/{x}/{y}.png', { tms: true, maxNativeZoom: 18, maxZoom: 19 });
    layers.foto = L.tileLayer(TILES + 'foto@GMC/{z}/{x}/{y}.jpg', { tms: true, maxNativeZoom: 18, maxZoom: 19 });
    layers.hyb = L.tileLayer(TILES + 'hybriid@GMC/{z}/{x}/{y}.png', { tms: true, maxNativeZoom: 18, maxZoom: 19 });
    layers.cad = L.tileLayer.wms(WMS, { layers: 'kataster:ky_kehtiv', format: 'image/png', transparent: true, minZoom: 14, maxZoom: 19, opacity: 0.85 });
    layers.kaart.addTo(map);
    if (S.cadOn) layers.cad.addTo(map);
    // vasakul üleval: aluskaart ja kihid (olemasolevad nupud tõstetakse kaardi sisse)
    ctlBox('topleft', 'kk-row', function (el) { var mc = document.querySelector('.mapctl'); if (mc) el.appendChild(mc); });
    // paremal üleval: suurem kaart, suum, kõik tulemused
    ctlBox('topright', 'kk-col', function (el) {
      ctl.wide = btn(L.DomUtil.create('div', 'kk-ctl', el), 'kk-ib', 'Suurem kaart', IC.expand, function () { setWide(!document.body.classList.contains('wide')); });
      var z = L.DomUtil.create('div', 'kk-ctl kk-zoom', el);
      ctl.zin = btn(z, 'kk-ib', 'Suurenda', '<span aria-hidden="true">+</span>', function () { map.zoomIn(); });
      ctl.zout = btn(z, 'kk-ib', 'Vähenda', '<span aria-hidden="true">−</span>', function () { map.zoomOut(); });
      ctl.fit = btn(L.DomUtil.create('div', 'kk-ctl', el), 'kk-ib', 'Näita kõiki tulemusi', IC.focus, fitResults);
    });
    L.control.scale({ imperial: false, position: 'bottomleft', maxWidth: 110 }).addTo(map);
    ctlBox('bottomleft', 'kk-pill', function (el) { ctl.pill = el; });
    ctlBox('bottomright', 'kk-att', function (el) { ctl.att = el; });
    ctlBox('bottomright', 'kk-legend', function (el) { legend = el; });
    overlay = makeOverlay().addTo(map);
    marks = L.layerGroup().addTo(map);
    map.on('moveend', function () { loadGeomInView(); updatePill(); updateZoomBtns(); if (S.f.view) refreshSoon(); });
    map.on('click', onMapClick);
    map.on('mousemove', debounce(function (e) { if (!map._animatingZoom) map.getContainer().style.cursor = hitParcel(e.containerPoint) ? 'pointer' : ''; }, 40));
    renderAtt(); updateMarks(); updatePill(); updateZoomBtns();
  }
  function updateZoomBtns() {
    if (!ctl.zin) return;
    ctl.zin.disabled = map.getZoom() >= map.getMaxZoom(); ctl.zout.disabled = map.getZoom() <= map.getMinZoom();
  }
  function setWide(on) {
    document.body.classList.toggle('wide', !!on);
    if (ctl.wide) { ctl.wide.innerHTML = on ? IC.shrink : IC.expand; var l = on ? 'Näita nimekirja' : 'Suurem kaart'; ctl.wide.title = l; ctl.wide.setAttribute('aria-label', l); ctl.wide.setAttribute('aria-pressed', String(!!on)); }
    if (map) map.invalidateSize();
  }
  function listBounds(list) {
    var s = 90, n = -90, w = 180, e = -180, k = 0;
    list.forEach(function (p) { if (p.lat == null) return; k++; s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lon); e = Math.max(e, p.lon); });
    return k ? [[s, w], [n, e]] : null;
  }
  function fitResults() {
    var b = listBounds(S.list);
    if (!b) { toast('Praeguse valikuga kinnistuid pole'); return; }
    flyB(b, { maxZoom: 16 });
  }
  function goAllEstonia() {
    var had = S.f.mk || S.f.ov || S.f.ay;
    S.sel = null; S.prevView = null; S.f.mk = ''; S.f.ov = ''; S.f.ay = '';
    if (S.mode !== 'kinnistud') S.mode = 'kinnistud';
    setModeUI(); syncControls();
    if (had) refresh(); else { writeHash(true); schedDraw(); updateMarks(); }
    syncSearchText();
    flyB(EE_VIEW, { padding: [10, 10] });
  }
  function closeUp(p) {
    var rg = ringsOf(p);
    if (rg && rg.length) flyB(ringsBounds(rg), { maxZoom: 17.5, padding: [70, 70] });
    else if (p.lat != null) flyC([p.lat, p.lon], 17);
  }
  function surroundings(p) { if (p.lat != null) flyC([p.lat, p.lon], 14.5); }
  function updatePill() {
    var el = ctl.pill; if (!el) return;
    var t = tier(), h = '', key;
    if (S.sel) {
      var near = map.getZoom() >= 16;
      key = 'sel' + (near ? 1 : 0);
      h = '<button type="button" class="pb dark" data-pill="back">' + IC.back + '<span>Tagasi</span></button>' +
        '<button type="button" class="pb" data-pill="' + (near ? 'around' : 'close') + '">' + (near ? IC.expand + '<span>Ümbrus</span>' : IC.zoomin + '<span>Lähivaade</span>') + '</button>';
    } else if (t === 'mk') { key = 'mk'; h = '<span class="pl">' + IC.layers + '<span>Kinnistuid maakonnas</span></span>'; }
    else {
      key = t;
      h = '<button type="button" class="pb" data-pill="all">' + IC.map + '<span>Kogu Eesti</span></button>' + (t === 'cl' ? '<span class="pl">Kinnistuid piirkonnas</span>' : '');
    }
    if (el.dataset.key === key) return;
    el.dataset.key = key; el.innerHTML = h;
    if (!el.dataset.bound) {
      el.dataset.bound = '1';
      L.DomEvent.on(el, 'click', function (e) {
        var b = e.target.closest('[data-pill]'); if (!b) return;
        var a = b.dataset.pill;
        if (a === 'all') goAllEstonia();
        else if (a === 'back') backFromParcel();
        else if (a === 'close' && S.sel) closeUp(S.sel);
        else if (a === 'around' && S.sel) surroundings(S.sel);
      });
    }
  }
  function backFromParcel() {
    var v = S.prevView;
    closeDetail();
    S.prevView = null;
    if (v) { if (RM) map.setView(v.c, v.z, { animate: false }); else map.flyTo(v.c, v.z, { duration: 0.7 }); }
  }
  function renderAtt() {
    var el = ctl.att; if (!el) return;
    var osm = !!(S.pois && (S.poiOn || S.mode === 'ettevotted'));
    el.innerHTML = '<button type="button" class="att" aria-expanded="false">Maa- ja Ruumiamet' + (osm ? ' · OpenStreetMap' : '') + '</button> · <a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>' +
      '<div class="attx" hidden>Aluskaart, ortofoto ja katastripiirid ' + ATT + (osm ? '. ' + OSM_ATT : '') + '. Kaarditeek <a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>.</div>';
    var b = el.querySelector('.att');
    L.DomEvent.on(b, 'click', function () { var x = el.querySelector('.attx'), on = x.hidden; x.hidden = !on; b.setAttribute('aria-expanded', String(on)); });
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
      for (var i = 0; i < r.xs.length; i++) { var x = LX(r.xs[i]), y = LY(r.ys[i]); if (i) g2.lineTo(x, y); else g2.moveTo(x, y); }
      g2.strokeStyle = c[1]; g2.globalAlpha = 0.9; g2.lineWidth = c[2] * f; g2.stroke(); g2.globalAlpha = 1;
    });
  }
  function hitTraffic(cp) {
    var best = null, bd = 81, ll = map.containerPointToLatLng(cp), tol = 0.01, Q = projNow(), lp = map.containerPointToLayerPoint(cp);
    S.traffic.forEach(function (r) {
      if (ll.lat < r.bb[0] - tol || ll.lat > r.bb[2] + tol || ll.lng < r.bb[1] - tol * 2 || ll.lng > r.bb[3] + tol * 2) return;
      for (var i = 1; i < r.xs.length; i++) {
        var x1 = Q.x(r.xs[i - 1]), y1 = Q.y(r.ys[i - 1]), x2 = Q.x(r.xs[i]), y2 = Q.y(r.ys[i]);
        var dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((lp.x - x1) * dx + (lp.y - y1) * dy) / L2)) : 0;
        var ex = x1 + t * dx - lp.x, ey = y1 + t * dy - lp.y, d = ex * ex + ey * ey;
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
  function aiData(p) {
    var L = [], place = [p.ay, p.ov, p.mk].filter(Boolean).join(', '), gen = S.meta && ts(S.meta.generated);
    L.push('KINNISTU (Maa- ja Ruumiameti kataster' + (gen ? ', seis ' + gen.d : '') + ')');
    L.push('Aadress: ' + (p.adr || '—') + '; ' + place);
    L.push('Katastritunnus: ' + p.t + '; pindala ' + (p.ala > 0 ? NF.format(Math.round(p.ala)) + ' m²' : 'teadmata') + '; sihtotstarve: ' + purposeText(p));
    if (p.om || p.tax != null) L.push('Omandivorm: ' + (p.om || '—') + (p.tax != null ? '; maksustamishind ' + eur(p.tax) : ''));
    if (p.rect != null || p.short != null) L.push('Kuju: täituvus ' + pct1(p.rect) + ', lühem külg ≈ ' + n0(p.short) + ' m' + (p.gN > 1 ? '; naabritega liidetav ala ' + size(p.gA) + ' (' + p.gN + ' üksust)' : ''));
    if (p.bN != null) L.push('Hooned: ' + (!p.bN && !p.bP ? 'hooneta (ETAK)' : p.bN + ' hoonet, hoonealune ≈ ' + m2(p.bA)));
    if (p.pop2 != null) L.push('Elanikke (Statistikaamet 1 km ruudustik, hinnang): 2 km raadiuses u ' + NF.format(p.pop2) + ', 5 km u ' + NF.format(p.pop5) + ', 15 km u ' + NF.format(p.pop15));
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
    var tl = KKScore.TYPES.map(function (t) { return [t.name, scoreOf(p, t)]; }).filter(function (x) { return x[1].overall != null; })
      .sort(function (a, b) { return b[1].overall - a[1].overall; }).slice(0, 5);
    if (tl.length) L.push('', 'KRUNDIKAARDI SOBIVUSHINNE ARENDUSTÜÜPIDELE (0–100; usaldus = andmetega kaetud osa)', tl.map(function (x) { return x[0] + ' ' + x[1].overall + ' (usaldus ' + x[1].reliability + ' %)'; }).join('; '));
    return L.join('\n');
  }
  function aiBox(p) {
    var ok = !!CFG.workspaceUrl, q = aiData(p);
    S.aiQ = q;
    return '<div class="box aibox"><h3 style="margin-top:0">AI analüüs: kes siia laieneks?</h3>' +
      '<p class="src" style="margin-top:0">Claude hindab kinnistu, kettide asukohtade, liikluse ja elanike andmete põhjal, millised ettevõtted siia kõige tõenäolisemalt laieneda tahaksid, ning kontrollib veebist kettide värskeid plaane. Analüüs tehakse otse sinu Minu projektid lehel ja salvestub kinnistu juurde; sobivad ettevõtted saab ühe klõpsuga rentnike nimekirja lisada.</p>' +
      (ok ? '<a class="aibtn" id="aiGo" href="' + esc(CFG.workspaceUrl) + '" target="_blank" rel="noopener">Tee AI analüüs</a>' : '<p class="src">Töölaua aadress puudub seadistuses.</p>') +
      (S.pois ? '' : '<p class="src">' + (S.poisErr ? 'Ettevõtete andmeid ei õnnestunud laadida, analüüs tugineb ainult kinnistu andmetele.' : 'Laadin ettevõtete andmeid, hetke pärast on analüüs täpsem.') + '</p>') +
      '<details class="aiq"><summary>Milliseid andmeid analüüs kasutab</summary><p class="src">Kinnistu andmed ja Krundikaardi hinded liiguvad lingiga Minu projektidesse; kettide asukohad ja lähiümbruse arvutab Minu projektid oma koopiast. Allpool on samad andmed Krundikaardi praeguse seisuga.</p><pre>' + esc(q) + '</pre><button type="button" class="lnk" id="aiCopy">Kopeeri tekst</button></details></div>';
  }
  function nearestBox(p) {
    if (p.lat == null || !S.grid) return '';
    var out = [];
    eachNear(S.grid, p.lat, p.lon, 2000, function (q) { if (q === p || q.t === p.t) return; var d = distM(p.lat, p.lon, q.lat, q.lon); if (d <= 2000) out.push([d, q]); });
    if (!out.length) return '';
    out.sort(function (a, b) { return a[0] - b[0]; });
    return '<div class="box near"><h3 style="margin-top:0">Lähimad kinnistud</h3>' + out.slice(0, 4).map(function (x) {
      var q = x[1];
      return '<a href="#p=' + encodeURIComponent(q.t) + '" class="nr" data-sel="' + q.i + '"><i class="dotk k-' + kindOf(q) + '"></i><b>' + esc(q.adr || q.t) + '</b><span>' + esc(m2(q.ala)) + '</span><span class="src">' + n0(x[0]) + ' m</span><span aria-hidden="true">›</span></a>';
    }).join('') + '</div>';
  }
  function projBox(p) {
    if (!CFG.workspaceUrl) return '<div class="acts2"><button type="button" class="btnl" id="dCopy">Kopeeri link</button></div>';
    return '<div class="acts2"><a class="pri btnl" id="pjAdd" href="' + esc(CFG.workspaceUrl) + '" target="_blank" rel="noopener">＋ Lisa projektidesse</a><button type="button" class="btnl" id="dCopy">Kopeeri link</button>' +
      (p.lat != null ? '<a class="btnl" href="https://www.google.com/maps/search/?api=1&amp;query=' + p.lat.toFixed(6) + '%2C' + p.lon.toFixed(6) + '" target="_blank" rel="noopener">Google Maps</a>' : '') + '</div>';
  }
  // ---------------- Minu projektid ----------------
  // claude.ai annab töölauale edasi ainult kuni 128 märgi pikkuse aadressi lõpu, seega kinnistu andmed pakitakse lühilingiks
  // (site/kklink.js, sama fail on ka Minu projektid lehel). Lingiga liiguvad kinnistu andmed ja Krundikaardi hinded; kettide
  // asukohad ja lähiümbruse arvutab Minu projektid oma koopiast. Sama link kopeeritakse lõikelauale varuks.
  function linkObj(p) {
    var sc = {};
    KKScore.TYPES.forEach(function (t) { var s = scoreOf(p, t); if (s && s.overall != null) sc[t.id] = { overall: s.overall, reliability: s.reliability }; });
    return { t: p.t, adr: p.adr, ay: p.ay, ov: p.ov, mk: p.mk, ala: p.ala, ar: p.ar, tt: p.tt, muud: p.muud, om: p.om, tax: p.tax, lat: p.lat, lon: p.lon,
      rect: p.rect, short: p.short, gN: p.gN, gA: p.gA, tk: p.tk, td: p.td, tn: p.tn, bN: p.bN, bP: p.bP, bA: p.bA, pop2: p.pop2, pop5: p.pop5, pop15: p.pop15,
      at: S.meta && S.meta.generated ? String(S.meta.generated).slice(0, 10) : '', scores: sc };
  }
  function prepLinks(p) {
    S.pjUrl = S.aiUrl = null;
    if (!CFG.workspaceUrl || typeof KKLink === 'undefined') return;
    var o = linkObj(p);
    S.pjUrl = CFG.workspaceUrl + '#' + KKLink.encode(o, 'lisa').name; S.aiUrl = CFG.workspaceUrl + '#' + KKLink.encode(o, 'ai').name;
    var a = $('pjAdd'), b = $('aiGo');
    if (a) a.href = S.pjUrl; if (b) b.href = S.aiUrl;
  }
  function toWorkspace(url, what) {
    if (!url) return;
    try { navigator.clipboard.writeText(url).catch(function () {}); } catch (e) { /* lõikelaud pole lubatud */ }
    toast('Avan Minu projektid' + what + '. Kui kinnistut seal ei ilmu, vajuta seal „Lisa Krundikaardilt“ ja kleebi link (see on lõikelaual).');
  }

  function renderLegend() {
    if (!legend) return;
    var t = tier(), h = '';
    if (t !== 'mk' || S.sel) h += '<span><i style="background:' + COLOR.ari + '"></i>Ärimaa</span><span><i style="background:' + COLOR.toot + '"></i>Tootmismaa</span><span><i style="background:' + COLOR.both + '"></i>Mõlemad</span>';
    if (S.poiOn && S.pois) h += '<span class="lg-b">' + S.pois.cats.map(function (c, i) { return '<span><i style="background:' + POI_COL[i] + ';border-radius:2px"></i>' + esc(c) + '</span>'; }).join('') + '</span>';
    if (S.trafficOn) h += '<span class="src" style="flex-basis:100%">Liiklus, sõidukit ööpäevas' + (S.traffic ? '' : S.trafficErr ? ': andmed puuduvad' : ': laadin…') + '</span>' + TCLS.slice().reverse().map(function (c, i, a) { return '<span><i style="background:' + c[1] + ';border-radius:2px;height:' + Math.max(3, c[2]) + 'px;width:16px;vertical-align:2px"></i>' + (c[0] ? NF.format(c[0]) + (i < a.length - 1 ? '–' + NF.format(a[i + 1][0]) : '+') : '< 1000') + '</span>'; }).join('');
    if (map && S.cadOn && map.getZoom() < 14 && t !== 'mk') h += '<span class="src" style="flex-basis:100%">Kõik katastripiirid paistavad suumil 14+</span>';
    if (legend._h === h) return;
    legend._h = h; legend.innerHTML = h; legend.hidden = !h;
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
      loadGeom(k);
    });
  }
  function loadGeom(k) {
    if (S.geomState[k]) return S.geomState[k].p;
    var st = S.geomState[k] = { s: 'loading' };
    st.p = getData('data/geom/' + k + '.json', 120000).then(function (g) { g.i.forEach(function (ri, j) { S.geom[ri] = g.g[j]; }); st.s = 'ok'; schedDraw(); if (S.listThumbs) S.listThumbs(); }, function () { st.s = 'err'; });
    return st.p;
  }
  var drawQ = false;
  function schedDraw() { if (!drawQ && map) { drawQ = true; requestAnimationFrame(paint); } }
  // Projektsioon lõuendi kihi pikslitesse (sama mis Leafleti EPSG:3857); my = Mercatori y (vt mercY).
  function LX(lon) { return P.ws * (lon + 180) / 360 - P.ox; }
  function LY(my) { return P.ws * (0.5 - my / 6.283185307179586) - P.oy; }
  function projNow() {
    var ws = 256 * Math.pow(2, map.getZoom()), po = map.getPixelOrigin();
    return { x: function (lon) { return ws * (lon + 180) / 360 - po.x; }, y: function (my) { return ws * (0.5 - my / 6.283185307179586) - po.y; } };
  }
  function pathRings(rg) {
    g2.beginPath();
    rg.forEach(function (poly) {
      poly.forEach(function (r) {
        for (var i = 0; i < r.length; i += 2) { var x = LX(r[i]), y = LY(mercY(r[i + 1])); if (i) g2.lineTo(x, y); else g2.moveTo(x, y); }
        g2.closePath();
      });
    });
  }
  function eachInBox(grid, b, fn) {
    if (!grid) return;
    var y0 = Math.floor(b.s / CY), y1 = Math.floor(b.n / CY), x0 = Math.floor(b.w / CX), x1 = Math.floor(b.e / CX);
    if ((y1 - y0 + 1) * (x1 - x0 + 1) > grid.size) { grid.forEach(function (c) { for (var j = 0; j < c.length; j++) fn(c[j]); }); return; }
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { var c = grid.get(y * 10000 + x); if (c) for (var j = 0; j < c.length; j++) fn(c[j]); }
  }
  // Klastrid: ruudustik 64 px absoluutsetes pikslites (asend ei muutu kaarti nihutades), lähestikused klastrid liidetakse.
  function clusterize(bx) {
    var cell = 64, cells = new Map(), arr = [], singles = [];
    eachInBox(S.grid, bx, function (p) {
      if (p.lat < bx.s || p.lat > bx.n || p.lon < bx.w || p.lon > bx.e) return;
      var X = LX(p.lon), Y = LY(p.my), k = Math.floor((X + P.ox) / cell) * 1e6 + Math.floor((Y + P.oy) / cell), c = cells.get(k);
      if (!c) cells.set(k, c = { n: 0, x: 0, y: 0, la: 0, lo: 0, s: 90, w: 180, nn: -90, e: -180, one: null });
      c.n++; c.x += X; c.y += Y; c.la += p.lat; c.lo += p.lon; c.one = p;
      if (p.lat < c.s) c.s = p.lat; if (p.lat > c.nn) c.nn = p.lat; if (p.lon < c.w) c.w = p.lon; if (p.lon > c.e) c.e = p.lon;
    });
    cells.forEach(function (c) { c.x /= c.n; c.y /= c.n; arr.push(c); });
    arr.sort(function (a, b) { return b.n - a.n; });
    var acc = [], hash = new Map(), R = 40;
    arr.forEach(function (c) {
      var hx = Math.floor(c.x / R), hy = Math.floor(c.y / R), hit = null;
      for (var dx = -1; dx <= 1 && !hit; dx++) for (var dy = -1; dy <= 1 && !hit; dy++) {
        var l = hash.get((hx + dx) * 1e6 + (hy + dy)); if (!l) continue;
        for (var i = 0; i < l.length; i++) { var o = l[i], ex = o.x - c.x, ey = o.y - c.y; if (ex * ex + ey * ey < R * R) { hit = o; break; } }
      }
      if (hit) {
        var n = hit.n + c.n;
        hit.la += c.la; hit.lo += c.lo; hit.n = n; hit.one = null;
        hit.s = Math.min(hit.s, c.s); hit.nn = Math.max(hit.nn, c.nn); hit.w = Math.min(hit.w, c.w); hit.e = Math.max(hit.e, c.e);
        return;
      }
      acc.push(c);
      var k2 = hx * 1e6 + hy; (hash.get(k2) || hash.set(k2, []).get(k2)).push(c);
    });
    var clu = [];
    acc.forEach(function (c) { if (c.n === 1 && c.one) singles.push(c.one); else { c.lat = c.la / c.n; c.lon = c.lo / c.n; clu.push(c); } });
    S.clu = clu; S.singles = singles;
  }
  function dot(x, y, r, col) { g2.beginPath(); g2.arc(x, y, r, 0, 6.2832); g2.fillStyle = col; g2.fill(); g2.lineWidth = 1.6; g2.strokeStyle = '#fff'; g2.stroke(); }
  function paint() {
    drawQ = false;
    var o = overlay; if (!o || !o._bounds) return;
    var ctx = o._ctx, c = o._c, r = o._r, mn = o._bounds.min;
    g2 = ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(r, 0, 0, r, -mn.x * r, -mn.y * r);
    P = { ws: 256 * Math.pow(2, o._zoom), ox: o._po.x, oy: o._po.y };
    var z = o._zoom, b = o._llb, inB = function (la, lo) { return la >= b.s && la <= b.n && lo >= b.w && lo <= b.e; }, t = z < Z_CLU ? 'mk' : z < Z_PAR ? 'cl' : 'par';
    if (S.poiOn && S.pois && z >= 11) {
      var labels = z >= 16 ? [] : null;
      eachInBox(S.poiGrid, b, function (q) {
        if (!inB(q[0], q[1])) return;
        var x = LX(q[1]), y = LY(mercY(q[0])); ctx.fillStyle = POI_COL[q[2]] || '#666'; ctx.fillRect(x - 3, y - 3, 6, 6);
        if (labels && labels.length < 150) labels.push([x, y, q[3]]);
      });
      if (labels) { ctx.font = '600 11px Figtree,system-ui,sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.fillStyle = '#222'; labels.forEach(function (l) { ctx.strokeText(l[2], l[0] + 6, l[1] + 4); ctx.fillText(l[2], l[0] + 6, l[1] + 4); }); }
    }
    if (S.trafficOn && S.traffic) drawTraffic(b, z);
    S.clu = null; S.singles = null; S.inView = null;
    if (t === 'cl') {
      clusterize(b);
      S.singles.forEach(function (p) { dot(LX(p.lon), LY(p.my), z >= 12 ? 5.5 : 4.5, COLOR[kindOf(p)]); });
    } else if (t === 'par') {
      var mpp = 156543.03 * Math.cos(o._center.lat * Math.PI / 180) / Math.pow(2, z), vis = [];
      eachInBox(S.grid, b, function (p) {
        if (!inB(p.lat, p.lon)) return;
        vis.push(p);
        var col = COLOR[kindOf(p)], rg = Math.sqrt(p.ala || 0) / mpp >= 3 ? ringsOf(p) : null;
        if (rg) { pathRings(rg); ctx.fillStyle = col + '45'; ctx.fill('evenodd'); ctx.strokeStyle = col; ctx.lineWidth = z >= 16.5 ? 2.2 : 1.7; ctx.stroke(); }
      });
      vis.forEach(function (p) { dot(LX(p.lon), LY(p.my), 4, COLOR[kindOf(p)]); });
      S.inView = vis;
    }
    if (S.mode === 'ettevotted' && S.brand) brandPts().forEach(function (q) {
      if (!inB(q[0], q[1])) return;
      ctx.beginPath(); ctx.arc(LX(q[1]), LY(mercY(q[0])), 6, 0, 6.2832); ctx.fillStyle = POI_COL[q[2]] || '#c00'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    });
    [S.hov, S.sel].forEach(function (p, k) {
      if (!p || p.lat == null) return;
      var rg = ringsOf(p), col = k ? '#101a16' : '#111', kc = COLOR[kindOf(p)];
      if (rg && z >= 13) {
        pathRings(rg);
        if (k) { ctx.fillStyle = kc + 'aa'; ctx.fill('evenodd'); }
        ctx.lineWidth = k ? 6 : 5; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.lineWidth = k ? 3 : 2.4; ctx.strokeStyle = col; ctx.stroke();
        return;
      }
      var x = LX(p.lon), y = LY(p.my);
      ctx.beginPath(); ctx.arc(x, y, 10, 0, 6.2832); ctx.lineWidth = 5; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.lineWidth = 2.8; ctx.strokeStyle = col; ctx.stroke();
      dot(x, y, 5, kc);
    });
    updateMarks();
  }
  // ---------------- kaardimärgid (maakonnad, klastrid, kinnistute sildid) ----------------
  function rankOf(p) { return p && p.i != null && S.rank ? S.rank[p.i] : 0; }
  function syncMarks(want) {
    var keep = new Set();
    want.forEach(function (w) {
      keep.add(w.key);
      if (MK.has(w.key)) return;
      var m = L.marker(w.ll, { icon: L.divIcon({ className: w.cls, html: w.html, iconSize: [0, 0], iconAnchor: [0, 0] }), keyboard: true, pane: 'kkMarks', zIndexOffset: w.zi || 0 });
      m.on('click', w.click);
      if (w.p) m.on('mouseover', function () { if (S.hov !== w.p) { S.hov = w.p; schedDraw(); } }).on('mouseout', function () { if (S.hov === w.p) { S.hov = null; schedDraw(); } });
      m.addTo(marks);
      var el = m.getElement();
      if (el) { el.setAttribute('aria-label', w.label); el.title = w.label; }
      MK.set(w.key, m);
    });
    MK.forEach(function (m, k) { if (!keep.has(k)) { marks.removeLayer(m); MK.delete(k); } });
  }
  function labelMark(p, sel) {
    var rk = rankOf(p), a = m2(p.ala), kind = kindOf(p);
    return { key: 'l' + (p.i != null ? p.i : p.t) + (sel ? 's' : '') + ':' + rk, ll: [p.lat, p.lon], cls: 'kk-lab', zi: sel ? 1000 : -rk,
      html: '<div class="lb k-' + kind + (sel ? ' sel' : '') + '">' + (rk ? '<b>' + rk + '</b>' : '') + '<span>' + esc(a) + '</span></div>',
      label: (p.adr || p.t) + ' · ' + a + ' · ' + purposeText(p), p: p, click: function () { select(p, { fly: false }); } };
  }
  function updateMarks() {
    if (!map || !marks) return;
    var t = tier(), want = [], z = map.getZoom();
    if (t === 'mk') {
      (S.bubbles || []).forEach(function (g) {
        var d = Math.round(Math.min(58, 34 + Math.sqrt(g.n) * 0.42));
        want.push({ key: 'b' + g.mk + ':' + g.n + ':' + d, ll: [g.lat, g.lon], cls: 'kk-bub', html: '<div class="bb" style="width:' + d + 'px;height:' + d + 'px">' + NF.format(g.n) + '</div>',
          label: mkShort(g.mk) + ' · ' + NF.format(g.n) + (g.n === 1 ? ' kinnistu' : ' kinnistut'), click: function () { var pl = placeFor('mk', g.mk); if (pl) pickPlace(pl); } });
      });
    } else if (t === 'cl') {
      (S.clu || []).forEach(function (c) {
        var d = c.n < 10 ? 30 : c.n < 100 ? 36 : c.n < 1000 ? 42 : 48;
        want.push({ key: 'c' + Math.round(c.lat * 1e5) + ':' + Math.round(c.lon * 1e5) + ':' + c.n + ':' + z, ll: [c.lat, c.lon], cls: 'kk-clu',
          html: '<div class="cc" style="width:' + d + 'px;height:' + d + 'px">' + NF.format(c.n) + '</div>', label: 'Suurenda · ' + NF.format(c.n) + ' kinnistut',
          click: function () {
            var b = [[c.s, c.w], [c.nn, c.e]], tz = map.getBoundsZoom(b, false, L.point(140, 140));
            if (tz < z + 1) { flyC([c.lat, c.lon], Math.min(Z_PAR + 0.75, z + 2)); return; }
            flyB(b, { padding: [70, 70], maxZoom: Math.max(Z_PAR + 0.75, Math.min(18, z + 4)) });
          } });
      });
    } else {
      var vis = (S.inView || []).filter(function (p) { return p !== S.sel; }).sort(function (a, b) { return (rankOf(a) || 1e9) - (rankOf(b) || 1e9); });
      var placed = [], Q = projNow(), lim = 260;
      vis.forEach(function (p) {
        if (placed.length >= lim) return;
        var x = Q.x(p.lon), y = Q.y(p.my), rk = rankOf(p), w = 26 + m2(p.ala).length * 7.4 + (rk ? String(rk).length * 7.6 + 16 : 0), r = [x - w / 2, y - 42, x + w / 2, y - 10];
        for (var i = 0; i < placed.length; i++) { var q = placed[i]; if (r[0] < q[2] + 3 && r[2] > q[0] - 3 && r[1] < q[3] + 2 && r[3] > q[1] - 2) return; }
        placed.push(r);
        want.push(labelMark(p));
      });
    }
    if (S.sel && S.sel.lat != null && t !== 'mk') want.push(labelMark(S.sel, true));
    syncMarks(want);
    renderLegend();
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
    if (!map || !S.grid) return null;
    var t = tier(); if (t === 'mk') return null;
    var Q = projNow(), lp = map.containerPointToLayerPoint(cp), ll = map.containerPointToLatLng(cp), best = null, bd = t === 'cl' ? 110 : 160;
    var cand = t === 'cl' ? (S.singles || []) : null;
    var test = function (p) {
      if (bd < 0) return;
      if (t === 'par') { var rg = ringsOf(p); if (rg && pip(ll.lng, ll.lat, rg)) { best = p; bd = -1; return; } }
      var dx = Q.x(p.lon) - lp.x, dy = Q.y(p.my) - lp.y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = p; }
    };
    if (cand) cand.forEach(test); else eachInBox(S.grid, { s: ll.lat - 0.01, n: ll.lat + 0.01, w: ll.lng - 0.02, e: ll.lng + 0.02 }, test);
    return best;
  }
  function hitPoi(cp, rows) {
    var best = null, bd = 100, Q = projNow(), lp = map.containerPointToLayerPoint(cp);
    rows.forEach(function (q) { var dx = Q.x(q[1]) - lp.x, dy = Q.y(mercY(q[0])) - lp.y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = q; } });
    return best;
  }
  function onMapClick(e) {
    var tg = e.originalEvent && e.originalEvent.target;
    if (tg && tg.closest && tg.closest('.leaflet-marker-icon,.leaflet-control')) return;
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
    S.mode = m; setModeUI(); renderAtt();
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
    $('fMk').addEventListener('change', function (e) { S.f.mk = e.target.value; S.f.ov = ''; S.f.ay = ''; fillOv(); refresh(); });
    $('fOv').addEventListener('change', function (e) { S.f.ov = e.target.value; S.f.ay = ''; refresh(); });
    $('fOm').addEventListener('change', function (e) { S.f.om = e.target.value; refresh(); });
    $('fType').innerHTML = '<option value="">Vali arendustüüp</option>' + KKScore.TYPES.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + '</option>'; }).join('');
    $('fType').addEventListener('change', function (e) { S.f.type = e.target.value; if (S.f.type) S.f.sort = 'score'; syncControls(); refresh(); if (S.f.type) loadPois(); if (S.sel) showDetail(S.sel); });
    $('fSort').addEventListener('change', function (e) { S.f.sort = e.target.value; refresh(); });
    $('fView').addEventListener('change', function (e) { S.f.view = e.target.checked; refresh(); });
    $('reset').addEventListener('click', function () { S.f = Object.assign({}, DEF); syncControls(); refresh(); });
    $('active').addEventListener('click', function (e) {
      var b = e.target.closest('[data-x]'); if (!b) return;
      var k = b.dataset.x; S.f[k] = DEF[k]; if (k === 'mk') { S.f.ov = ''; S.f.ay = ''; } if (k === 'ov') S.f.ay = ''; syncControls(); refresh();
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
    $('weightsBody').addEventListener('click', function (e) { if (e.target.id === 'wReset') { var t = curType(); if (t) { store('w-' + t.id, null); S.wv = (S.wv || 0) + 1; openWeights(); refresh(true); if (S.sel) showDetail(S.sel); } } });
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
    $('statusBody').addEventListener('click', function (e) {
      if (e.target.id === 'chkNow') checkNow();
      if (e.target.id === 'forget') { forgetKey(); location.reload(); }
      if (e.target.id === 'keyLink' && CRYPT) personalLink().then(function (u) {
        var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(u) : Promise.reject();
        p.then(function () { toast('Isiklik link on lõikelaual. Ava see teises seadmes või salvesta järjehoidjasse.'); }, function () { window.prompt('Sinu isiklik link (hoia seda nagu parooli):', u); });
      });
    });
    document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { b.closest('dialog').close(); }); });
    document.querySelectorAll('[data-base]').forEach(function (b) { b.addEventListener('click', function () { setBase(b.dataset.base); }); });
    $('tgCad').addEventListener('click', function () {
      S.cadOn = !S.cadOn; this.setAttribute('aria-pressed', String(S.cadOn));
      if (map) { if (S.cadOn) layers.cad.addTo(map); else map.removeLayer(layers.cad); }
      renderLegend();
    });
    $('tgPoi').addEventListener('click', function () {
      S.poiOn = !S.poiOn; this.setAttribute('aria-pressed', String(S.poiOn));
      if (S.poiOn) loadPois().then(function () { if (!S.pois) toast('Tegevuskohtade andmed puuduvad'); renderAtt(); });
      renderLegend(); renderAtt(); schedDraw();
    });
    $('vDetail').addEventListener('click', function (e) {
      var t = e.target;
      var tb = t.closest ? t.closest('button,a') || t : t;
      if (tb.id === 'dBack') { backFromParcel(); return; }
      if (tb.id === 'dClose') { closeDetail(); return; }
      if ((tb.id === 'dPrev' || tb.id === 'dNext') && S.sel) { var ix = S.list.indexOf(S.sel) + (tb.id === 'dNext' ? 1 : -1); if (S.list[ix]) select(S.list[ix], { fly: true, push: false }); return; }
      if (tb.id === 'dCopy') { writeHash(); copy(location.href); return; }
      if (tb.id === 'dCopyT' && S.sel) { copy(S.sel.t); return; }
      if (tb.id === 'aiCopy' && S.aiQ) { copy(S.aiQ); return; }
      if (tb.id === 'pjAdd') { if (!S.pjUrl) { e.preventDefault(); toast('Valmistan andmeid, proovi kohe uuesti'); return; } toWorkspace(S.pjUrl, ''); return; }
      if (tb.id === 'aiGo') { if (!S.aiUrl) { e.preventDefault(); toast('Valmistan andmeid, proovi kohe uuesti'); return; } toWorkspace(S.aiUrl, ' ja alustan analüüsi'); return; }
      if (t.dataset.type) { S.f.type = t.dataset.type; S.f.sort = 'score'; syncControls(); refresh(); loadPois(); showDetail(S.sel); return; }
      if (tb.dataset && tb.dataset.sel != null) { e.preventDefault(); select(S.rows[+tb.dataset.sel], { fly: true }); }
    });
    $('vDetail').addEventListener('input', debounce(function (e) { if (e.target.dataset.c && S.sel) calcRun(S.sel); }, 200));
    $('vRegions').addEventListener('click', function (e) {
      var t = e.target;
      if (t.id === 'rUp') { S.f.mk = ''; S.f.ov = ''; S.f.ay = ''; syncControls(); refresh(); if (map) flyB(EE_VIEW, { padding: [10, 10] }); return; }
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
    q.addEventListener('focus', function () { q._jf = true; q.select(); renderSugg(null, null, 'start'); });
    q.addEventListener('mouseup', function (e) { if (q._jf) { e.preventDefault(); q._jf = false; } });
    q.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== q) { hideSugg(); syncSearchText(); } }, 200); });
    q.addEventListener('keydown', function (e) {
      q._jf = false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveAct(e.key === 'ArrowDown' ? 1 : -1); }
      else if (e.key === 'Enter') { e.preventDefault(); var o = SQ.opts[SQ.act >= 0 ? SQ.act : 0]; if (o) pickSugg(o); else { SQ.enter = true; onSearch(); } }
      else if (e.key === 'Escape') { hideSugg(); q.blur(); }
    });
    $('qClear').addEventListener('click', function () { q.value = ''; q.focus(); renderSugg(null, null, 'start'); });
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
        if (c.id === 'population') { c.data = !!ly.population; c.why = ly.population ? '' : 'rahvastiku andmed puuduvad'; }
      });
      S.rows.forEach(function (p) { S.byT.set(p.t, p); });
      buildPlaces(); fillSelects();
    }, function (e) { S.loadErr = e; }).then(function () {
      $('loading').style.display = 'none';
      syncControls(); refresh(); applyHash('sel', h0);
      if (S.f.type || S.poiOn || S.mode === 'ettevotted') loadPois(); else setTimeout(loadPois, 1200);
      if (S.mode === 'ettevotted' && S.brand) S.poisP.then(fitBrand);
    });
  }
  window.KK = { S: S, select: select, openLive: openLive, pickPlace: pickPlace, placeFor: placeFor, get map() { return map; } };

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
