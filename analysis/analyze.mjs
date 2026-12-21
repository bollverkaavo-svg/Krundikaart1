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
const focus = [...new Map([...cand.slice(0, 12), ...strong.slice(0, 15)].map((e) => [e.p.t, e])).values()];
const result = {
  koostatud: new Date().toISOString(), andmestik: meta.generated || null, kinnistuid: rows.length, hindamisega: evald.length,
  hooneta: rows.filter((p) => p.bN === 0 && p.bP === 0).length, liiklusega: rows.filter((p) => p.tk != null).length, kandidaate: cand.length,
  parimad: cand.slice(0, 30).map(out), tyypideKaupa: perType,
  tugevaimadLiikluseJargi: strong.slice(0, 40).map(brief), umbrus: Object.fromEntries(focus.map((e) => [e.p.t, { aadress: e.p.adr, ankurrentnikud: anchors(e.p, 8), ...{ tegevuskohad: surround(e.p) } }])),
};
const json = Buffer.from(JSON.stringify(result));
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
