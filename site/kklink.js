/* Krundikaart → Minu projektid: kinnistu andmed lühikese lingina.
 *
 * claude.ai annab artefaktile edasi ainult kuni 128 märgi pikkuse aadressi lõpu (#nimi, märgid A–Z a–z 0–9 - _ .).
 * Seepärast pakitakse kinnistu avalikud andmed bittideks ja kirjutatakse base64url-tähestikus: numbrid kindla või
 * muutuva bitipikkusega, tekst 6-bitiste märkidena. Kui kõik ei mahu, lühendatakse esmalt vähem olulisi tekste.
 * Sama faili kasutavad Krundikaart (kodeerimine) ja Minu projektid (lugemine), nii et sõnastikud on mõlemal samad.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KKLink = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  var MAX = 124; // nime pikkus pärast #-märki (claude.ai lubab kuni 128, jätame väikese varu)
  var VER = 1;
  var RE = /#(lisa|ai)-K([A-Za-z0-9_-]{20,})/;

  // Tekstimärgid: 0 = välja lõpp, 48 = järgmine täht suur, 49–54 kirjavahemärgid, 55–61 sagedased sõnad, 62 = tekst lühendatud,
  // 63 = järgneb 12-bitine Unicode'i kood (harvad märgid).
  var TXT = '\u0000abcdefghijklmnopqrstuvwxyzõäöüšž 0123456789,-/.';
  var PUN = '()";\'–';
  var TOK = [' küla', ' alevik', ' linnaosa', ' linn', ' tee', ' tn', ' mnt'];
  var SHIFT = 48, CUT = 62, ESC = 63, T0 = 55;

  // Sõnastikud. Uus väärtus, mida siin pole, kirjutatakse tekstina, seega sõnastiku täiendamine ei riku vanu linke.
  var MK = ['Harju maakond', 'Hiiu maakond', 'Ida-Viru maakond', 'Jõgeva maakond', 'Järva maakond', 'Lääne maakond', 'Lääne-Viru maakond',
    'Põlva maakond', 'Pärnu maakond', 'Rapla maakond', 'Saare maakond', 'Tartu maakond', 'Valga maakond', 'Viljandi maakond', 'Võru maakond'];
  var OV = ['Alutaguse vald', 'Anija vald', 'Antsla vald', 'Elva vald', 'Haapsalu linn', 'Haljala vald', 'Harku vald', 'Hiiumaa vald', 'Häädemeeste vald', 'Jõelähtme vald', 'Jõgeva vald', 'Jõhvi vald', 'Järva vald', 'Kadrina vald', 'Kambja vald', 'Kanepi vald', 'Kastre vald', 'Kehtna vald', 'Keila linn', 'Kihnu vald', 'Kiili vald', 'Kohila vald', 'Kohtla-Järve linn', 'Kose vald', 'Kuusalu vald', 'Loksa linn', 'Luunja vald', 'Lääne-Harju vald', 'Lääne-Nigula vald', 'Lääneranna vald', 'Lüganuse vald', 'Maardu linn', 'Muhu vald', 'Mulgi vald', 'Mustvee vald', 'Märjamaa vald', 'Narva linn', 'Narva-Jõesuu linn', 'Nõo vald', 'Otepää vald', 'Paide linn', 'Peipsiääre vald', 'Põhja-Pärnumaa vald', 'Põhja-Sakala vald', 'Põltsamaa vald', 'Põlva vald', 'Pärnu linn', 'Raasiku vald', 'Rae vald', 'Rakvere linn', 'Rakvere vald', 'Rapla vald', 'Ruhnu vald', 'Rõuge vald', 'Räpina vald', 'Saarde vald', 'Saaremaa vald', 'Saku vald', 'Saue vald', 'Setomaa vald', 'Sillamäe linn', 'Tallinn', 'Tapa vald', 'Tartu linn', 'Tartu vald', 'Toila vald', 'Tori vald', 'Tõrva vald', 'Türi vald', 'Valga vald', 'Viimsi vald', 'Viljandi linn', 'Viljandi vald', 'Vinni vald', 'Viru-Nigula vald', 'Vormsi vald', 'Võru linn', 'Võru vald', 'Väike-Maarja vald'];
  var OM = ['Eraomand', 'Munitsipaalomand', 'Riigiomand', 'Avalik-õiguslik omand', 'Segaomand', 'Kinnistamata eraomand'];
  var PURP = ['Elamumaa', 'Maatulundusmaa', 'Transpordimaa', 'Ühiskondlike ehitiste maa', 'Üldkasutatav maa', 'Jäätmehoidla maa', 'Mäetööstusmaa',
    'Mäeeraldise maa', 'Kaitsealune maa', 'Veekogude maa', 'Sotsiaalmaa', 'Riigikaitsemaa', 'Turbatööstusmaa', 'Sihtotstarbeta maa', 'Kaitsehaljastuse maa'];
  // Arendustüübid Krundikaardi hindamismudelist (site/scoring.js) kindlas järjekorras.
  var TYPES = [['toidupood', 'Toidupood'], ['keskus', 'Kaubanduskeskus'], ['kiirtoit', 'Kiirtoidurestoran'], ['tankla', 'Tankla'],
    ['ehitus', 'Ehitusmaterjalide kauplus'], ['rent', 'Tehnika- ja tööriistarent'], ['auto', 'Autoteenindus'], ['tehno', 'Tehnoülevaatuspunkt'],
    ['sport', 'Spordiklubi'], ['stock', 'Stock-office'], ['ladu', 'Lao- ja logistikahoone'], ['tootmine', 'Tootmishoone'],
    ['arihoone', 'Mitme rentnikuga ärihoone']];
  var TOP_REL = 5; // usaldusprotsent saadetakse 5 parima tüübi kohta
  var DAY0 = Date.UTC(2024, 0, 1);

  // ---------------- bitid ----------------
  function Writer() { this.s = ''; this.acc = 0; this.n = 0; }
  Writer.prototype.put = function (v, bits) {
    v = Math.max(0, Math.floor(+v || 0));
    for (var i = bits - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | (Math.floor(v / Math.pow(2, i)) & 1);
      if (++this.n === 6) { this.s += B64[this.acc]; this.acc = 0; this.n = 0; }
    }
  };
  Writer.prototype.bits = function () { return this.s.length * 6 + this.n; };
  Writer.prototype.done = function () { var s = this.s + (this.n ? B64[this.acc << (6 - this.n)] : ''); return s; };
  function Reader(s) { this.s = s; this.i = 0; this.acc = 0; this.n = 0; }
  Reader.prototype.get = function (bits) {
    var v = 0;
    for (var k = 0; k < bits; k++) {
      if (!this.n) {
        if (this.i >= this.s.length) throw new Error('link on poolik');
        this.acc = B64.indexOf(this.s.charAt(this.i++)); this.n = 6;
        if (this.acc < 0) throw new Error('lingis on võõras märk');
      }
      this.n--; v = v * 2 + ((this.acc >> this.n) & 1);
    }
    return v;
  };
  function blen(v) { var n = 0; while (v >= 1) { v = Math.floor(v / 2); n++; } return n; }
  // Muutuva pikkusega mittenegatiivne täisarv: 5 bitti pikkust + väärtus. null → 0 (väärtused salvestatakse +1-ga).
  function putV(w, v) { var n = blen(v); w.put(n, 5); if (n) w.put(v, n); }
  function getV(r) { var n = r.get(5); return n ? r.get(n) : 0; }
  function putO(w, v) { putV(w, v == null || !isFinite(v) || v < 0 ? 0 : Math.min(2147483646, Math.round(v)) + 1); }
  function getO(r) { var v = getV(r); return v ? v - 1 : null; }
  function putP(w, v, bits) { var mx = Math.pow(2, bits) - 1; w.put(v == null || !isFinite(v) ? mx : Math.max(0, Math.min(mx - 1, Math.round(v))), bits); }
  function getP(r, bits) { var v = r.get(bits); return v === Math.pow(2, bits) - 1 ? null : v; }

  // ---------------- tekst ----------------
  function sym(ch) {
    var i = TXT.indexOf(ch);
    if (i > 0) return [i];
    var lo = ch.toLowerCase();
    if (lo !== ch) { i = TXT.indexOf(lo); if (i > 0 && i <= 32) return [SHIFT, i]; }
    i = PUN.indexOf(ch);
    if (i >= 0) return [49 + i];
    var c = ch.charCodeAt(0);
    if (c >= 4096) c = 63; // '?'
    return [ESC, c >> 6, c & 63];
  }
  // Kirjutab teksti kuni max märki; lühendatud teksti lõppu tuleb CUT-märk.
  function putT(w, s, max) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    if (!(max > 0)) { w.put(0, 6); return !!s; }
    var out = [], cut = false, chars = Array.from(s), i = 0;
    while (i < chars.length) {
      var q = null, k, adv = 1;
      for (k = 0; k < TOK.length && !q; k++) if (chars.slice(i, i + TOK[k].length).join('') === TOK[k]) { q = [T0 + k]; adv = TOK[k].length; }
      if (!q) q = sym(chars[i]);
      if (out.length + q.length > max) { cut = true; break; }
      out = out.concat(q); i += adv;
    }
    if (cut) { while (out.length && out[out.length - 1] === 33) out.pop(); out.push(CUT); }
    out.forEach(function (x) { w.put(x, 6); });
    w.put(0, 6);
    return cut;
  }
  function getT(r) {
    var s = '', up = false;
    for (var guard = 0; guard < 400; guard++) {
      var x = r.get(6);
      if (x === 0) return s;
      if (x === SHIFT) { up = true; continue; }
      var ch;
      if (x === ESC) ch = String.fromCharCode((r.get(6) << 6) | r.get(6));
      else if (x === CUT) ch = '…';
      else if (x >= T0) ch = TOK[x - T0];
      else if (x >= 49) ch = PUN.charAt(x - 49);
      else ch = TXT.charAt(x);
      s += up ? ch.toUpperCase() : ch; up = false;
    }
    throw new Error('vigane tekst');
  }
  // Sõnastiku väärtus: bitid indeksile (0 = puudub, viimane = tekst järgneb).
  function putD(w, dict, v, bits, max) {
    v = v == null ? '' : String(v);
    if (!v) { w.put(0, bits); return; }
    var i = dict.indexOf(v);
    if (i >= 0 && i + 1 < Math.pow(2, bits) - 1) { w.put(i + 1, bits); return; }
    w.put(Math.pow(2, bits) - 1, bits); putT(w, v, max);
  }
  function getD(r, dict, bits) { var i = r.get(bits); return !i ? '' : i === Math.pow(2, bits) - 1 ? getT(r) : dict[i - 1] || ''; }

  // Sihtotstarbed „Elamumaa 40%, Transpordimaa 10%“ → [kood, protsent]; tundmatu nimi läheb tekstina.
  function putMu(w, s, max) {
    var all = String(s || '').split(', ').filter(Boolean), items = all.slice(0, 3), cut = all.length > 3;
    w.put(items.length, 2);
    items.forEach(function (x) {
      var m = x.match(/^(.*) (\d{1,3})%$/), name = m ? m[1] : x, pr = m ? +m[2] : null, k = PURP.indexOf(name);
      if (k >= 0) w.put(k + 1, 4); else { w.put(0, 4); if (putT(w, name, max)) cut = true; }
      putP(w, pr, 7);
    });
    return cut;
  }
  function getMu(r) {
    var n = r.get(2), a = [];
    for (var i = 0; i < n; i++) { var k = r.get(4), name = k ? PURP[k - 1] || '' : getT(r), pr = getP(r, 7); a.push(name + (pr != null ? ' ' + pr + '%' : '')); }
    return a.join(', ');
  }

  function topOrder(sc) {
    return TYPES.map(function (t, i) { return [i, sc && sc[t[0]] && sc[t[0]].overall != null ? sc[t[0]].overall : -1]; })
      .filter(function (x) { return x[1] >= 0; }).sort(function (a, b) { return b[1] - a[1] || a[0] - b[0]; }).map(function (x) { return x[0]; });
  }
  function dayOf(s) { var t = s ? Date.parse(String(s).slice(0, 10) + 'T00:00:00Z') : NaN; return isFinite(t) ? Math.max(0, Math.round((t - DAY0) / 864e5)) + 1 : 0; }
  function dayStr(n) { return n ? new Date(DAY0 + (n - 1) * 864e5).toISOString().slice(0, 10) : ''; }

  // ---------------- kodeerimine ----------------
  // Lühendusastmed: rikkalikumast lühemani. Esimene, mis mahub, võetakse.
  var LEVELS = [
    { adr: 60, ay: 40, ov: 30, tn: 30, mu: 30, rel: true, sc: true },
    { adr: 50, ay: 30, ov: 24, tn: 24, mu: 20, rel: false, sc: true },
    { adr: 44, ay: 24, ov: 20, tn: 16, mu: 14, rel: false, sc: true },
    { adr: 40, ay: 20, ov: 18, tn: 0, mu: 10, rel: false, sc: true },
    { adr: 34, ay: 14, ov: 14, tn: 0, mu: 0, rel: false, sc: true },
    { adr: 28, ay: 0, ov: 12, tn: 0, mu: 0, rel: false, sc: true },
    { adr: 24, ay: 0, ov: 0, tn: 0, mu: 0, rel: false, sc: false },
    { adr: 12, ay: 0, ov: 0, tn: 0, mu: 0, rel: false, sc: false }
  ];
  function encodeAt(p, L) {
    var w = new Writer(), cut = {};
    w.put(VER, 3);
    var tm = /^(\d{5}):(\d{3}):(\d{4})$/.exec(p.t || '');
    if (tm) { w.put(1, 1); w.put(+(tm[1] + tm[2] + tm[3]), 40); } else { w.put(0, 1); putT(w, p.t, 30); }
    w.put(dayOf(p.at), 14);
    var ll = p.lat != null && p.lon != null && isFinite(p.lat) && isFinite(p.lon);
    w.put(ll ? 1 : 0, 1);
    if (ll) { w.put(Math.max(0, Math.min(524287, Math.round((p.lat - 57.3) * 1e5))), 19); w.put(Math.max(0, Math.min(1048575, Math.round((p.lon - 21.5) * 1e5))), 20); }
    if (putT(w, p.adr, L.adr)) cut.adr = true;
    if (putT(w, p.ay && p.ay !== p.ov && p.ay !== '-' ? p.ay : '', L.ay)) cut.ay = true;
    putD(w, OV, p.ov, 7, L.ov);
    putD(w, MK, p.mk, 4, 20);
    putO(w, p.ala);
    putP(w, p.ar, 7); putP(w, p.tt, 7);
    if (L.mu) { if (putMu(w, p.muud, L.mu)) cut.mu = true; } else w.put(0, 2);
    if (p.muud && !L.mu) cut.mu = true;
    putD(w, OM, p.om, 3, 40);
    putO(w, p.tax);
    putP(w, p.rect != null ? p.rect * 1000 : null, 10); putO(w, p.short);
    putO(w, p.gN); if (p.gN > 1) putO(w, p.gA);
    putO(w, p.tk);
    if (p.tk != null) { putO(w, p.td); if (putT(w, L.tn ? p.tn : '', L.tn)) cut.tn = true; if (p.tn && !L.tn) cut.tn = true; }
    putO(w, p.bN); putO(w, p.bP); if (p.bN > 0 || p.bP > 0) putO(w, p.bA);
    putO(w, p.pop2 != null ? p.pop2 / 10 : null); putO(w, p.pop5 != null ? p.pop5 / 10 : null); putO(w, p.pop15 != null ? p.pop15 / 10 : null);
    var sc = L.sc && p.scores ? p.scores : null;
    w.put(sc ? 1 : 0, 1);
    if (sc) {
      TYPES.forEach(function (t) { var x = sc[t[0]]; putP(w, x ? x.overall : null, 7); });
      w.put(L.rel ? 1 : 0, 1);
      if (L.rel) topOrder(sc).slice(0, TOP_REL).forEach(function (i) { putP(w, sc[TYPES[i][0]].reliability, 7); });
    } else if (p.scores) cut.sc = true;
    var s = w.done();
    return { s: s + B64[sum(s)], cut: cut };
  }
  function sum(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + B64.indexOf(s.charAt(i))) % 64; return h; }
  function encode(p, mode) {
    var pre = (mode === 'ai' ? 'ai' : 'lisa') + '-K', room = MAX - pre.length, last = null;
    for (var i = 0; i < LEVELS.length; i++) { last = encodeAt(p, LEVELS[i]); if (last.s.length <= room) return { name: pre + last.s, level: i, cut: last.cut }; }
    return { name: pre + last.s, level: LEVELS.length - 1, cut: last.cut, over: true };
  }

  // ---------------- lugemine ----------------
  function decode(s) {
    s = String(s || '');
    if (s.length < 10 || B64.indexOf(s.charAt(s.length - 1)) !== sum(s.slice(0, -1))) throw new Error('link on poolik või vigane');
    var r = new Reader(s.slice(0, -1)), o = { v: 1, fmt: 'K' };
    if (r.get(3) !== VER) throw new Error('lingi versioon on tundmatu');
    if (r.get(1)) { var d = String(r.get(40)); while (d.length < 12) d = '0' + d; o.t = d.slice(0, 5) + ':' + d.slice(5, 8) + ':' + d.slice(8); } else o.t = getT(r);
    o.at = dayStr(r.get(14));
    if (r.get(1)) { o.lat = +(57.3 + r.get(19) / 1e5).toFixed(5); o.lon = +(21.5 + r.get(20) / 1e5).toFixed(5); } else { o.lat = o.lon = null; }
    o.a = getT(r); o.ay = getT(r); o.ov = getD(r, OV, 7); o.mk = getD(r, MK, 4);
    o.m2 = getO(r); o.ar = getP(r, 7) || 0; o.tt = getP(r, 7) || 0; o.mu = getMu(r);
    o.om = getD(r, OM, 3); o.tax = getO(r);
    var re = getP(r, 10); o.rect = re == null ? null : re / 1000; o.short = getO(r);
    o.gN = getO(r); o.gA = o.gN > 1 ? getO(r) : null;
    o.tk = getO(r); o.td = null; o.tn = '';
    if (o.tk != null) { o.td = getO(r); o.tn = getT(r); }
    o.bN = getO(r); o.bP = getO(r); o.bA = o.bN > 0 || o.bP > 0 ? getO(r) : null;
    var p2 = getO(r), p5 = getO(r), p15 = getO(r);
    o.pop = p2 != null || p5 != null || p15 != null ? [p2 == null ? null : p2 * 10, p5 == null ? null : p5 * 10, p15 == null ? null : p15 * 10] : null;
    o.sc = null;
    if (r.get(1)) {
      o.sc = {};
      TYPES.forEach(function (t) { var v = getP(r, 7); if (v != null) o.sc[t[0]] = { overall: v, reliability: null }; });
      if (r.get(1)) topOrder(o.sc).slice(0, TOP_REL).forEach(function (i) { o.sc[TYPES[i][0]].reliability = getP(r, 7); });
    }
    return o;
  }
  // Leiab tekstist (aadressist, kleebitud lingist) lühilingi.
  function find(text) { var m = RE.exec(String(text || '')); return m ? { mode: m[1], tok: m[2] } : null; }

  return { MAX: MAX, RE: RE, TYPES: TYPES, MK: MK, OV: OV, OM: OM, PURP: PURP, encode: encode, decode: decode, find: find, _levels: LEVELS, _at: encodeAt };
});
