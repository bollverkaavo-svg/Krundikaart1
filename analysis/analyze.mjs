// Kogu Eesti parimate kinnistute analüüs lehe andmetest (sama hindamismudel ja ankurrentnike loogika nagu lehel).
// Tulemus krüpteeritakse avaliku võtmega analysis/claude_pub.pem, nii et avalikus logis on ainult šifritekst.
//   node analysis/analyze.mjs <dekrüpteeritud kaust> [--plain]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';

const require = createRequire(import.meta.url);
const K = require('../site/scoring.js');
const dir = process.argv[2], plain = process.argv.includes('--plain');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(dir, 'data', f), 'utf8'));
const d = rd('parcels.json'), P = rd('pois.json');
const meta = fs.existsSync(path.join(dir, 'data', 'meta.json')) ? rd('meta.json') : {};

const c = {}; d.cols.forEach((k, i) => { c[k] = i; });
const L = (a, i) => (a && i != null && a[i] != null ? a[i] : '');
const rows = d.rows.map((r, i) => ({
  i, t: r[c.tunnus], adr: r[c.aadress] || '', ay: L(d.ay, r[c.ay]), ov: L(d.ov, r[c.ov]), mk: L(d.mk, r[c.mk]),
  ar: r[c.ari] || 0, tt: r[c.tootmis] || 0, muud: r[c.muud] || '', ala: r[c.pindala], om: L(d.om, r[c.omvorm]), kin: r[c.registriosa] || '',
  tax: r[c.maksustamishind], lat: r[c.lat], lon: r[c.lon], pp: r[c.kompaktsus], rect: r[c.taituvus], short: r[c.lyhemKylg],
  nb: r[c.naabrid] || [], gA: r[c.grupiPindala], gN: r[c.grupiArv] || 1,
  tk: c.liiklus != null ? r[c.liiklus] : null, td: c.teeKaugus != null ? r[c.teeKaugus] : null,
  tn: c.tee != null && r[c.tee] != null ? (d.tee || [])[r[c.tee]] || '' : '',
  bN: c.hooneid != null ? r[c.hooneid] : null, bA: c.hooneala != null ? r[c.hooneala] : null, bP: c.hooneidOsaliselt != null ? r[c.hooneidOsaliselt] : null,
  pop2: c.elanikud2 != null ? r[c.elanikud2] : null, pop5: c.elanikud5 != null ? r[c.elanikud5] : null, pop15: c.elanikud15 != null ? r[c.elanikud15] : null,
}));

// tegevuskohtade ruudustik (nagu lehel)
const CY = 0.02, CX = 0.04, key = (la, lo) => Math.floor(la / CY) * 10000 + Math.floor(lo / CX);
const grid = new Map();
P.rows.forEach((r) => { const k = key(r[0], r[1]); (grid.get(k) || grid.set(k, []).get(k)).push(r); });
const distM = (a, b, c2, d2) => { const kx = 111320 * Math.cos((a + c2) * Math.PI / 360), dy = (c2 - a) * 111320, dx = (d2 - b) * kx; return Math.sqrt(dx * dx + dy * dy); };
function near(lat, lon, radius, cat) {
  const dLat = radius / 111320, dLon = radius / (111320 * Math.cos(lat * Math.PI / 180)), kx = 111320 * Math.cos(lat * Math.PI / 180), r2 = radius * radius;
  let n = 0;
  for (let y = Math.floor((lat - dLat) / CY); y <= Math.floor((lat + dLat) / CY); y++) {
    for (let x = Math.floor((lon - dLon) / CX); x <= Math.floor((lon + dLon) / CX); x++) {
      const cell = grid.get(y * 10000 + x); if (!cell) continue;
      for (const q of cell) { if (cat != null && q[2] !== cat) continue; const dy = (q[0] - lat) * 111320, dx = (q[1] - lon) * kx; if (dx * dx + dy * dy <= r2) n++; }
    }
  }
  return n;
}
const cache = new Map();
const ctxFor = (p) => ({ near: (la, lo, r, cat) => { const k = p.i + ':' + r + ':' + cat; if (!cache.has(k)) cache.set(k, near(p.lat, p.lon, r, cat)); return cache.get(k); } });
const scoreOf = (p, t) => K.score(p, t, ctxFor(p), t.w);

// ankurrentnikud (sama loogika nagu lehel)
const ANCHOR_TYPE = { 0: 'toidupood', 1: 'ehitus', 2: 'tankla', 3: 'kiirtoit', 4: 'arihoone', 5: 'arihoone', 7: 'arihoone' };
const byBrand = new Map();
P.rows.forEach((r) => { if (r[4] >= 0) (byBrand.get(r[4]) || byBrand.set(r[4], []).get(r[4])).push(r); });
const AN = [];
byBrand.forEach((pts, id) => {
  if (pts.length < 3) return;
  const cats = {}; pts.forEach((r) => { cats[r[2]] = (cats[r[2]] || 0) + 1; });
  const cat = +Object.keys(cats).sort((a, b) => cats[b] - cats[a])[0], type = ANCHOR_TYPE[cat];
  if (!type) return;
  const nn = pts.map((a) => Math.min(...pts.filter((q) => q !== a).map((q) => distM(a[0], a[1], q[0], q[1])))).sort((a, b) => a - b);
  AN.push({ name: P.brands[id], n: pts.length, cat, type, pts, spacing: Math.max(1500, Math.min(30000, nn[nn.length >> 1])) });
});
const TYPES = Object.fromEntries(K.TYPES.map((t) => [t.id, t]));
function anchors(p, max = 5) {
  const fit = {}, act = ctxFor(p).near(p.lat, p.lon, 2000, null), res = [];
  for (const b of AN) {
    let dmin = Infinity; for (const q of b.pts) dmin = Math.min(dmin, distM(p.lat, p.lon, q[0], q[1]));
    const gap = Math.max(0, Math.min(1, (dmin / b.spacing - 0.6) / 1.4)); if (gap <= 0) continue;
    if (!(b.type in fit)) { const s = scoreOf(p, TYPES[b.type]); fit[b.type] = s.overall == null ? null : s.overall / 100; }
    const f = fit[b.type]; if (f == null || f < 0.45) continue;
    let demand = Math.min(1, act / 60);
    if (p.tk != null && /^(tankla|kiirtoit|toidupood)$/.test(b.type)) demand = Math.max(demand, Math.min(1, p.tk / 12000));
    res.push({ brand: b.name, type: TYPES[b.type].name, score: Math.round(100 * f * (0.45 * gap + 0.3 * Math.min(1, Math.log(1 + b.n) / Math.log(81)) + 0.25 * demand)),
      nearestKm: dmin === Infinity ? null : +(dmin / 1000).toFixed(1), spacingKm: +(b.spacing / 1000).toFixed(1), locations: b.n, fit: Math.round(f * 100) });
  }
  return res.sort((a, b) => b.score - a.score).slice(0, max);
}

