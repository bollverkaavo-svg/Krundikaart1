"""Krundikaardi andmetorustik: laadib ametlikud andmed, kontrollib neid ja kirjutab lehe andmefailid.

Käivitus: python pipeline/build.py --out build/site --prev-url https://<kasutaja>.github.io/krundikaart/
Pythoni standardteek; Overture Mapsi lugemiseks duckdb (valikuline). Kui kontroll ebaõnnestub, lõpetab veaga ja leht jääb eelmise kontrollitud andmestikuga.
"""
import argparse
import datetime as dt
import gzip
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chains  # noqa: E402
import geo  # noqa: E402
import layers as lay  # noqa: E402
import official  # noqa: E402
import overture  # noqa: E402

WFS = "https://gsavalik.envir.ee/geoserver/kataster/ows"
LAYER = "kataster:ky_kehtiv"
OVERPASS = "https://overpass-api.de/api/interpreter"
OVERPASS_ALT = ["https://overpass.private.coffee/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
                "https://overpass.kumi.systems/api/interpreter"]
CQL = ("siht1 IN ('ARIMAA','TOOTMISMAA') OR siht2 IN ('ARIMAA','TOOTMISMAA') "
       "OR siht3 IN ('ARIMAA','TOOTMISMAA')")
PROPS = ["tunnus", "l_aadress", "ay_nimi", "ov_nimi", "mk_nimi", "siht1", "siht2", "siht3",
         "so_prts1", "so_prts2", "so_prts3", "pindala", "omvorm", "kinnistu", "maks_hind",
         "registr", "muudet", "geom_muudet", "kolvik_muudet"]
UA = "Krundikaart/3.0 (avaandmete kasutus; https://github.com)"
PURPOSE_NAMES = {
    "ARIMAA": "Ärimaa", "TOOTMISMAA": "Tootmismaa", "ELAMUMAA": "Elamumaa", "MAATULUNDUSMAA": "Maatulundusmaa",
    "TRANSPORDIMAA": "Transpordimaa", "YHISKONDLIKE_EHITISTE_MAA": "Ühiskondlike ehitiste maa",
    "JAATMEHOIDLA_MAA": "Jäätmehoidla maa", "MAEERALDISE_MAA": "Mäeeraldise maa", "KAITSEALUNE_MAA": "Kaitsealune maa",
    "VEEKOGUDE_MAA": "Veekogude maa", "SOTSIAALMAA": "Sotsiaalmaa", "RIIGIKAITSEMAA": "Riigikaitsemaa",
    "UHISKONDLIKE_EHITISTE_MAA": "Ühiskondlike ehitiste maa", "TURBATOOSTUSMAA": "Turbatööstusmaa",
    "SAATUS": "Sihtotstarbeta maa", "SIHTOTSTARBETA_MAA": "Sihtotstarbeta maa", "KAITSEALAMAA": "Kaitsealune maa",
    "ULDKASUTATAV_MAA": "Üldkasutatav maa", "MAETOOSTUSMAA": "Mäetööstusmaa", "KAITSEHALJASTUSE_MAA": "Kaitsehaljastuse maa",
}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def http(url, data=None, timeout=180, tries=4):
    last = None
    for k in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # võrguviga: oota ja proovi uuesti
            last = e
            log("päring ebaõnnestus", k + 1, type(e).__name__, str(e)[:120])
            time.sleep(10 * (k + 1))
    raise RuntimeError(f"päring ebaõnnestus: {url[:120]}: {last}")


# ---------------- maakataster ----------------

def wfs_url(**p):
    base = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": LAYER}
    base.update(p)
    return WFS + "?" + urllib.parse.urlencode(base)


def wfs_hits(cql=None):
    p = {"resultType": "hits"}
    if cql:
        p["CQL_FILTER"] = cql
    txt = http(wfs_url(**p), timeout=60).decode("utf-8", "replace")
    m = re.search(r'numberMatched="(\d+)"', txt)
    if not m:
        raise RuntimeError("WFS ei tagastanud kirjete arvu")
    return int(m.group(1))


