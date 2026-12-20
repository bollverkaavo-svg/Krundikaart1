/* Krundikaart – arenduse finantsmudel.
   Puhtad funktsioonid: sama fail töötab lehel ja Node'i testides. */
(function (root) {
  'use strict';

  function num(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    var s = String(v == null ? '' : v).replace(/[\s\u00a0]/g, '').replace(',', '.');
    if (s === '') return NaN;
    var n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  function z(v) { var n = num(v); return Number.isFinite(n) ? n : 0; }

  // Annuiteetlaenu kuumakse
  function annuityMonthly(principal, annualRatePct, years) {
    var n = Math.round(years * 12);
    if (!(principal > 0) || !(n > 0)) return 0;
    var r = annualRatePct / 100 / 12;
    if (Math.abs(r) < 1e-12) return principal / n;
    return principal * r / (1 - Math.pow(1 + r, -n));
  }

  // Laenujääk pärast monthsPaid kuud
  function loanBalance(principal, annualRatePct, years, monthsPaid) {
    var n = Math.round(years * 12);
    if (!(principal > 0) || !(n > 0)) return 0;
    var m = Math.min(Math.max(0, monthsPaid), n);
    var r = annualRatePct / 100 / 12;
    if (Math.abs(r) < 1e-12) return principal * (1 - m / n);
    var p = annuityMonthly(principal, annualRatePct, years);
    var b = principal * Math.pow(1 + r, m) - p * (Math.pow(1 + r, m) - 1) / r;
    return Math.max(0, b);
  }

  // Sisemine tasuvuslävi (IRR) poolitusmeetodiga; NaN, kui märgivahetust pole
  function irr(cfs) {
    function npv(rate) {
      var s = 0;
      for (var t = 0; t < cfs.length; t++) s += cfs[t] / Math.pow(1 + rate, t);
      return s;
    }
    var lo = -0.99, hi = 10, flo = npv(lo), fhi = npv(hi);
    if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return NaN;
    for (var i = 0; i < 300; i++) {
      var mid = (lo + hi) / 2, f = npv(mid);
      if (Math.abs(f) < 1e-9) return mid;
      if (flo * f < 0) { hi = mid; fhi = f; } else { lo = mid; flo = f; }
    }
    return (lo + hi) / 2;
  }

  function normalize(inp) {
    inp = inp || {};
    return {
      land: z(inp.land), gba: z(inp.gba), nla: z(inp.nla), buildCost: z(inp.buildCost),
      design: z(inp.design), other: z(inp.other), reservePct: z(inp.reservePct),
      tenants: (inp.tenants || []).map(function (t) {
        return { name: String(t.name || ''), area: z(t.area), rent: z(t.rent) };
      }),
      indexPct: z(inp.indexPct), vacancyPct: z(inp.vacancyPct), opex: z(inp.opex),
      ltcPct: z(inp.ltcPct), ratePct: z(inp.ratePct), termYears: z(inp.termYears),
      capPct: z(inp.capPct), targetYocPct: z(inp.targetYocPct), targetMarginPct: z(inp.targetMarginPct),
      horizon: Math.min(30, Math.max(1, Math.round(z(inp.horizon) || 10)))
    };
  }

  function model(input) {
    var i = normalize(input);
    var construction = i.gba * i.buildCost;
    var reserve = construction * i.reservePct / 100;
    var tdc = i.land + construction + i.design + i.other + reserve;
    var leased = 0, gpr = 0;
    i.tenants.forEach(function (t) { leased += t.area; gpr += t.area * t.rent * 12; });
    var vacancy = gpr * i.vacancyPct / 100;
    var egi = gpr - vacancy;
    var opex = i.opex * i.nla * 12;
    var noi = egi - opex;
    var loan = tdc * Math.min(100, Math.max(0, i.ltcPct)) / 100;
    var equity = tdc - loan;
    var pm = annuityMonthly(loan, i.ratePct, i.termYears);
    var ds = pm * 12;
    var dscr = ds > 0 ? noi / ds : NaN;
    var cf = noi - ds;
    var yoc = tdc > 0 ? noi / tdc : NaN;
    var coc = equity > 0 ? cf / equity : NaN;
    var value = i.capPct > 0 ? noi / (i.capPct / 100) : NaN;
    var profit = value - tdc;
    var profitOnCost = tdc > 0 ? profit / tdc : NaN;
    var nonLand = tdc - i.land;
    var maxLandYoc = i.targetYocPct > 0 ? noi / (i.targetYocPct / 100) - nonLand : NaN;
    var maxLandMargin = Number.isFinite(value) ? value / (1 + i.targetMarginPct / 100) - nonLand : NaN;

    var g = 1 + i.indexPct / 100, rows = [], eq = [-equity];
    for (var y = 1; y <= i.horizon; y++) {
      var f = Math.pow(g, y - 1);
      var gprY = gpr * f, vacY = gprY * i.vacancyPct / 100, opexY = opex * f;
      var noiY = gprY - vacY - opexY;
      var dsY = y <= i.termYears ? ds : (y - 1 < i.termYears ? ds * (i.termYears - (y - 1)) : 0);
      var balY = loanBalance(loan, i.ratePct, i.termYears, 12 * y);
      var cfY = noiY - dsY;
      rows.push({ year: y, gpr: gprY, vacancy: vacY, opex: opexY, noi: noiY, ds: dsY, cf: cfY, balance: balY });
      eq.push(cfY);
    }
    var exitNoi = gpr * Math.pow(g, i.horizon) * (1 - i.vacancyPct / 100) - opex * Math.pow(g, i.horizon);
    var exitValue = i.capPct > 0 ? exitNoi / (i.capPct / 100) : NaN;
    var exitBalance = rows.length ? rows[rows.length - 1].balance : 0;
    var exitEquity = Number.isFinite(exitValue) ? exitValue - exitBalance : NaN;
    if (Number.isFinite(exitEquity)) eq[eq.length - 1] += exitEquity;
    var equityIrr = equity > 0 && Number.isFinite(exitEquity) ? irr(eq) : NaN;

    var warnings = [];
    if (i.nla > 0 && Math.abs(leased - i.nla) > 0.5) {
      warnings.push(leased < i.nla
        ? 'Rentnike pind kokku on ' + Math.round(leased) + ' m², üüripind ' + Math.round(i.nla) + ' m². Rentnikuta ' + Math.round(i.nla - leased) + ' m² üüritulu on 0 €.'
        : 'Rentnike pind kokku (' + Math.round(leased) + ' m²) ületab üüripinna (' + Math.round(i.nla) + ' m²).');
    }
    if (i.gba > 0 && i.nla > i.gba) warnings.push('Üüripind on suurem kui brutopind.');
    if (Number.isFinite(dscr) && dscr < 1.2) warnings.push('DSCR on alla 1,2: pangad nõuavad tavaliselt suuremat katet.');
    if (equity <= 0 && tdc > 0) warnings.push('Laen katab kogu investeeringu, omakapitali tootlust ei saa arvutada.');

    return {
      inputs: i, construction: construction, reserve: reserve, tdc: tdc, nonLand: nonLand,
      leased: leased, gpr: gpr, vacancy: vacancy, egi: egi, opex: opex, noi: noi,
      loan: loan, equity: equity, monthlyPayment: pm, ds: ds, dscr: dscr, cf: cf,
      yoc: yoc, coc: coc, value: value, profit: profit, profitOnCost: profitOnCost,
      maxLandYoc: maxLandYoc, maxLandMargin: maxLandMargin,
      rows: rows, exitNoi: exitNoi, exitValue: exitValue, exitBalance: exitBalance,
      exitEquity: exitEquity, equityCashflows: eq, equityIrr: equityIrr, warnings: warnings
    };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // Tundlikkusanalüüs: ehitushind, intress, üürihind, vakantsus
  function sensitivity(input) {
    var base = normalize(input);
    var cases = [
      { group: 'Ehitushind', deltas: [-10, 10, 20], unit: '%', apply: function (c, d) { c.buildCost = base.buildCost * (1 + d / 100); } },
      { group: 'Laenuintress', deltas: [-1, 1, 2], unit: ' p.p.', apply: function (c, d) { c.ratePct = Math.max(0, base.ratePct + d); } },
      { group: 'Üürihind', deltas: [-20, -10, 10], unit: '%', apply: function (c, d) { c.tenants.forEach(function (t) { t.rent = t.rent * (1 + d / 100); }); } },
      { group: 'Vakantsus', deltas: [5, 10], unit: ' p.p.', apply: function (c, d) { c.vacancyPct = Math.min(100, base.vacancyPct + d); } }
    ];
    var out = [];
    cases.forEach(function (cs) {
      cs.deltas.forEach(function (d) {
        var c = clone(base);
        cs.apply(c, d);
        var m = model(c);
        out.push({
          group: cs.group, delta: d, label: (d > 0 ? '+' : '') + String(d).replace('.', ',') + cs.unit,
          yoc: m.yoc, dscr: m.dscr, cf: m.cf, profit: m.profit, maxLandYoc: m.maxLandYoc, equityIrr: m.equityIrr
        });
      });
    });
    return out;
  }

  var api = { num: num, annuityMonthly: annuityMonthly, loanBalance: loanBalance, irr: irr, normalize: normalize, model: model, sensitivity: sensitivity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KKFinance = api;
})(typeof window !== 'undefined' ? window : this);