// iga kinnistu kõik arendustüübid
const evald = [];
for (const p of rows) {
  if (p.lat == null) continue;
  const sc = K.TYPES.map((t) => ({ id: t.id, name: t.name, s: scoreOf(p, t) })).filter((x) => x.s.overall != null).sort((a, b) => b.s.overall - a.s.overall);
  if (!sc.length) continue;
  const best = sc[0];
  evald.push({ p, sc, best, rank: best.s.overall * (0.7 + 0.3 * best.s.reliability / 100) });
}
const vacant = (e) => e.p.bN === 0 && e.p.bP === 0;
const cand = evald.filter((e) => vacant(e) && e.p.tk != null && e.p.ala >= 3000 && e.best.s.reliability >= 55).sort((a, b) => b.rank - a.rank);
const out = (e) => {
  const p = e.p;
  return {
    tunnus: p.t, aadress: p.adr, asula: p.ay, vald: p.ov, maakond: p.mk, pindala: p.ala, ari: p.ar, tootmis: p.tt, muud: p.muud, omand: p.om,
    kinnistu: p.kin, maksustamishind: p.tax, liiklus: p.tk, teeKaugus: p.td, tee: p.tn, hooneid: p.bN, taituvus: p.rect, lyhemKylg: p.short,
    liidetav: p.gN > 1 ? { ala: p.gA, uksusi: p.gN } : null, lat: p.lat, lon: p.lon,
    tegevuskohti1km: ctxFor(p).near(p.lat, p.lon, 1000, null), tegevuskohti2km: ctxFor(p).near(p.lat, p.lon, 2000, null),
    tyybid: e.sc.slice(0, 4).map((x) => ({ tyyp: x.name, hinne: x.s.overall, asukoht: x.s.loc, arendus: x.s.dev, usaldus: x.s.reliability, konkurents: x.s.components.raw.competition })),
    ankurrentnikud: anchors(p),
  };
};
const perType = {};
for (const t of K.TYPES) {
  perType[t.name] = evald.filter((e) => vacant(e) && e.p.tk != null).map((e) => ({ e, s: e.sc.find((x) => x.id === t.id) })).filter((x) => x.s && x.s.s.reliability >= 55)
    .sort((a, b) => b.s.s.overall - a.s.s.overall).slice(0, 3).map((x) => ({ tunnus: x.e.p.t, aadress: x.e.p.adr, vald: x.e.p.ov, pindala: x.e.p.ala, liiklus: x.e.p.tk, hinne: x.s.s.overall, usaldus: x.s.s.reliability }));
}
// teine vaade: tugevad kandidaadid liiklusmahu järgi (mudeli hinded on tipus lähedased, seega eristab põhinäitaja)
const strong = evald.filter((e) => vacant(e) && e.p.tk != null && e.p.ala >= 5000 && e.best.s.reliability >= 55 && e.best.s.overall >= 90).sort((a, b) => b.p.tk - a.p.tk);
const brief = (e) => ({ tunnus: e.p.t, aadress: e.p.adr, asula: e.p.ay, vald: e.p.ov, pindala: e.p.ala, ari: e.p.ar, tootmis: e.p.tt, liiklus: e.p.tk, teeKaugus: e.p.td, tee: e.p.tn,
  liidetav: e.p.gN > 1 ? { ala: e.p.gA, uksusi: e.p.gN } : null, maksustamishind: e.p.tax, tyyp: e.best.name, hinne: e.best.s.overall, usaldus: e.best.s.reliability,
  tyybid: e.sc.slice(0, 6).map((x) => [x.name, x.s.overall, x.s.components.raw.competition]) });
// ümbrus: tegevuskohad 2 km raadiuses kategooriate kaupa koos lähimate nimedega
function surround(p) {
  const kx = 111320 * Math.cos(p.lat * Math.PI / 180), all = [];
  for (let y = Math.floor((p.lat - 0.02) / CY); y <= Math.floor((p.lat + 0.02) / CY); y++)
    for (let x = Math.floor((p.lon - 0.04) / CX); x <= Math.floor((p.lon + 0.04) / CX); x++)
      for (const q of grid.get(y * 10000 + x) || []) { const dm = Math.hypot((q[0] - p.lat) * 111320, (q[1] - p.lon) * kx); if (dm <= 2000) all.push([dm, q]); }
  all.sort((a, b) => a[0] - b[0]);
  return P.cats.map((name, ci) => { const xs = all.filter((a) => a[1][2] === ci);
    return { kategooria: name, kokku: xs.length, lahimad: xs.slice(0, 8).map(([dm, q]) => [q[3], q[5], Math.round(dm)]) }; }).filter((x) => x.kokku);
}
// väiksemad asulad: suurlinnad (Tallinn koos lähivööndiga, Tartu, Pärnu, Narva) välja
const BIG = [[59.4370, 24.7536, 25000], [58.3780, 26.7290, 12000], [58.3859, 24.4971, 8000], [59.3772, 28.1903, 6000]];
const outsideBig = (p) => BIG.every(([la, lo, r]) => distM(p.lat, p.lon, la, lo) > r);
const COMM = new Set(['toidupood', 'keskus', 'kiirtoit', 'tankla', 'ehitus', 'arihoone']);
const IND = new Set(['ladu', 'tootmine']);
function brandsNear(p, km) { // ketid, mille lähim kauplus on km raadiuses
  const res = [];
  byBrand.forEach((pts, id) => { if (pts.length < 3) return; let dm = Infinity; for (const q of pts) dm = Math.min(dm, distM(p.lat, p.lon, q[0], q[1]));
    if (dm <= km * 1000) res.push([P.brands[id], +(dm / 1000).toFixed(1)]); });
  return res.sort((a, b) => a[1] - b[1]);
}
const small = [];
for (const e of evald) {
  const p = e.p;
  if (!vacant(e) || p.tk == null || p.ala < 3000 || (p.ar || 0) < 50 || !outsideBig(p)) continue;
  const cb = e.sc.find((x) => COMM.has(x.id) && x.s.reliability >= 55);
  if (!cb || cb.s.overall < 75) continue;
  const an = anchors(p, 6), d2 = ctxFor(p).near(p.lat, p.lon, 2000, null);
  const comp = 0.40 * cb.s.overall / 100 + 0.25 * ((an[0] && an[0].score) || 0) / 100 + 0.20 * Math.min(1, d2 / 120) + 0.15 * Math.min(1, p.tk / 12000);
  small.push({ e, p, cb, an, d2, comp });
}
const byTown = new Map();
for (const x of small) { const k = (x.p.ay || '') + '|' + x.p.ov; const t = byTown.get(k); if (!t) byTown.set(k, { best: x, n: 1 }); else { t.n++; if (x.comp > t.best.comp) t.best = x; } }
const towns = [...byTown.values()].sort((a, b) => b.best.comp - a.best.comp);
const townOut = (t, i) => { const x = t.best, p = x.p; return {
  asula: p.ay, vald: p.ov, maakond: p.mk, kandidaate: t.n, koond: +x.comp.toFixed(3), tunnus: p.t, aadress: p.adr, pindala: p.ala, ari: p.ar, tootmis: p.tt, omand: p.om,
  liiklus: p.tk, tee: p.tn, teeKaugus: p.td, tegevuskohti1km: ctxFor(p).near(p.lat, p.lon, 1000, null), tegevuskohti2km: x.d2, lat: p.lat, lon: p.lon,
  liidetav: p.gN > 1 ? { ala: p.gA, uksusi: p.gN } : null, parimKaubandus: [x.cb.name, x.cb.s.overall, x.cb.s.reliability, x.cb.s.components.raw.competition],
  tyybid: x.e.sc.slice(0, 6).map((y) => [y.name, y.s.overall, y.s.components.raw.competition]),
  ankurrentnikud: x.an.map((a) => [a.brand, a.type, a.score, a.nearestKm]),
  ...(i < 20 ? { ketidKuni5km: brandsNear(p, 5), tegevuskohad: surround(p) } : {}) }; };