def wfs_features(cql, props=None, page=5000, limit=None):
    """Lehekaupa laadimine. Server võib anda lehel vähem kui küsitud, seega lõpp tuvastatakse numberMatched järgi."""
    out, start, matched = [], 0, None
    while True:
        p = {"outputFormat": "application/json", "count": page, "startIndex": start, "sortBy": "tunnus", "CQL_FILTER": cql}
        if props:
            p["propertyName"] = ",".join(props)
        js = json.loads(http(wfs_url(**p)))
        feats = js.get("features", [])
        if matched is None:
            matched = js.get("numberMatched") or js.get("totalFeatures")
        out.extend(feats)
        log("WFS", start, "+", len(feats), "/", matched)
        if not feats or (limit and len(out) >= limit):
            return out
        if isinstance(matched, int) and len(out) >= matched:
            return out
        if not isinstance(matched, int) and len(feats) < page:
            return out
        start += len(feats)
        time.sleep(1)  # kasutustingimused: mitte koormata serverit


def wfs_by_ids(ids, batch=150):
    out = []
    ids = sorted(ids)
    for i in range(0, len(ids), batch):
        q = "tunnus IN (" + ",".join("'" + t.replace("'", "") + "'" for t in ids[i:i + batch]) + ")"
        out.extend(wfs_features(q, page=batch + 10))
        time.sleep(1)
    return out


def sig(p):
    return f"{p.get('muudet')}|{p.get('geom_muudet')}|{p.get('kolvik_muudet')}"


def compact_geom(g):
    if not g:
        return None
    rnd = lambda c: [[round(x, 2), round(y, 2)] for x, y in c]  # noqa: E731
    if g["type"] == "Polygon":
        return {"type": "Polygon", "coordinates": [rnd(r) for r in g["coordinates"]]}
    if g["type"] == "MultiPolygon":
        return {"type": "MultiPolygon", "coordinates": [[rnd(r) for r in p] for p in g["coordinates"]]}
    return None


def to_state(feats):
    st = {}
    for f in feats:
        p = f.get("properties") or {}
        t = p.get("tunnus")
        if t:
            st[t] = {"p": {k: p.get(k) for k in PROPS}, "g": compact_geom(f.get("geometry"))}
    return st


def update_cadastre(prev_state, full, fetch=None):
    """Tagastab (state, info). fetch on testides asendatav sõnastik funktsioonidest."""
    fetch = fetch or {"hits": wfs_hits, "features": wfs_features, "by_ids": wfs_by_ids}
    official = fetch["hits"](CQL)
    log("ametlik arv", official)
    if prev_state and not full:
        idx = {}
        for f in fetch["features"](CQL, props=["tunnus", "muudet", "geom_muudet", "kolvik_muudet"], page=10000):
            p = f.get("properties") or {}
            if p.get("tunnus"):
                idx[p["tunnus"]] = sig(p)
        changed = [t for t, s in idx.items() if t not in prev_state or sig(prev_state[t]["p"]) != s]
        removed = [t for t in prev_state if t not in idx]
        log("muutunud", len(changed), "kustunud", len(removed))
        new = to_state(fetch["by_ids"](changed)) if changed else {}
        state = {t: (new.get(t) or prev_state.get(t)) for t in idx}
        missing = [t for t, v in state.items() if v is None]
        if missing:
            raise RuntimeError(f"{len(missing)} muutunud üksust jäi laadimata")
        mode = "muutused"
    else:
        state = to_state(fetch["features"](CQL))
        changed = [t for t in state if not prev_state or t not in prev_state or sig(prev_state[t]["p"]) != sig(state[t]["p"])]
        removed = [t for t in (prev_state or {}) if t not in state]
        mode = "täielik"
    return state, {"official": official, "mode": mode, "changed": changed, "removed": removed}


