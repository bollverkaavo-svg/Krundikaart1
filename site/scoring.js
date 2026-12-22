/* Arendustüüpide hindamismudelid. Puuduv andmeallikas ei anna punkte ega võta neid ära:
   see komponent jäetakse arvutusest välja ja ülejäänud kaalud normaliseeritakse. */
(function (root) {
  'use strict';
  var CRITERIA = [
    { id: 'size', name: 'Krundi suurus', group: 'dev', data: true },
    { id: 'shape', name: 'Kuju ja laius', group: 'dev', data: true },
    { id: 'share', name: 'Sihtotstarbe osakaal', group: 'dev', data: true },
    { id: 'group', name: 'Liitmine naaberkruntidega', group: 'dev', data: true },
    { id: 'buildings', name: 'Olemasolev hoonestus', group: 'dev', data: true, why: 'hoonete andmed puuduvad' },
    { id: 'planning', name: 'Planeering ja ehitusõigus', group: 'dev', data: false, why: 'avalikku masslaadimise teenust pole' },
    { id: 'utilities', name: 'Tehnovõrgud', group: 'dev', data: false, why: 'avalik üle-eestiline andmestik puudub' },
    { id: 'activity', name: 'Äriline aktiivsus 1 km raadiuses', group: 'loc', data: true },
    { id: 'competition', name: 'Konkurents', group: 'loc', data: true },
    { id: 'traffic', name: 'Liiklussagedus', group: 'loc', data: true, why: 'liiklusandmed puuduvad' },
    { id: 'population', name: 'Elanikud teeninduspiirkonnas', group: 'loc', data: false, why: 'rahvastiku andmed puuduvad' },
    { id: 'access', name: 'Juurdepääs ja nähtavus (kaugus loendatud teest)', group: 'loc', data: true, why: 'liiklusandmed puuduvad' },
    { id: 'tenant', name: 'Rentnike huvi', group: 'ten', data: false, why: 'ettevõtete andmebaas tuleb 3. etapis' }
  ];
  function W(o) { var w = { size: 3, shape: 2, share: 2, group: 1, buildings: 2, planning: 3, utilities: 2, activity: 2, competition: 2, traffic: 3, population: 3, access: 3, tenant: 2 }; for (var k in o) w[k] = o[k]; return w; }
  // area: [min, ideaalne alates, ideaalne kuni, max] m²; cat: tegevuskohtade kategooria konkurentsiks (null = andmed puuduvad)
  var TYPES = [
    { id: 'toidupood', name: 'Toidupood', purpose: 'ari', area: [2500, 5000, 15000, 30000], minShort: 45, cat: 0, radius: 1500, pop: [2, 12000], w: W({ competition: 4, traffic: 5, population: 5, access: 4, activity: 3 }) },
    { id: 'keskus', name: 'Kaubanduskeskus', purpose: 'ari', area: [15000, 30000, 100000, 250000], minShort: 100, cat: 7, radius: 3000, pop: [15, 120000], w: W({ size: 4, traffic: 5, population: 5, access: 5, competition: 3 }) },
    { id: 'kiirtoit', name: 'Kiirtoidurestoran', purpose: 'ari', area: [1500, 2500, 6000, 12000], minShort: 30, cat: 3, radius: 1000, pop: [5, 25000], w: W({ traffic: 5, access: 5, competition: 3, activity: 3 }) },
    { id: 'tankla', name: 'Tankla', purpose: 'any', area: [2000, 3500, 8000, 15000], minShort: 40, cat: 2, radius: 3000, pop: [5, 15000], w: W({ traffic: 5, access: 5, competition: 3, population: 2 }) },
    { id: 'ehitus', name: 'Ehitusmaterjalide kauplus', purpose: 'any', area: [8000, 15000, 40000, 80000], minShort: 70, cat: 1, radius: 5000, pop: [15, 50000], w: W({ size: 4, traffic: 4, population: 4, access: 4, competition: 3 }) },
    { id: 'rent', name: 'Tehnika- ja tööriistarent', purpose: 'any', area: [3000, 5000, 15000, 30000], minShort: 40, cat: null, pop: [15, 40000], w: W({ access: 4, traffic: 3, population: 2 }) },
    { id: 'auto', name: 'Autoteenindus', purpose: 'any', area: [2000, 4000, 12000, 25000], minShort: 35, cat: 2, radius: 3000, pop: [5, 20000], w: W({ access: 4, traffic: 4, competition: 2 }) },
    { id: 'tehno', name: 'Tehnoülevaatuspunkt', purpose: 'any', area: [2000, 3000, 8000, 15000], minShort: 35, cat: null, pop: [15, 30000], w: W({ access: 4, population: 3, traffic: 3 }) },
    { id: 'sport', name: 'Spordiklubi', purpose: 'ari', area: [1500, 3000, 10000, 20000], minShort: 30, cat: 5, radius: 2000, pop: [2, 10000], w: W({ population: 5, competition: 3, access: 3 }) },
    { id: 'stock', name: 'Stock-office', purpose: 'any', area: [3000, 6000, 20000, 40000], minShort: 40, cat: null, pop: [15, 40000], w: W({ access: 4, size: 3, shape: 3, activity: 1 }) },
    { id: 'ladu', name: 'Lao- ja logistikahoone', purpose: 'tootmis', area: [10000, 20000, 80000, 300000], minShort: 80, cat: null, pop: [15, 50000], w: W({ size: 5, shape: 4, access: 5, traffic: 2, population: 0, activity: 0, utilities: 3 }) },
    { id: 'tootmine', name: 'Tootmishoone', purpose: 'tootmis', area: [5000, 10000, 50000, 200000], minShort: 60, cat: null, pop: [15, 50000], w: W({ size: 4, shape: 3, utilities: 5, access: 4, population: 0, activity: 0, traffic: 1 }) },
    { id: 'arihoone', name: 'Mitme rentnikuga ärihoone', purpose: 'ari', area: [4000, 8000, 30000, 60000], minShort: 50, cat: 7, radius: 2000, pop: [5, 30000], w: W({ traffic: 4, population: 4, access: 4, activity: 3, competition: 1, tenant: 4 }) }
  ];

  function sizeScore(a, r) {
    if (!(a > 0)) return null;
    if (a < r[0]) return 0;
    if (a < r[1]) return 0.5 + 0.5 * (a - r[0]) / (r[1] - r[0]);
    if (a <= r[2]) return 1;
    if (a <= r[3]) return 1 - 0.5 * (a - r[2]) / (r[3] - r[2]);
    return 0.4;
  }

  // p: kinnistu; ctx: { near(lat, lon, radius, cat) -> arv või null, kui tegevuskohti pole laaditud }
  function score(p, type, ctx, weights) {
    var w = weights || type.w, c = {};
    c.size = sizeScore(p.ala, type.area);
    c.shape = p.rect == null ? null : 0.6 * p.rect + 0.4 * Math.min(1, (p.short || 0) / type.minShort);
    c.share = (type.purpose === 'ari' ? p.ar : type.purpose === 'tootmis' ? p.tt : Math.max(p.ar, p.tt)) / 100;
    c.group = !(p.ala > 0) ? null : p.ala >= type.area[1] ? 1 : (p.gA || 0) >= type.area[1] ? 0.8 : 0.3;
    var act = ctx && p.lat != null ? ctx.near(p.lat, p.lon, 1000, null) : null;
    c.activity = act == null ? null : Math.min(1, act / 25);
    var comp = ctx && type.cat != null && p.lat != null ? ctx.near(p.lat, p.lon, type.radius, type.cat) : null;
    c.competition = comp == null ? null : 1 / (1 + comp / 2);
    // liiklus: tugevaim voog 500 m piires; kaugus vähendab mõju. Kui loendatud teed pole, jääb näitaja arvestamata.
    c.traffic = p.tk == null ? null : Math.min(1, p.tk / 10000) * Math.max(0, 1 - (p.td || 0) / 750);
    c.access = p.tk == null || p.td == null ? null : Math.max(0, Math.min(1, 1 - (p.td - 50) / 450));
    // hoonestus: tühi krunt on arendamiseks parim; hoonealune osakaal vähendab hinnet
    var bs = p.ala > 0 ? (p.bA || 0) / p.ala : 1;
    c.buildings = p.bN == null ? null : !p.bN && !p.bP ? 1 : !p.bN ? 0.7 : bs < 0.02 ? 0.6 : bs < 0.1 ? 0.3 : 0.05;
    // elanikud: Statistikaameti ruudustiku hinnang tüübi teeninduspiirkonna raadiuses; kahanev tulu suurema rahvaarvu juures
    var pr = type.pop ? (type.pop[0] <= 2 ? p.pop2 : type.pop[0] <= 5 ? p.pop5 : p.pop15) : null;
    c.population = pr == null || !type.pop ? null : Math.min(1, Math.pow(Math.max(0, pr) / type.pop[1], 0.7));
    c.raw = { activity: act, competition: comp, population: pr };
    var groups = { dev: [0, 0], loc: [0, 0], ten: [0, 0] }, all = [0, 0], totalW = 0, availW = 0;
    CRITERIA.forEach(function (k) {
      var wk = +w[k.id] || 0;
      totalW += wk;
      var v = c[k.id];
      if (v == null || !wk) return;
      availW += wk;
      groups[k.group][0] += v * wk; groups[k.group][1] += wk;
      all[0] += v * wk; all[1] += wk;
    });
    var pct = function (g) { return g[1] > 0 ? Math.round(100 * g[0] / g[1]) : null; };
    return {
      components: c, loc: pct(groups.loc), dev: pct(groups.dev), ten: pct(groups.ten),
      reliability: totalW > 0 ? Math.round(100 * availW / totalW) : 0, overall: pct(all)
    };
  }

  var api = { CRITERIA: CRITERIA, TYPES: TYPES, score: score, sizeScore: sizeScore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KKScore = api;
})(typeof window !== 'undefined' ? window : this);