const ind = evald.filter((e) => vacant(e) && e.p.tk != null && e.p.ala >= 10000 && outsideBig(e.p) && IND.has(e.best.id) && e.best.s.reliability >= 55)
  .sort((a, b) => b.best.s.overall - a.best.s.overall || b.p.tk - a.p.tk).slice(0, 15).map(brief);
const focus = [...new Map([...cand.slice(0, 12), ...strong.slice(0, 15)].map((e) => [e.p.t, e])).values()];
const result = {
  koostatud: new Date().toISOString(), andmestik: meta.generated || null, kinnistuid: rows.length, hindamisega: evald.length,
  hooneta: rows.filter((p) => p.bN === 0 && p.bP === 0).length, liiklusega: rows.filter((p) => p.tk != null).length, kandidaate: cand.length,
  parimad: cand.slice(0, 30).map(out), tyypideKaupa: perType,
  tugevaimadLiikluseJargi: strong.slice(0, 40).map(brief),
  vaiksemadAsulad: { kandidaate: small.length, asulaid: towns.length, parimad: towns.slice(0, 40).map(townOut) }, vaiksemadToostus: ind, umbrus: Object.fromEntries(focus.map((e) => [e.p.t, { aadress: e.p.adr, ankurrentnikud: anchors(e.p, 8), ...{ tegevuskohad: surround(e.p) } }])),
};
// --pois: tegevuskohtade hetkeseis Minu projektid lehele (avalikud andmed: OpenStreetMap, Overture Maps, kettide kodulehed)
const r5 = (v) => Math.round(v * 1e5) / 1e5;
// --linkstats: lühilingi kodeerimiseks vajalikud sõnastikud ja pikkuste jaotus (ainult koondandmed)
function linkStats() {
  const q = (a, f) => { const v = a.map(f).sort((x, y) => x - y); const at = (k) => v[Math.min(v.length - 1, Math.floor(k * v.length))]; return { p50: at(0.5), p90: at(0.9), p99: at(0.99), max: v[v.length - 1] }; };
  const chars = {}; const addC = (s) => { for (const ch of String(s || '')) if (!/[a-z0-9 õäöüšž,./-]/.test(ch.toLowerCase())) chars[ch] = (chars[ch] || 0) + 1; };
  rows.forEach((p) => { addC(p.adr); addC(p.ay); addC(p.tn); addC(p.muud); });
  const mu = {}; rows.forEach((p) => String(p.muud || '').split(', ').filter(Boolean).forEach((x) => { const k = x.replace(/ \d+%$/, ''); mu[k] = (mu[k] || 0) + 1; }));
  const cnt = (f) => { const m = {}; rows.forEach((p) => { const k = f(p); m[k] = (m[k] || 0) + 1; }); return m; };
  return { n: rows.length, tunnusMuu: rows.filter((p) => !/^\d{5}:\d{3}:\d{4}$/.test(p.t)).map((p) => p.t).slice(0, 20),
    tunnusMuuN: rows.filter((p) => !/^\d{5}:\d{3}:\d{4}$/.test(p.t)).length,
    mk: d.mk, ov: d.ov, om: d.om, omN: cnt((p) => p.om), ayN: (d.ay || []).length, tee: (d.tee || []).length,
    adr: q(rows, (p) => (p.adr || '').length), ay: q(rows, (p) => (p.ay || '').length), tn: q(rows, (p) => (p.tn || '').length), muud: q(rows, (p) => (p.muud || '').length),
    caps: q(rows, (p) => ((p.adr || '') + (p.ay || '')).replace(/[^A-ZÕÄÖÜŠŽ]/g, '').length),
    chars, muudNimed: mu, ala: q(rows, (p) => p.ala || 0), tax: q(rows, (p) => p.tax || 0), tk: q(rows.filter((p) => p.tk != null), (p) => p.tk),
    lat: [Math.min(...rows.map((p) => p.lat).filter((x) => x != null)), Math.max(...rows.map((p) => p.lat).filter((x) => x != null))],
    lon: [Math.min(...rows.map((p) => p.lon).filter((x) => x != null)), Math.max(...rows.map((p) => p.lon).filter((x) => x != null))],
    bN: q(rows.filter((p) => p.bN != null), (p) => p.bN), bP: q(rows.filter((p) => p.bP != null), (p) => p.bP), gN: q(rows, (p) => p.gN || 1),
    adrSample: rows.filter((_, i) => i % 5000 === 0).map((p) => [p.adr, p.ay, p.ov, p.mk, p.tn, p.muud]) };
}
// --linkcheck: kodeerib iga kinnistu lühilingiks ja kontrollib, et lugemine annab samad andmed (ainult koondtulemus).
function linkCheck() {
  const KL = require('../site/kklink.js');
  const lv = {}, len = [], bad = {}, ex = [];
  const sc = Object.fromEntries(KL.TYPES.map((t, i) => [t[0], { overall: (i * 7) % 101, reliability: 60 + i }]));
  const P = (r, k) => (c[k] != null ? r[c[k]] : null);
  d.rows.forEach((r, i) => {
    const p = { ...rows[i], pop2: P(r, 'elanikud2'), pop5: P(r, 'elanikud5'), pop15: P(r, 'elanikud15'), at: '2026-12-22', scores: sc };
    for (const mode of ['ai', 'lisa']) {
      const e = KL.encode(p, mode);
      lv[mode + e.level] = (lv[mode + e.level] || 0) + 1; len.push(e.name.length);
      if (e.name.length > KL.MAX || !/^[A-Za-z0-9_-]+$/.test(e.name)) bad.tooLong = (bad.tooLong || 0) + 1;
      let o;
      try { o = KL.decode(KL.find('#' + e.name).tok); } catch (err) { bad.decode = (bad.decode || 0) + 1; continue; }
      const chk = (k, ok) => { if (!ok) { bad[k] = (bad[k] || 0) + 1; if (ex.length < 12) ex.push([k, mode, e.level]); } };
      const nz = (v) => (v == null || v === '' ? null : v);
      chk('t', o.t === p.t); chk('ov', o.ov === (p.ov || '')); chk('mk', o.mk === (p.mk || ''));
      if (!e.cut.adr) chk('adr', o.a === String(p.adr || '').replace(/\s+/g, ' ').trim());
      if (!e.cut.ay) chk('ay', o.ay === (p.ay && p.ay !== p.ov && p.ay !== '-' ? String(p.ay).replace(/\s+/g, ' ').trim() : ''));
      if (!e.cut.mu) chk('mu', o.mu === (p.muud || ''));
      if (!e.cut.tn && p.tk != null) chk('tn', o.tn === String(p.tn || '').replace(/\s+/g, ' ').trim());
      chk('m2', o.m2 === (p.ala == null ? null : Math.round(p.ala)));
      chk('ar', o.ar === (p.ar || 0)); chk('tt', o.tt === (p.tt || 0)); chk('om', o.om === (p.om || ''));
      chk('tax', o.tax === (p.tax == null ? null : Math.round(p.tax)));
      chk('ll', p.lat == null ? o.lat == null : Math.abs(o.lat - p.lat) < 1.1e-5 && Math.abs(o.lon - p.lon) < 1.1e-5);
      chk('rect', p.rect == null ? o.rect == null : Math.abs(o.rect - p.rect) <= 0.0006);
      chk('short', o.short === (p.short == null ? null : Math.round(p.short)));
      chk('gN', o.gN === nz(p.gN)); if (p.gN > 1) chk('gA', o.gA === (p.gA == null ? null : Math.round(p.gA)));
      chk('tk', o.tk === nz(p.tk)); if (p.tk != null) chk('td', o.td === (p.td == null ? null : Math.round(p.td)));
      chk('bN', o.bN === nz(p.bN)); chk('bP', o.bP === nz(p.bP));
      chk('pop', p.pop2 == null ? o.pop == null || o.pop[0] == null : o.pop && o.pop[0] === p.pop2 && o.pop[1] === p.pop5 && o.pop[2] === p.pop15);
      if (e.level < 6) chk('sc', o.sc && KL.TYPES.every((t) => o.sc[t[0]] && o.sc[t[0]].overall === sc[t[0]].overall));
    }
  });
  len.sort((a, b) => a - b);
  return { n: rows.length, levels: lv, len: { p50: len[len.length >> 1], p90: len[Math.floor(len.length * 0.9)], max: len[len.length - 1] }, bad, ex, MAX: KL.MAX };
}
// --area=<nimi>: ühe omavalitsuse või asula (nime algus) põhjalik vaade: kinnistud, ketid, puuduvad ketid, liiklus, elanikud
function areaView(name) {
  const lc = name.toLowerCase(), inA = (p) => String(p.ov || '').toLowerCase().startsWith(lc) || String(p.ay || '').toLowerCase().startsWith(lc);
  const A = rows.filter(inA), E = evald.filter((e) => inA(e.p));
  const town = A.filter((p) => String(p.ay || '').toLowerCase().startsWith(lc) && p.lat != null);
  const med = (a) => { const v = a.slice().sort((x, y) => x - y); return v[v.length >> 1]; };
  const base = town.length ? town : A.filter((p) => p.lat != null);
  const cLat = med(base.map((p) => p.lat)), cLon = med(base.map((p) => p.lon));
  let cp = null, cd = Infinity; for (const p of rows) { if (p.lat == null || p.pop2 == null) continue; const dd = distM(cLat, cLon, p.lat, p.lon); if (dd < cd) { cd = dd; cp = p; } }
  const brands = [];
  byBrand.forEach((pts, id) => {
    let dm = Infinity, n3 = 0, n10 = 0; for (const q of pts) { const dd = distM(cLat, cLon, q[0], q[1]); if (dd < dm) dm = dd; if (dd <= 3000) n3++; if (dd <= 10000) n10++; }
    const cats = {}; pts.forEach((r) => { cats[r[2]] = (cats[r[2]] || 0) + 1; });
    const cat = +Object.keys(cats).sort((a, b) => cats[b] - cats[a])[0], an = AN.find((x) => x.name === P.brands[id]);
    brands.push({ nimi: P.brands[id], kategooria: P.cats[cat], eestis: pts.length, lahimKm: +(dm / 1000).toFixed(1), kuni3km: n3, kuni10km: n10, vaheKm: an ? +(an.spacing / 1000).toFixed(1) : null });
  });
  const cats2 = P.cats.map((nm, ci) => ({ kategooria: nm, kuni2km: near(cLat, cLon, 2000, ci), kuni5km: near(cLat, cLon, 5000, ci) }));
  const roads = new Map(); A.forEach((p) => { if (p.tk == null) return; const k = p.tn || '(nimeta tee)'; const r = roads.get(k); if (!r || p.tk > r) roads.set(k, p.tk); });
  const vac = E.filter(vacant), useful = vac.filter((e) => (e.p.ar || 0) + (e.p.tt || 0) >= 50);
  const full = (e) => ({ ...out(e), tyybid: e.sc.slice(0, 6).map((x) => ({ tyyp: x.name, hinne: x.s.overall, asukoht: x.s.loc, arendus: x.s.dev, usaldus: x.s.reliability, konkurents: x.s.components.raw.competition })),
    elanikud: [e.p.pop2, e.p.pop5, e.p.pop15], kaugusKeskusestM: Math.round(distM(cLat, cLon, e.p.lat, e.p.lon)), ankurrentnikud: anchors(e.p, 6), umbrus: surround(e.p) });
  const top = useful.filter((e) => e.p.ala >= 1500).sort((a, b) => b.rank - a.rank).slice(0, 18).map(full);
  const perT = {};
  for (const t of K.TYPES) perT[t.name] = useful.map((e) => ({ e, s: e.sc.find((x) => x.id === t.id) })).filter((x) => x.s && x.s.s.reliability >= 50)
    .sort((a, b) => b.s.s.overall - a.s.s.overall || (b.e.p.tk || 0) - (a.e.p.tk || 0)).slice(0, 4)
    .map((x) => ({ tunnus: x.e.p.t, aadress: x.e.p.adr, asula: x.e.p.ay, pindala: x.e.p.ala, ari: x.e.p.ar, tootmis: x.e.p.tt, liiklus: x.e.p.tk, tee: x.e.p.tn, hinne: x.s.s.overall, usaldus: x.s.s.reliability, omand: x.e.p.om }));
  const big = useful.filter((e) => e.p.ala >= 10000).sort((a, b) => b.p.ala - a.p.ala).slice(0, 12).map((e) => ({ tunnus: e.p.t, aadress: e.p.adr, asula: e.p.ay, pindala: e.p.ala, ari: e.p.ar, tootmis: e.p.tt, liiklus: e.p.tk, tee: e.p.tn, omand: e.p.om, liidetav: e.p.gN > 1 ? { ala: e.p.gA, uksusi: e.p.gN } : null, parim: [e.best.name, e.best.s.overall, e.best.s.reliability] }));
  const bySet = {}; A.forEach((p) => { const k = p.ay || '—'; const o = bySet[k] || (bySet[k] = { kinnistuid: 0, hooneta: 0, ariM2: 0, tootmisM2: 0 }); o.kinnistuid++; if (p.bN === 0 && p.bP === 0) o.hooneta++; o.ariM2 += Math.round((p.ala || 0) * (p.ar || 0) / 100); o.tootmisM2 += Math.round((p.ala || 0) * (p.tt || 0) / 100); });
  const om = {}; vac.forEach((e) => { om[e.p.om || '—'] = (om[e.p.om || '—'] || 0) + 1; });
  return { ala: name, andmestik: meta.generated || null, keskus: [cLat, cLon], keskuseElanikud: cp ? [cp.pop2, cp.pop5, cp.pop15] : null,
    kinnistuid: A.length, hooneta: vac.length, hooneta5050: useful.length, asulad: bySet, omandHooneta: om,
    teed: [...roads.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15), kategooriad: cats2,
    ketidLahedal: brands.filter((b) => b.lahimKm <= 3).sort((a, b) => a.lahimKm - b.lahimKm),
    ketidPuuduvad: brands.filter((b) => b.eestis >= 5 && b.lahimKm > 3).sort((a, b) => b.eestis - a.eestis).slice(0, 60),
    parimad: top, tyypideKaupa: perT, suuredAlad: big };
}
// --grocery=min-max: krundid toidupoele ja lisakasutusele (vaikimisi 5000–20000 m²): toidupoe sobivus, varustatus (elanikke poe kohta),
// puuduvad toidukaubandusketid, liiklus ja mis mahub toidupoe kõrvale.
// --outside=tallinn:20,tartu:12,parnu:10 jätab välja linnad koos lähivööndiga (raadius km linna keskusest)
const CITY = { tallinn: [59.4370, 24.7536], tartu: [58.3780, 26.7290], parnu: [58.3859, 24.4971], narva: [59.3772, 28.1903] };
const outArg = process.argv.find((a) => a.startsWith('--outside='));
const OUTSIDE = outArg ? outArg.slice(10).split(',').map((x) => { const [k, r] = x.split(':'); return [CITY[k][0], CITY[k][1], (+r || 15) * 1000, k]; }) : [];
const keepOut = (p) => OUTSIDE.every(([la, lo, r]) => distM(p.lat, p.lon, la, lo) > r);
function groceryView(minA, maxA) {
  const SECOND = ['kiirtoit', 'tankla', 'arihoone', 'sport', 'auto', 'rent', 'tehno'];
  const groBrands = [];
  byBrand.forEach((pts, id) => {
    const cats = {}; pts.forEach((r) => { cats[r[2]] = (cats[r[2]] || 0) + 1; });
    const cat = +Object.keys(cats).sort((a, b) => cats[b] - cats[a])[0];
    if (cat !== 0 || pts.length < 5) return;
    const an = AN.find((x) => x.name === P.brands[id]);
    groBrands.push({ name: P.brands[id], pts, n: pts.length, spacing: an ? an.spacing : null });
  });
  const res = [];
  for (const e of evald) {
    const p = e.p;
    if (!vacant(e) || !(p.ala >= minA && p.ala <= maxA) || (p.ar || 0) < 50 || p.lat == null || !keepOut(p)) continue;
    const g = e.sc.find((x) => x.id === 'toidupood'); if (!g || g.s.overall == null) continue;
    if (!((p.pop5 || 0) >= 6000 || (p.tk || 0) >= 8000)) continue; // liiga väike teeninduspiirkond
    const room = p.ala - 4500; // toidupood: hoone u 1 500–2 000 m² + parkla ≈ 4 500 m² krundist
    const sec = e.sc.filter((x) => SECOND.includes(x.id) && x.s.reliability >= 50 && TYPES[x.id].area[0] <= Math.max(room, 0)).sort((a, b) => b.s.overall - a.s.overall);
    const chains = groBrands.map((b) => { let d = Infinity; for (const q of b.pts) { const x = distM(p.lat, p.lon, q[0], q[1]); if (x < d) d = x; }
      return { name: b.name, n: b.n, d, sp: b.spacing, gap: b.spacing ? Math.max(0, Math.min(1, (d / b.spacing - 0.6) / 1.4)) : (d >= 5000 ? 1 : 0) }; });
    const strength = (c) => Math.min(1, Math.log(1 + c.n) / Math.log(81));
    const missing = chains.filter((c) => c.gap > 0 && c.n >= 10).sort((a, b) => b.gap * strength(b) - a.gap * strength(a));
    const g1 = near(p.lat, p.lon, 1500, 0), g2 = near(p.lat, p.lon, 2000, 0), g3 = near(p.lat, p.lon, 3000, 0);
    const perStore = (p.pop2 || 0) / (g2 + 1), under = Math.min(1, perStore / 3000);
    const gapS = missing.length ? missing[0].gap * strength(missing[0]) : 0;
    const secS = sec.length ? sec[0].s.overall / 100 : 0;
    const road = p.tk == null ? 0 : Math.min(1, p.tk / 10000) * Math.max(0, 1 - (p.td || 0) / 750);
    const comp = 0.35 * (g.s.overall / 100) * (0.7 + 0.3 * g.s.reliability / 100) + 0.25 * under + 0.15 * gapS + 0.15 * road + 0.10 * secS;
    res.push({ e, p, g, sec, chains, missing, g1, g2, g3, perStore, comp });
  }
  res.sort((a, b) => b.comp - a.comp);
  const one = (x, deep) => { const p = x.p, c = x.g.s.components; return {
    tunnus: p.t, aadress: p.adr, asula: p.ay, vald: p.ov, maakond: p.mk, pindala: p.ala, ari: p.ar, tootmis: p.tt, muud: p.muud, omand: p.om,
    maksustamishind: p.tax, liiklus: p.tk, tee: p.tn, teeKaugus: p.td, taituvus: p.rect, lyhemKylg: p.short, liidetav: p.gN > 1 ? { ala: p.gA, uksusi: p.gN } : null,
    lat: p.lat, lon: p.lon, elanikud: [p.pop2, p.pop5, p.pop15], koond: +x.comp.toFixed(3),
    toidupood: { hinne: x.g.s.overall, usaldus: x.g.s.reliability, asukoht: x.g.s.loc, arendus: x.g.s.dev,
      osad: Object.fromEntries(['size', 'shape', 'traffic', 'access', 'population', 'competition', 'activity'].map((k) => [k, c[k] == null ? null : +c[k].toFixed(2)])) },
    toidupoode: { m1500: x.g1, km2: x.g2, km3: x.g3, elanikkePoeKohta2km: Math.round(x.perStore) },
    lisakasutus: x.sec.slice(0, 4).map((y) => [y.name, y.s.overall, y.s.reliability]),
    ketidLahedal: x.chains.filter((c) => c.d <= 3000).sort((a, b) => a.d - b.d).map((c) => [c.name, +(c.d / 1000).toFixed(1)]),
    puuduvadKetid: x.missing.slice(0, 6).map((c) => [c.name, +(c.d / 1000).toFixed(1), c.sp ? +(c.sp / 1000).toFixed(1) : null, c.n]),
    ...(deep ? { ankurrentnikud: anchors(p, 6), umbrus: surround(p) } : {}) }; };
  const byMk = {}; res.forEach((x) => { const k = x.p.mk || '—'; (byMk[k] = byMk[k] || []).length < 3 && byMk[k].push(x); });
  // linnad, kust mõni suur kett puudub (lähim üle 8 km): parim krunt asula kohta, järjestus elanike ja puuduvate kettide järgi
  const MAJOR = { Lidl: 1, Rimi: 0.9, Selver: 0.9, Maxima: 0.8, Grossi: 0.6 };
  const gapRows = res.map((x) => { const miss = x.chains.filter((c) => MAJOR[c.name] && c.d > 8000);
    const w = miss.reduce((a, c) => a + MAJOR[c.name], 0); const pop5 = x.p.pop5 || 0;
    return { x, miss, w, g: w * Math.min(1, pop5 / 15000) * (x.g.s.overall / 100) * (0.6 + 0.4 * Math.min(1, ((x.p.tk || 0) / 8000))) }; })
    .filter((r) => r.w > 0 && (r.x.p.pop5 || 0) >= 5000).sort((a, b) => b.g - a.g);
  const seenTown = new Set(), gapTowns = [];
  for (const r of gapRows) { const k = (r.x.p.ov || '') + '|' + (r.x.p.ay || ''); if (seenTown.has(k)) continue; seenTown.add(k); gapTowns.push(r); if (gapTowns.length >= 15) break; }
  return { vahemik: [minA, maxA], valjas: OUTSIDE.map((x) => x[3] + ' ' + x[2] / 1000 + ' km'), kandidaate: res.length,
    ketiAugud: gapTowns.map((r) => ({ ...one(r.x, true), puudu8km: r.miss.map((c) => [c.name, +(c.d / 1000).toFixed(1)]), auguSkoor: +r.g.toFixed(3) })), parimad: res.slice(0, 30).map((x, i) => one(x, i < 12)),
    maakonniti: Object.fromEntries(Object.entries(byMk).map(([k, xs]) => [k, xs.map((x) => one(x, false))])) };
}
// --small: arendusvõimalused väiksemates kohtades: kus elanikke või liiklust on, aga lähim toidukett, tankla või kiirtoidukett on kaugel
function smallView() {
  const nameOf = (q) => String(q[3] || '');
  const brandOf = (q) => (q[4] >= 0 ? P.brands[q[4]] : '');
  const GRO = new Set(['Coop', 'Selver', 'Rimi', 'Maxima', 'Lidl', 'Grossi', 'Meie toidukaubad', 'A1000 Market', 'Aldar Market', 'Prisma']);
  const FUELRE = /tankla|neste|olerex|alexela|circle k|jetoil|terminal|hepa|krooning|premium 7|kütus|eesti energia|gasup|elenger/i;
  const FF = new Set(['Hesburger', "McDonald's", 'KFC', 'Burger King', 'Pizzakiosk', 'Peetri Pizza']);
  const groChain = P.rows.filter((q) => q[2] === 0 && GRO.has(brandOf(q)));
  const fuel = P.rows.filter((q) => q[2] === 2 && (FUELRE.test(nameOf(q)) || FUELRE.test(brandOf(q))));
  const ffc = P.rows.filter((q) => FF.has(brandOf(q)));
  const nearest = (arr, p) => { let d = Infinity, best = null; for (const q of arr) { const x = distM(p.lat, p.lon, q[0], q[1]); if (x < d) { d = x; best = q; } } return [d, best]; };
  const label = (p) => (p.ay && p.ay !== '-' ? p.ay + ', ' : '') + (p.ov || '');
  const base = (p) => ({ tunnus: p.t, aadress: p.adr, koht: label(p), maakond: p.mk, pindala: p.ala, ari: p.ar, tootmis: p.tt, omand: p.om,
    liiklus: p.tk, tee: p.tn, teeKaugus: p.td, elanikud: [p.pop2, p.pop5, p.pop15], lat: p.lat, lon: p.lon, taituvus: p.rect, lyhemKylg: p.short,
    liidetav: p.gN > 1 ? { ala: p.gA, uksusi: p.gN } : null });
  // mastide, alajaamade jms rajatiste krundid on hooneregistri järgi „hooneta“, aga tegelikult hõivatud
  const INFRA = /mast|alajaam|puurkaev|puhasti|pumbajaam|silo|katlamaja|tugijaam|veehaare|reservuaar/i;
  const cand = evald.filter((e) => vacant(e) && e.p.lat != null && keepOut(e.p) && !INFRA.test(String(e.p.adr || '')));
  const gro = [], fu = [], ff = [], coopOnly = [];
  const MAJ = new Set(['Selver', 'Rimi', 'Maxima', 'Grossi', 'Lidl', 'Prisma']);
  const majRows = P.rows.filter((q) => q[2] === 0 && MAJ.has(brandOf(q)));
  const coopRows = P.rows.filter((q) => brandOf(q) === 'Coop');
  for (const e of cand) {
    const p = e.p, tk = p.tk || 0;
    if ((p.ar || 0) >= 50 && p.ala >= 2500 && p.ala <= 20000 && (p.pop5 || 0) >= 2500) {
      // väikelinn, kus 5 km sees pole ühtegi suurt ketti peale Coopi
      const majNear = majRows.filter((q) => Math.abs(q[0] - p.lat) < 0.05 && distM(p.lat, p.lon, q[0], q[1]) <= 5000);
      if (!majNear.length) {
        const [dm, qm] = nearest(majRows, p), [dc, qc] = nearest(coopRows, p);
        const g2 = near(p.lat, p.lon, 2000, 0), ts = e.sc.find((x) => x.id === 'toidupood');
        const sc = 0.45 * Math.min(1, p.pop5 / 8000) + 0.25 * Math.min(1, tk / 6000) + 0.15 / (1 + g2 / 3) + 0.15 * ((ts && ts.s.overall) || 0) / 100;
        coopOnly.push({ sc, e, extra: { lahimSuurKett: [qm ? nameOf(qm) : '', +(dm / 1000).toFixed(1)], lahimCoop: [qc ? nameOf(qc) : '', +(dc / 1000).toFixed(1)], toidupoode2km: g2, hinne: ts ? [ts.s.overall, ts.s.reliability] : null } });
      }
    }
    if ((p.ar || 0) >= 50 && p.ala >= 2500 && p.ala <= 20000 && (p.pop2 || 0) >= 800) {
      const [d, q] = nearest(groChain, p);
      if (d >= 3000) {
        const g2 = near(p.lat, p.lon, 2000, 0), ts = e.sc.find((x) => x.id === 'toidupood');
        const sc = 0.45 * Math.min(1, p.pop2 / 4000) + 0.25 * Math.min(1, (d - 3000) / 7000) + 0.15 / (1 + g2 / 2) + 0.15 * Math.min(1, tk / 5000);
        gro.push({ sc, e, extra: { lahimToidukett: [q ? nameOf(q) : '', +(d / 1000).toFixed(1)], toidupoode2km: g2, hinne: ts ? [ts.s.overall, ts.s.reliability] : null } });
      }
    }
    if (tk >= 3000 && (p.td || 0) <= 100 && p.ala >= 2000 && (p.ar || 0) + (p.tt || 0) >= 50) {
      const [d, q] = nearest(fuel, p);
      if (d >= 8000) {
        const ts = e.sc.find((x) => x.id === 'tankla');
        const sc = 0.5 * Math.min(1, tk / 10000) + 0.35 * Math.min(1, (d - 8000) / 17000) + 0.15 * Math.min(1, (p.pop5 || 0) / 5000);
        fu.push({ sc, e, extra: { lahimTankla: [q ? nameOf(q) : '', +(d / 1000).toFixed(1)], hinne: ts ? [ts.s.overall, ts.s.reliability] : null } });
      }
    }
    if (tk >= 5000 && (p.td || 0) <= 150 && p.ala >= 1500 && (p.ar || 0) >= 50) {
      const [d, q] = nearest(ffc, p);
      if (d >= 12000) {
        const ts = e.sc.find((x) => x.id === 'kiirtoit');
        const sc = 0.5 * Math.min(1, tk / 12000) + 0.3 * Math.min(1, (d - 12000) / 30000) + 0.2 * Math.min(1, (p.pop5 || 0) / 8000);
        ff.push({ sc, e, extra: { lahimKiirtoit: [q ? nameOf(q) : '', +(d / 1000).toFixed(1)], hinne: ts ? [ts.s.overall, ts.s.reliability] : null } });
      }
    }
  }
  const top = (arr, n, key) => { const seen = new Set(), out = []; arr.sort((a, b) => b.sc - a.sc);
    for (const x of arr) { const k = key(x.e.p); if (seen.has(k)) continue; seen.add(k); out.push({ ...base(x.e.p), ...x.extra, skoor: +x.sc.toFixed(3),
      parimTyyp: [x.e.best.name, x.e.best.s.overall], ankurrentnikud: anchors(x.e.p, 4).map((a) => [a.brand, a.score, a.nearestKm]) }); if (out.length >= n) break; }
    return out; };
  const town = (p) => (p.ay && p.ay !== '-' ? p.ay : '') + '|' + (p.ov || '');
  const road = (p) => (p.tn || '') + '|' + Math.round(p.lat * 20) + '|' + Math.round(p.lon * 10);
  return { valjas: OUTSIDE.map((x) => x[3] + ' ' + x[2] / 1000 + ' km'), ainultCoop: { kandidaate: coopOnly.length, parimad: top(coopOnly, 30, town) }, toidupood: { kandidaate: gro.length, parimad: top(gro, 30, town) },
    tankla: { kandidaate: fu.length, parimad: top(fu, 30, road) }, kiirtoit: { kandidaate: ff.length, parimad: top(ff, 30, road) } };
}
const smallArg = process.argv.includes('--small');
const groArg = process.argv.find((a) => a.startsWith('--grocery'));
// --towns: väikelinnad (asustusüksus „… linn“). Iga linna kohta: millised ketid puuduvad, kuigi sama suurtes linnades on need
// enamasti olemas (vähemalt 40% sarnase rahvaarvuga linnadest, lähim asukoht ≥ 8 km), ja millised vabad krundid linnas või selle
// servas neile sobivad. Mastide, alajaamade jms ning automaattanklate krundid jäetakse välja.
function townView() {
  const INFRA = /mast|alajaam|puurkaev|puhasti|pumbajaam|silo|katlamaja|tugijaam|veehaare|reservuaar|tankla|kalmistu|prügila|jäätmejaam|karjäär/i;
  const FUELRE = /tankla|neste|olerex|alexela|circle k|jetoil|terminal|hepa|krooning|premium 7|kütus|gasup/i;
  const W = { Lidl: 1, Maxima: 0.9, Rimi: 0.9, Selver: 0.9, Grossi: 0.8, Coop: 0.6, 'Aldar Market': 0.3, 'A1000 Market': 0.3,
    Pepco: 0.6, Sinsay: 0.5, JYSK: 0.7, Koduekstra: 0.5, Takko: 0.3, Euronics: 0.4, Apollo: 0.3, PetCity: 0.4, Sportland: 0.4, 'H&M': 0.3, Lindex: 0.3,
    Hesburger: 0.8, "McDonald's": 0.9, KFC: 0.7, 'Burger King': 0.6, 'Peetri Pizza': 0.4, Pizzakiosk: 0.4, MySushi: 0.3,
    'Circle K': 0.5, Neste: 0.5, Olerex: 0.4, Alexela: 0.4, Bauhof: 0.8, 'K-Rauta': 0.8, Espak: 0.6, 'Ehituse ABC': 0.5, Decora: 0.5, 'Coop Ehituskeskus': 0.5,
    MyFitness: 0.6, '24-7 Fitness': 0.6, 'Gym!': 0.5, Padelikeskused: 0.6, Apotheka: 0.3, Benu: 0.3, 'Jazz Pesulad': 0.4 };
  const CAT_TYPE = { 0: 'toidupood', 1: 'ehitus', 2: 'tankla', 3: 'kiirtoit', 4: 'arihoone', 5: 'sport', 7: 'arihoone' };
  const med = (a) => { const v = a.slice().sort((x, y) => x - y); return v[v.length >> 1]; };
  const fuelPts = P.rows.filter((q) => q[2] === 2 && (FUELRE.test(String(q[3] || '')) || (q[4] >= 0 && FUELRE.test(P.brands[q[4]]))));
  const byTown = new Map();
  // linnad, mis on ise omavalitsused (Viljandi, Rakvere, Võru, Keila, Sillamäe, Loksa…), on andmetes ilma asustusüksuseta
  const DISTRICTS = process.argv.includes('--districts');
  const townOf = (p) => { const ay = String(p.ay || ''), ov = String(p.ov || ''); if (/ linn$/.test(ay)) return ay;
    if (DISTRICTS && / linnaosa$/.test(ay)) return ay + ', ' + ov; return (!ay || ay === '-') && / linn$/.test(ov) ? ov : null; };
  for (const p of rows) { if (p.lat == null) continue; const tn = townOf(p); if (!tn) continue; p._town = tn; (byTown.get(tn) || byTown.set(tn, []).get(tn)).push(p); }
  const towns = [];
  byTown.forEach((ps, name) => {
    if (ps.length < 30) return;
    const lat = med(ps.map((p) => p.lat)), lon = med(ps.map((p) => p.lon));
    if (!OUTSIDE.every(([la, lo, r]) => distM(lat, lon, la, lo) > r)) return;
    let cp = null, cd = Infinity; for (const p of ps) { if (p.pop5 == null) continue; const dd = distM(lat, lon, p.lat, p.lon); if (dd < cd) { cd = dd; cp = p; } }
    if (!cp) return;
    towns.push({ name, ov: ps[0].ov, mk: ps[0].mk, lat, lon, pop: [cp.pop2, cp.pop5, cp.pop15], n: ps.length });
  });
  const chains = [];
  byBrand.forEach((pts, id) => {
    const nm = P.brands[id]; if (!(nm in W) || pts.length < 5) return;
    const cats = {}; pts.forEach((r) => { cats[r[2]] = (cats[r[2]] || 0) + 1; });
    const cat = +Object.keys(cats).sort((a, b) => cats[b] - cats[a])[0];
    chains.push({ nm, cat, n: pts.length, pts, w: W[nm], type: CAT_TYPE[cat] });
  });
  for (const t of towns) { t.d = {}; for (const ch of chains) { let m = Infinity; for (const q of ch.pts) { const x = distM(t.lat, t.lon, q[0], q[1]); if (x < m) m = x; } t.d[ch.nm] = m; } }
  const info = chains.map((ch) => {
    const have = towns.filter((t) => t.d[ch.nm] <= 3000).sort((a, b) => a.pop[1] - b.pop[1]);
    return { ...ch, have, q20: have.length ? have[Math.floor(0.2 * (have.length - 1))].pop[1] : null, smallest: have[0] ? [have[0].name, have[0].pop[1]] : null };
  });
  const chArg = process.argv.find((a) => a.startsWith('--chain='));
  const chRe = chArg ? new RegExp(chArg.slice(8).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  const chPts = chRe ? P.rows.filter((q) => chRe.test(String(q[3] || '')) || (q[4] >= 0 && chRe.test(P.brands[q[4]]))) : [];
  const chainOf = (t) => { if (!chRe) return null; let m = Infinity, n5 = 0; for (const q of chPts) { const x = distM(t.lat, t.lon, q[0], q[1]); if (x < m) m = x; if (x <= 5000) n5++; } return { lahimKm: +(m / 1000).toFixed(1), poode5km: n5 }; };
  const discOf = (t) => ['Lidl', 'Maxima', 'Grossi', 'Rimi', 'Selver', 'Coop'].map((nm) => { const ch = chains.find((c) => c.nm === nm); if (!ch) return null; let m = Infinity; for (const q of ch.pts) { const x = distM(t.lat, t.lon, q[0], q[1]); if (x < m) m = x; } return [nm, +(m / 1000).toFixed(1)]; }).filter(Boolean);
  const peersOf = (t) => { let f = 1.5, pe = []; while (f <= 3) { pe = towns.filter((u) => u !== t && u.pop[1] >= t.pop[1] / f && u.pop[1] <= t.pop[1] * f); if (pe.length >= 5) break; f += 0.5; } return pe; };
  const res = [];
  for (const t of towns) {
    const pe = peersOf(t), gaps = [], present = [];
    for (const ch of info) {
      const dKm = t.d[ch.nm] / 1000;
      if (dKm <= 3) { present.push(ch.nm); continue; }
      if (dKm < 8) continue;
      const share = pe.length ? pe.filter((u) => u.d[ch.nm] <= 3000).length / pe.length : 0;
      if (share < 0.4 || ch.q20 == null || t.pop[1] < ch.q20) continue;
      gaps.push({ kett: ch.nm, kategooria: P.cats[ch.cat], lahimKm: +dKm.toFixed(1), sarnasteLinnadeOsa: Math.round(share * 100), sarnasteLinnadeArv: pe.length, lavi5km: ch.q20, s: ch.w * share * Math.min(1, dKm / 15), type: ch.type });
    }
    gaps.sort((a, b) => b.s - a.s);
    const groStores = info.filter((ch) => ch.cat === 0).reduce((n, ch) => n + ch.pts.filter((q) => distM(t.lat, t.lon, q[0], q[1]) <= 5000).length, 0);
    const cands = [];
    for (const e of evald) {
      const p = e.p;
      if (!vacant(e) || INFRA.test(String(p.adr || '')) || (p.ar || 0) + (p.tt || 0) < 50 || !(p.ala >= 1500 && p.ala <= 30000)) continue;
      if (Math.abs(p.lat - t.lat) > 0.06) continue;
      const dc = distM(t.lat, t.lon, p.lat, p.lon); if (dc > 6000 || (dc > 2500 && p._town !== t.name)) continue;
      if (fuelPts.some((q) => Math.abs(q[0] - p.lat) < 0.001 && distM(p.lat, p.lon, q[0], q[1]) < 45)) continue;
      const tkE = p.tk != null && (p.td == null || p.td <= 150) ? p.tk : 0;
      const fits = [...new Set(gaps.filter((g) => { const ty = TYPES[g.type]; if (!ty || p.ala < ty.area[0] || p.ala > ty.area[3]) return false; const x = e.sc.find((y) => y.id === g.type); return x && x.s.overall >= 60; }).map((g) => g.kett))];
      cands.push({ e, dc, fits, sc: 0.4 * e.best.s.overall / 100 + 0.35 * Math.min(1, tkE / 8000) + 0.25 * Math.min(1, fits.length / 3) });
    }
    cands.sort((a, b) => b.sc - a.sc);
    res.push({ t, gaps, present, groStores, cands, score: gaps.slice(0, 8).reduce((n, g) => n + g.s, 0) });
  }
  res.sort((a, b) => b.score * (b.cands.length ? 1 : 0.3) - a.score * (a.cands.length ? 1 : 0.3));
  return { valjas: OUTSIDE.map((x) => x[3] + ' ' + x[2] / 1000 + ' km'), linnu: towns.length,
    ketid: info.map((c) => ({ kett: c.nm, kategooria: P.cats[c.cat], eestis: c.n, linnadesOlemas: c.have.length, lavi5km: c.q20, vaikseim: c.smallest })).sort((a, b) => b.eestis - a.eestis),
    kett: chRe ? { otsing: chArg.slice(8), asukohti: chPts.length, asukohad: chPts.map((q) => [q[3], +q[0].toFixed(5), +q[1].toFixed(5)]) } : null,
    linnad: res.map((r) => ({ linn: r.t.name, vald: r.t.ov, maakond: r.t.mk, keskus: [+r.t.lat.toFixed(5), +r.t.lon.toFixed(5)], elanikud: r.t.pop, kinnistuid: r.t.n, skoor: +r.score.toFixed(2),
      uuritavKett: chainOf(r.t), toidukettideKaugus: discOf(r.t),
      augud: r.gaps.slice(0, 12).map(({ s, type, ...g }) => g), olemas: r.present, toidukettePoode5km: r.groStores, elanikkePoeKohta: r.groStores ? Math.round(r.t.pop[1] / r.groStores) : null,
      krundid: r.cands.slice(0, 7).map((c) => ({ tunnus: c.e.p.t, aadress: c.e.p.adr, asula: c.e.p.ay, pindala: c.e.p.ala, ari: c.e.p.ar, tootmis: c.e.p.tt, omand: c.e.p.om,
        liiklus: c.e.p.tk, tee: c.e.p.tn, teeKaugus: c.e.p.td, kaugusKeskusest: Math.round(c.dc), liidetav: c.e.p.gN > 1 ? { ala: c.e.p.gA, uksusi: c.e.p.gN } : null,
        sobib: c.fits, tyybid: c.e.sc.slice(0, 3).map((x) => [x.name, x.s.overall]), lat: c.e.p.lat, lon: c.e.p.lon })) })) };
}
const areaArg = process.argv.find((a) => a.startsWith('--area='));
const townsArg = process.argv.includes('--towns');
const exportObj = townsArg ? townView() : smallArg ? smallView() : groArg ? groceryView(...((groArg.split('=')[1] || '5000-20000').split('-').map(Number))) : areaArg ? areaView(areaArg.slice(7).replace(/_/g, ' ')) : process.argv.includes('--linkcheck') ? linkCheck() : process.argv.includes('--linkstats') ? linkStats() : process.argv.includes('--pois')
  ? { at: meta.generated || null, cats: P.cats, brands: P.brands, src: P.src || null, official: P.official || null,
      rows: P.rows.map((q) => [r5(q[0]), r5(q[1]), q[2], q[4], q[3]]) }
  : result;
const json = Buffer.from(JSON.stringify(exportObj));
if (plain) process.stdout.write(json);
else {
  const pub = fs.readFileSync(new URL('./claude_pub.pem', import.meta.url), 'utf8');
  const aes = randomBytes(32), iv = randomBytes(12), ci = createCipheriv('aes-256-gcm', aes, iv);
  const ct = Buffer.concat([ci.update(zlib.gzipSync(json, { level: 9 })), ci.final()]);
  const blob = JSON.stringify({ ek: publicEncrypt({ key: pub, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, aes).toString('base64'),
    iv: iv.toString('base64'), tag: ci.getAuthTag().toString('base64'), ct: ct.toString('base64') });
  const b64 = Buffer.from(blob).toString('base64');
  console.log('ANALÜÜS: kandidaate', cand.length, '| krüpteeritud tulemus', b64.length, 'märki');
  for (let i = 0; i < b64.length; i += 3000) console.log('KKA' + String(i / 3000).padStart(3, '0') + ':' + b64.slice(i, i + 3000));
  console.log('KKA-LÕPP');
}