def validate(state, official, prev_count=None):
    errs = []
    if len(state) != official:
        errs.append(f"üksuste arv {len(state)} ei vasta ametlikule {official}")
    nogeom = sum(1 for v in state.values() if not v["g"])
    if nogeom > 0.005 * max(1, len(state)):
        errs.append(f"{nogeom} üksusel puudub geomeetria")
    noarea = sum(1 for v in state.values() if not (v["p"].get("pindala") or 0) > 0)
    if noarea > 0.005 * max(1, len(state)):
        errs.append(f"{noarea} üksusel puudub pindala")
    bad = [t for t in state if not re.fullmatch(r"\d{5}:\d{3}:\d{4}", t)]
    if bad:
        errs.append(f"{len(bad)} vigast katastritunnust, nt {bad[:3]}")
    if prev_count and len(state) < 0.97 * prev_count:
        errs.append(f"üksuste arv langes {prev_count} -> {len(state)}, see on ebatõenäoline")
    return errs


def shares(p):
    ar = tt = 0
    other = []
    for i in (1, 2, 3):
        s, pr = p.get(f"siht{i}"), p.get(f"so_prts{i}") or 0
        if not s:
            continue
        if s == "ARIMAA":
            ar += pr
        elif s == "TOOTMISMAA":
            tt += pr
        else:
            other.append(f"{PURPOSE_NAMES.get(s, s.replace('_', ' ').capitalize())} {pr}%")
    return ar, tt, ", ".join(other)


def build_outputs(state, ext=None):
    """Arvutab tuletatud näitajad ja koostab lehe andmed."""
    keys = sorted(state)
    polys_l = {t: geo.polygons(state[t]["g"]) for t in keys}
    nb = geo.shared_vertex_neighbours([(t, polys_l[t]) for t in keys if polys_l[t]])
    grp = geo.groups(keys, nb)
    garea, gcount = {}, {}
    for t in keys:
        g = grp[t]
        garea[g] = garea.get(g, 0) + (state[t]["p"].get("pindala") or 0)
        gcount[g] = gcount.get(g, 0) + 1
    ext = ext or {}
    tr, bu, popx = ext.get("traffic") or {}, ext.get("buildings") or {}, ext.get("population") or {}
    look = {"mk": [], "ov": [], "ay": [], "om": []}
    li = {k: {} for k in look}

    def ix(kind, v):
        v = v or ""
        if v not in li[kind]:
            li[kind][v] = len(look[kind])
            look[kind].append(v)
        return li[kind][v]

    pos = {t: i for i, t in enumerate(keys)}
    rows, geoms = [], {}
    for t in keys:
        p, polys = state[t]["p"], polys_l[t]
        ar, tt, other = shares(p)
        if polys:
            cx, cy = geo.centroid(polys)
            lon, lat = geo.to_wgs(cx, cy)
            pp, rect, short = geo.shape_metrics(polys)
        else:
            lon = lat = None
            pp = rect = short = None
        g = grp[t]
        mk = ix("mk", p.get("mk_nimi"))
        rows.append([t, p.get("l_aadress") or "", ix("ay", p.get("ay_nimi")), ix("ov", p.get("ov_nimi")), mk,
                     ar, tt, other, p.get("pindala"), ix("om", p.get("omvorm")), p.get("kinnistu") or "",
                     p.get("maks_hind"), (p.get("muudet") or "")[:10], (p.get("registr") or "")[:10],
                     round(lat, 6) if lat else None, round(lon, 6) if lon else None, pp, rect, short,
                     sorted(pos[o] for o in nb.get(t, ())), garea[g] if gcount[g] > 1 else None, gcount[g]]
                    + (list(tr[t]) if t in tr else [None, None, None]) + (list(bu[t]) if t in bu else [None, None, None])
                    + (list(popx[t]) if t in popx else [None, None, None]))
        if polys:
            simp = []
            for poly in polys:
                rings = []
                for r in poly:
                    rr = geo.simplify_ring(r, 0.5)
                    rings.append([v for x, y in rr for v in (lambda q: (round(q[0], 6), round(q[1], 6)))(geo.to_wgs(x, y))])
                simp.append(rings)
            geoms.setdefault(mk, {"i": [], "g": []})
            geoms[mk]["i"].append(pos[t])
            geoms[mk]["g"].append(simp)
    cols = ["tunnus", "aadress", "ay", "ov", "mk", "ari", "tootmis", "muud", "pindala", "omvorm", "registriosa",
            "maksustamishind", "muudet", "registreeritud", "lat", "lon", "kompaktsus", "taituvus", "lyhemKylg",
            "naabrid", "grupiPindala", "grupiArv", "liiklus", "teeKaugus", "tee", "hooneid", "hooneala", "hooneidOsaliselt",
            "elanikud2", "elanikud5", "elanikud15"]
    bbox = {}
    for r in rows:
        if r[14] is None:
            continue
        b = bbox.setdefault(r[4], [r[15], r[14], r[15], r[14]])
        b[0], b[1], b[2], b[3] = min(b[0], r[15]), min(b[1], r[14]), max(b[2], r[15]), max(b[3], r[14])
    return {"cols": cols, "rows": rows, **look, "tee": ext.get("roads") or [], "mkBbox": bbox,
            "layers": {"traffic": bool(tr), "buildings": bool(bu), "population": bool(popx)}}, geoms


# ---------------- OpenStreetMap tegevuskohad ----------------

OVERPASS_Q = """[out:json][timeout:300];
area(id:3600079510)->.ee;
(
  nwr["shop"](area.ee);
  nwr["amenity"~"^(fuel|car_wash|fast_food|restaurant|cafe|bar|pub|pharmacy|clinic|doctors|dentist|veterinary|bank|post_office|marketplace)$"](area.ee);
  nwr["leisure"~"^(fitness_centre|sports_centre)$"](area.ee);
  nwr["sport"~"padel"](area.ee);
);
out center tags;"""

CATS = ["Toidupoed", "Ehitus, kodu ja mööbel", "Tanklad ja autoteenused", "Söögikohad", "Tervis ja apteegid",
        "Sport", "Teenused", "Muud poed"]
FOOD = {"supermarket", "convenience", "grocery", "greengrocer", "butcher", "bakery", "deli", "frozen_food",
        "health_food", "alcohol", "beverages", "farm", "seafood", "pastry", "confectionery", "dairy"}
HOME = {"doityourself", "hardware", "trade", "garden_centre", "paint", "tiles", "flooring", "bathroom_furnishing",
        "kitchen", "furniture", "interior_decoration", "houseware", "appliance", "lighting", "bed", "carpet",
        "curtain", "electrical", "building_materials", "windows", "doors", "glaziery"}
CAR = {"car", "car_repair", "car_parts", "tyres", "motorcycle", "truck", "agrarian"}
SERV = {"hairdresser", "beauty", "laundry", "dry_cleaning", "massage", "tattoo", "travel_agency", "funeral_directors", "rental"}


def poi_cat(t):
    s, a, l = t.get("shop"), t.get("amenity"), t.get("leisure")
    if s in FOOD:
        return 0
    if s in HOME:
        return 1
    if s in CAR or a in ("fuel", "car_wash"):
        return 2
    if a in ("fast_food", "restaurant", "cafe", "bar", "pub"):
        return 3
    if a in ("pharmacy", "clinic", "doctors", "dentist", "veterinary") or s in ("chemist", "optician", "medical_supply"):
        return 4
    if l in ("fitness_centre", "sports_centre") or s in ("sports", "outdoor", "bicycle"):
        return 5
    if a in ("bank", "post_office", "marketplace") or s in SERV:
        return 6
    return 7


def overpass(q, rounds=3, pause=60):
    """Overpass API päring. Põhiserver on sageli hõivatud (502/504): proovitakse varuservereid ja siis uuesti ootega."""
    last = None
    for rnd in range(rounds):
        for ep in [OVERPASS] + OVERPASS_ALT:
            try:
                raw = http(ep, data=urllib.parse.urlencode({"data": q}).encode(), timeout=300, tries=1)
                try:
                    js = json.loads(raw)
                except ValueError:
                    raise ValueError("vastus ei ole JSON: " + raw[:80].decode("utf-8", "replace").replace("\n", " ")) from None
                if not isinstance(js.get("elements"), list) or "error" in str(js.get("remark") or "").lower():
                    raise ValueError("vigane vastus: " + str(js.get("remark") or "elemendid puuduvad")[:120])
                return raw
            except Exception as e:  # noqa: BLE001
                last = e
                log("Overpass ei vastanud:", ep, str(e)[:160])
        if rnd + 1 < rounds:
            log(f"Overpass: ükski server ei vastanud, ootan {pause * (rnd + 1)} s")
            time.sleep(pause * (rnd + 1))
    raise RuntimeError(f"Overpass ebaõnnestus: {last}")


MAIN_KINDS = {"fuel", "supermarket", "pharmacy", "fast_food", "doityourself", "hardware", "bank", "clothes", "electronics",
              "sports", "fitness_centre", "optician", "furniture", "variety_store", "alcohol"}


def fetch_pois(raw=None, ov_rows=None, off=None):
    """Tegevuskohad: OpenStreetMap + teadaolevate kettide puuduvad asukohad Overture Mapsist.

    Ketid tuvastatakse nime, brändi ja operaatori järgi (chains.py); sama koha topeltkirjed (punkt ja hoone, tankla ja
    selle pood) ühendatakse. Rida: [lat, lon, kategooria, nimi, brändi indeks või -1, liik, allikas (0 OSM, 1 Overture)].
    """
    if raw is None:
        raw = overpass(OVERPASS_Q)
    js = json.loads(raw)
    items, spell = [], {}
    for e in js.get("elements", []):
        t = e.get("tags") or {}
        lat = e.get("lat", (e.get("center") or {}).get("lat"))
        lon = e.get("lon", (e.get("center") or {}).get("lon"))
        name = t.get("name") or t.get("brand") or ("Padeliväljak" if "padel" in (t.get("sport") or "").lower() else None)
        if lat is None or not name:
            continue
        kind = t.get("shop") or t.get("amenity") or t.get("leisure") or ""
        b = chains.norm_brand(t.get("brand"))
        ch = chains.chain_for([t.get("name"), b, t.get("operator"), t.get("brand:et")], kind=kind)
        if "padel" in (t.get("sport") or "").lower() and (not ch or ch[1] != "gym"):
            kind, ch = "padel", ("Padelikeskused", "padel", 5)  # padeliväljakud ja -keskused (ka nimeta keskuse väljakud)
        if ch:
            brand, grp, cat = ch
        else:
            brand, grp, cat = b, None, poi_cat(t)
            if b and chains.chain_for([b]):  # keti silt teist liiki kohal (nt Rimi apteek): keti arvu ei moonuta
                brand = ""
            if brand:
                spell.setdefault(brand.lower(), {}).setdefault(brand, 0)
                spell[brand.lower()][brand] += 1
        items.append([round(lat, 6), round(lon, 6), cat, name, brand, kind, grp])
    # sama brändi eri kirjapildid (nt "meie toidukaubad" ja "Meie toidukaubad") üheks
    best = {k: max(v.items(), key=lambda kv: kv[1])[0] for k, v in spell.items()}
    for it in items:
        if it[4] and it[6] is None:
            it[4] = best.get(it[4].lower(), it[4])
    # topeltkirjed: sama bränd (või brändita sama nimi ja kategooria) lähemal kui raadius
    items.sort(key=lambda it: (it[5] not in MAIN_KINDS, it[5] in ("car_wash", "gas", "kiosk"), it[3] == "Padeliväljak"))
    grids, uniq = {}, []
    for it in items:
        key = ("b", it[4].lower()) if it[4] else ("n", it[3].lower(), it[2])
        r = chains.RADIUS.get(it[6], 60) if it[6] else 40
        g = grids.setdefault(key, chains.Grid())
        if g.near(it[0], it[1], r) is not None:
            continue
        g.add(it[0], it[1], it)
        uniq.append(it)
    stats = {}
    for it in uniq:
        if it[6]:
            stats.setdefault(it[4], [0, 0])[0] += 1
    # Overture: ainult teadaolevad ketid, avatud, piisava kindlusega, mitte kontor/ladu/pakiautomaat, OSM-ist puuduv koht
    added = 0
    if ov_rows:
        osm_g = {}
        for it in uniq:
            if it[6]:
                osm_g.setdefault(it[4], chains.Grid()).add(it[0], it[1], it)
        add_g = {}
        for name, brand, c, conf, status, lat, lon in ov_rows:
            if status in ("permanently_closed", "temporarily_closed") or chains.OV_SKIP.search(name or ""):
                continue
            ch = chains.chain_for([name, brand], ov_cat=c) if c else None
            if not ch and "padel" in (name or "").lower() and not chains.OV_PADEL_SKIP.search(name) and \
                    (not c or c in chains.OV["padel"]):
                ch = ("Padelikeskused", "padel", 5)  # padelikeskuse nimi on piisavalt täpne ka liigita kirjel
            if not ch:
                continue
            bn, grp, cat = ch
            if (conf or 0) < chains.OV_MIN_CONF.get(grp, 0.75):
                continue
            rad = chains.OV_RADIUS.get(grp, 300)
            if osm_g.get(bn) and osm_g[bn].near(lat, lon, rad) is not None:
                continue
            ag = add_g.setdefault(bn, chains.Grid())
            if ag.near(lat, lon, rad) is not None:
                continue
            it = [lat, lon, cat, name, bn, c or "", grp, 1]
            ag.add(lat, lon, it)
            uniq.append(it)
            stats.setdefault(bn, [0, 0])[1] += 1
            added += 1
    # kettide ametlikud nimekirjad (keti koduleht või All the Places): asendavad keti avaandmete punktid
    offs = {}
    for chain, info in (off or {}).items():
        rows_o = info.get("rows") or []
        if chain not in chains.CHAIN_INFO or not rows_o:
            continue
        grp, cat = chains.CHAIN_INFO[chain]
        cur = sum(1 for it in uniq if it[4] == chain)
        if cur >= 6 and len(rows_o) < 0.5 * cur:
            log(f"  {chain}: ametlikus nimekirjas {len(rows_o)} kohta, avaandmetes {cur}; nimekiri võib olla poolik, jätan kasutamata")
            continue
        uniq = [it for it in uniq if it[4] != chain]
        kind, src = chains.MAIN_KIND.get(grp, ""), 3 if info.get("via") == "atp" else 2
        for lat, lon, name, _addr in rows_o:
            uniq.append([lat, lon, cat, name or chain, chain, kind, grp, src])
        offs[chain] = {"n": len(rows_o), "was": cur, "src": info.get("src"), "at": info.get("at"), "via": info.get("via")}
    for old, new in chains.REPLACED_BY.items():  # üle võetud poed (nt Prisma -> Coop)
        if new in offs:
            g = chains.Grid()
            for it in uniq:
                if it[4] == new:
                    g.add(it[0], it[1], it)
            n0_ = len(uniq)
            uniq = [it for it in uniq if not (it[4] == old and g.near(it[0], it[1], 300) is not None)]
            if n0_ != len(uniq):
                log(f"  {old}: {n0_ - len(uniq)} kohta on nüüd {new} nimekirjas")
    brands, bi, rows = [], {}, []
    for it in uniq:
        b = it[4] or ""
        if b and b not in bi:
            bi[b] = len(brands)
            brands.append(b)
        rows.append([it[0], it[1], it[2], it[3], bi.get(b, -1), it[5], it[7] if len(it) > 7 else 0])
    log("tegevuskohad:", len(js.get("elements", [])), "OSM-kirjet,", len(rows), "kohta pärast ühendamist, Overture lisas", added)
    for n in chains.CHAIN_NAMES:
        if n in offs:
            log(f"  {n}: ametlik nimekiri {offs[n]['n']} (avaandmetes oli {offs[n]['was']})")
        elif n in stats:
            log(f"  {n}: OSM {stats[n][0]}, Overture lisas {stats[n][1]}")
    return {"cats": CATS, "brands": brands, "rows": rows,
            "src": ["OpenStreetMap", "Overture Maps", "keti koduleht", "keti koduleht (All the Places)"],
            "chains": {k: v for k, v in stats.items() if k not in offs}, "official": offs}


# ---------------- käivitus ----------------

def read_prev(base, name, gz=False):
    if not base:
        return None
    if re.match(r"https?://", base):
        try:
            raw = http(urllib.parse.urljoin(base, name), timeout=120, tries=2)
        except Exception:
            return None
    else:
        path = os.path.join(base, name)
        if not os.path.exists(path):
            return None
        with open(path, "rb") as fh:
            raw = fh.read()
    try:
        return json.loads(gzip.decompress(raw) if gz else raw)
    except Exception:
        return None


def write_json(path, obj, gz=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with open(path, "wb") as fh:
        fh.write(gzip.compress(data, 9) if gz else data)


def main(argv=None, fetch=None, pois_raw=None, ov_rows=None, off_chains=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--prev-url", default="")
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--skip-pois", action="store_true")
    ap.add_argument("--full-day", type=int, default=6, help="nädalapäev (0=E ... 6=P) täielikuks laadimiseks, -1 = mitte kunagi")
    a = ap.parse_args(argv)
    started = now_iso()
    today = dt.datetime.now(dt.timezone.utc)
    full = a.full or today.weekday() == a.full_day  # kord nädalas täielik laadimine
    prev_state = (read_prev(a.prev_url, "data/state/cadastre.json.gz", gz=True) or {}).get("features")
    prev_meta = read_prev(a.prev_url, "data/meta.json") or {}
    prev_changes = read_prev(a.prev_url, "data/changes.json") or []

    state, info = update_cadastre(prev_state, full, fetch)
    errs = validate(state, info["official"], len(prev_state) if prev_state else None)
    if errs:
        for e in errs:
            log("KONTROLL EBAÕNNESTUS:", e)
        raise SystemExit(2)
    lprev = read_prev(a.prev_url, "data/state/layers.json.gz", gz=True) or {}
    test = fetch is not None
    ext, tmap, lmetas, lstate = lay.update(state, lprev, full, http, log, now_iso(), fetch=fetch if test else None,
                                           min_segments=1 if test else 1000, min_buildings=1 if test else 500000)
    data, geoms = build_outputs(state, ext)
    out = os.path.join(a.out, "data")
    write_json(os.path.join(out, "state", "layers.json.gz"), lstate, gz=True)
    tmap = tmap or read_prev(a.prev_url, "data/traffic.json")
    if tmap:
        write_json(os.path.join(out, "traffic.json"), tmap)
    write_json(os.path.join(out, "parcels.json"), data)
    for mk, g in geoms.items():
        write_json(os.path.join(out, "geom", f"{mk}.json"), g)
    write_json(os.path.join(out, "state", "cadastre.json.gz"), {"version": 1, "features": state}, gz=True)

    purpose_changes = []
    if prev_state:
        for t in info["changed"]:
            if t in prev_state and shares(prev_state[t]["p"])[:2] != shares(state[t]["p"])[:2]:
                purpose_changes.append([t, list(shares(prev_state[t]["p"])[:2]), list(shares(state[t]["p"])[:2])])
    added = [t for t in info["changed"] if not prev_state or t not in prev_state]
    changes = ([{"date": started, "mode": info["mode"], "added": len(added), "removed": len(info["removed"]),
                 "changed": len(info["changed"]) - len(added), "addedIds": added[:200], "removedIds": info["removed"][:200],
                 "purposeChanges": purpose_changes[:200]}] + prev_changes)[:90]
    write_json(os.path.join(out, "changes.json"), changes)

    layers = [{"id": "cadastre", "name": "Katastriüksused: äri- ja tootmismaa", "source": "Maa- ja Ruumiamet, maakatastri WFS",
               "url": "https://gsavalik.envir.ee/geoserver/kataster/ows?service=WFS&request=GetCapabilities",
               "lastSuccess": started, "count": len(state), "official": info["official"], "status": "ok", "mode": info["mode"],
               "coverage": "Kõik kehtivad üksused, millel vähemalt üks sihtotstarve on ärimaa või tootmismaa"}]
    try:
        layers.append({"id": "all", "name": "Kõik katastriüksused", "source": "Maa- ja Ruumiamet, maakatastri WMS ja WFS",
                       "url": "https://gsavalik.envir.ee/geoserver/kataster/ows?service=WMS&request=GetCapabilities",
                       "lastSuccess": started, "official": wfs_hits() if fetch is None else fetch["hits"](None),
                       "status": "ok", "live": True, "coverage": "Kogu Eesti; piirid ja otsing otse ametlikust teenusest"})
    except Exception as e:
        log("kõigi üksuste arvu ei saanud", e)
    prev_poi_layer = next((l for l in prev_meta.get("layers", []) if l.get("id") == "pois"), None)
    poi_layer = {"id": "pois", "name": "Tegevuskohad", "source": "© OpenStreetMapi kaastöölised (ODbL), Overpass API; kettide puuduvad asukohad © Overture Maps Foundation (CDLA Permissive 2.0); kettide ametlikud nimekirjad kettide kodulehtedelt ja All the Places (CC0)",
                 "url": "https://www.openstreetmap.org/copyright",
                 "coverage": "Kauplused, söögikohad, tanklad, apteegid, spordiklubid jm. Ketid on tuvastatud nime järgi ja topeltkirjed ühendatud; teadaolevate kettide puuduvad asukohad on lisatud Overture Mapsist."}
    if a.skip_pois:
        prev_pois = read_prev(a.prev_url, "data/pois.json")
        if prev_pois:
            write_json(os.path.join(out, "pois.json"), prev_pois)
            poi_layer.update({k: prev_poi_layer.get(k) for k in ("lastSuccess", "count")} if prev_poi_layer else {})
            poi_layer["status"] = "vana"
        else:
            poi_layer["status"] = "puudub"
    else:
        ov = read_prev(a.prev_url, "data/state/overture.json.gz", gz=True)
        if ov_rows is not None:
            ov = {"release": "test", "rows": ov_rows}
        elif not test:
            try:
                ov = overture.fetch(log, ov)
            except Exception as e:  # noqa: BLE001
                log("Overture ebaõnnestus, kasutan eelmist seisu:", str(e)[:200])
        if ov:
            write_json(os.path.join(out, "state", "overture.json.gz"), ov, gz=True)
        off = read_prev(a.prev_url, "data/state/official.json.gz", gz=True)
        if off_chains is not None:
            off = {"at": now_iso(), "chains": off_chains}
        elif not test:
            try:
                off = official.fetch(log, off)
            except Exception as e:  # noqa: BLE001
                log("kettide nimekirjad ebaõnnestusid, kasutan eelmist seisu:", str(e)[:200])
        if off:
            write_json(os.path.join(out, "state", "official.json.gz"), off, gz=True)
        try:
            pois = fetch_pois(pois_raw, (ov or {}).get("rows"), (off or {}).get("chains"))
            if len(pois["rows"]) < (1 if pois_raw else 5000):
                raise RuntimeError(f"liiga vähe tegevuskohti: {len(pois['rows'])}")
            write_json(os.path.join(out, "pois.json"), pois)
            poi_layer.update({"lastSuccess": now_iso(), "count": len(pois["rows"]), "status": "ok",
                              "overture": (ov or {}).get("release"), "official": len(pois.get("official") or {})})
        except Exception as e:
            log("tegevuskohtade uuendus ebaõnnestus:", e)
            prev_pois = read_prev(a.prev_url, "data/pois.json")
            if prev_pois:
                write_json(os.path.join(out, "pois.json"), prev_pois)
                poi_layer.update({k: prev_poi_layer.get(k) for k in ("lastSuccess", "count", "overture")} if prev_poi_layer else {})
                poi_layer["status"] = "vana"
                poi_layer["error"] = "Viimane uuendus ebaõnnestus, kuvatakse viimast kontrollitud seisu"
            else:
                poi_layer["status"] = "puudub"
    layers.append(poi_layer)
    layers.extend(lmetas)
    layers.append({"id": "basemap", "name": "Aluskaart ja ortofoto", "source": "Maa- ja Ruumiamet",
                   "url": "https://geoportaal.maaamet.ee/", "status": "ok", "live": True,
                   "coverage": "Paanid laaditakse otse ametlikust teenusest"})
    write_json(os.path.join(out, "meta.json"), {"generated": now_iso(), "started": started, "layers": layers,
                                                "validation": {"ok": True, "checks": ["arv = ametlik arv", "tunnused unikaalsed ja õige kujuga",
                                                                                      "geomeetria ja pindala olemas", "arv ei langenud üle 3%"]}})
    log("valmis:", len(state), "üksust,", info["mode"])


if __name__ == "__main__":
    main()
