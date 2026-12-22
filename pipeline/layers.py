"""Lisakihid kinnistute analüüsiks: liiklussagedus (Transpordiameti teeregister) ja hooned (ETAK, Maa- ja Ruumiamet).

Arvutused tehakse L-EST97 meetrites. Hoonete tulemus seotakse geomeetria muutmise ajaga, et muutunud piiriga
üksus ei saaks vana hinnangut (siis jääb see teadmata kuni järgmise hoonete laadimiseni)."""
import json
import math
from urllib.parse import urlencode

import geo
import population

TRAFFIC_WFS = "https://teeregister.mnt.ee/290424/wfs"
TRAFFIC_URL = "https://geoportaal.maaruum.ee/index.php?fatlayerid=liiklussagedus&lang_id=1&page_id=11&plugin_act=getfatlayerid"
ETAK_WFS = "https://gsavalik.envir.ee/geoserver/etak/ows"
ETAK_URL = "https://geoportaal.maaruum.ee/est/ruumiandmed/eesti-topograafia-andmekogu-p79.html"
MAX_D = 500.0      # liiklus: kaugeim arvestatav teelõik, m
CELL_T = 250.0
CELL_B = 200.0


# ---------------- geomeetria abifunktsioonid ----------------
def seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    L = dx * dx + dy * dy
    t = 0.0 if L == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / L))
    ex, ey = x1 + t * dx - px, y1 + t * dy - py
    return math.sqrt(ex * ex + ey * ey)


def _cross(ax, ay, bx, by, cx, cy, dx, dy):
    """Kas lõigud AB ja CD lõikuvad."""
    def o(px, py, qx, qy, rx, ry):
        v = (qx - px) * (ry - py) - (qy - py) * (rx - px)
        return (v > 0) - (v < 0)
    return o(ax, ay, bx, by, cx, cy) * o(ax, ay, bx, by, dx, dy) < 0 and o(cx, cy, dx, dy, ax, ay) * o(cx, cy, dx, dy, bx, by) < 0


def inside(x, y, polys):
    """Paaris-paaritu reegel kõigi rõngaste peale (augud arvestatud)."""
    c = False
    for poly in polys:
        for r in poly:
            n = len(r)
            j = n - 1
            for i in range(n):
                xi, yi = r[i]
                xj, yj = r[j]
                if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                    c = not c
                j = i
    return c


def bbox_of(polys):
    xs = [p[0] for poly in polys for r in poly for p in r]
    ys = [p[1] for poly in polys for r in poly for p in r]
    return min(xs), min(ys), max(xs), max(ys)


def ring_centroid(r):
    a = cx = cy = 0.0
    n = len(r)
    for i in range(n):
        x0, y0 = r[i]
        x1, y1 = r[(i + 1) % n]
        k = x0 * y1 - x1 * y0
        a += k
        cx += (x0 + x1) * k
        cy += (y0 + y1) * k
    if abs(a) < 1e-9:
        return sum(p[0] for p in r) / n, sum(p[1] for p in r) / n, 0.0
    return cx / (3 * a), cy / (3 * a), abs(a) / 2


def _lines(g):
    t = (g or {}).get("type")
    if t == "LineString":
        return [g["coordinates"]]
    if t == "MultiLineString":
        return g["coordinates"]
    return []


def _outer_rings(g):
    t = (g or {}).get("type")
    if t == "Polygon":
        return [g["coordinates"][0]] if g.get("coordinates") else []
    if t == "MultiPolygon":
        return [p[0] for p in g.get("coordinates") or [] if p]
    return []


# ---------------- liiklus ----------------
def fetch_traffic(http, log, page=5000, limit=500000):
    """Kõik liiklussageduse lõigud (positiivse näiduga): [(kal, tee nimi, tee nr, [(x, y), ...]), ...]."""
    out, seen, start = [], set(), 0
    while start < limit:
        q = {"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature", "TYPENAMES": "ms:n_liiklussagedus",
             "COUNT": page, "STARTINDEX": start, "OUTPUTFORMAT": "application/json; subtype=geojson"}
        feats = json.loads(http(TRAFFIC_WFS + "?" + urlencode(q))).get("features") or []
        new = 0
        for f in feats:
            p = f.get("properties") or {}
            key = p.get("oid") or json.dumps(p, sort_keys=True)
            if key in seen:
                continue
            seen.add(key)
            new += 1
            kal = p.get("kal")
            if not isinstance(kal, (int, float)) or kal <= 0:
                continue
            for ln in _lines(f.get("geometry")):
                pts = [(float(c[0]), float(c[1])) for c in ln if len(c) >= 2]
                if len(pts) >= 2:
                    out.append((int(round(kal)), (p.get("tee_nimi") or "").strip(), p.get("tee_number"), pts))
        log("liiklus", start, "+", len(feats), "uusi", new)
        if not feats or not new:
            break
        start += len(feats)
    return out


class TrafficIndex:
    def __init__(self, segs):
        self.segs, self.edges, self.grid = segs, [], {}
        for si, (_, _, _, pts) in enumerate(segs):
            for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
                ei = len(self.edges)
                self.edges.append((x1, y1, x2, y2, si))
                for cx in range(int(min(x1, x2) // CELL_T), int(max(x1, x2) // CELL_T) + 1):
                    for cy in range(int(min(y1, y2) // CELL_T), int(max(y1, y2) // CELL_T) + 1):
                        self.grid.setdefault((cx, cy), []).append(ei)

    def best(self, polys):
        """Tugevaim lähedane liiklusvoog: max(kal × (1 − kaugus / 750)) lõikudest kuni 500 m kaugusel.
        Tagastab (kal, kaugus m, lõigu indeks) või None."""
        x0, y0, x1, y1 = bbox_of(polys)
        cand = set()
        for cx in range(int((x0 - MAX_D) // CELL_T), int((x1 + MAX_D) // CELL_T) + 1):
            for cy in range(int((y0 - MAX_D) // CELL_T), int((y1 + MAX_D) // CELL_T) + 1):
                cand.update(self.grid.get((cx, cy), ()))
        if not cand:
            return None
        verts = [p for poly in polys for r in poly for p in r]
        edges_p = [(r[i], r[(i + 1) % len(r)]) for poly in polys for r in poly for i in range(len(r))]
        dist_seg = {}
        for ei in cand:
            ax, ay, bx, by, si = self.edges[ei]
            # kiire tõkestus: lõigu ümbris on krundi ümbrisest kaugemal kui 500 m
            if min(ax, bx) > x1 + MAX_D or max(ax, bx) < x0 - MAX_D or min(ay, by) > y1 + MAX_D or max(ay, by) < y0 - MAX_D:
                continue
            if inside(ax, ay, polys) or inside(bx, by, polys) or any(_cross(ax, ay, bx, by, p[0], p[1], q[0], q[1]) for p, q in edges_p):
                d = 0.0
            else:
                d = min(seg_dist(px, py, ax, ay, bx, by) for px, py in verts)
                d = min(d, min(seg_dist(ax, ay, p[0], p[1], q[0], q[1]) for p, q in edges_p),
                        min(seg_dist(bx, by, p[0], p[1], q[0], q[1]) for p, q in edges_p))
            if d <= MAX_D and d < dist_seg.get(si, 1e18):
                dist_seg[si] = d
        best = None
        for si, d in dist_seg.items():
            eff = self.segs[si][0] * (1 - d / 750.0)
            if best is None or eff > best[0]:
                best = (eff, self.segs[si][0], d, si)
        return None if best is None else (best[1], best[2], best[3])


def traffic_map(segs, tol=12.0):
    """Kaardikiht: lihtsustatud jooned WGS84 koordinaatides."""
    names, ni, rows = [], {}, []
    for kal, name, num, pts in segs:
        label = name or (f"Tee {num}" if num else "")
        if label not in ni:
            ni[label] = len(names)
            names.append(label)
        sp = geo._dp(pts, tol) if len(pts) > 2 else pts
        flat = []
        for x, y in sp:
            lon, lat = geo.to_wgs(x, y)
            flat += [round(lon, 5), round(lat, 5)]
        rows.append([kal, ni[label], flat])
    return {"names": names, "rows": rows}


# ---------------- hooned ----------------
def fetch_buildings(http, log, on_page, page=10000):
    """Kõik ETAK-i hooned. Lehekaupa võtme järgi (etak_id > viimane), sest suur nihe (startIndex) on teenuses aeglane."""
    last, total, n, k = -1, None, 0, 0
    while True:
        q = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": "etak:e_401_hoone_ka",
             "outputFormat": "application/json", "count": page, "sortBy": "etak_id", "propertyName": "shape,tyyp,etak_id",
             "CQL_FILTER": f"etak_id>{last}"}
        js = json.loads(http(ETAK_WFS + "?" + urlencode(q)))
        feats = js.get("features") or []
        if total is None:
            total = js.get("numberMatched") or js.get("totalFeatures")
        if not feats:
            break
        on_page(feats)
        n += len(feats)
        k += 1
        if k % 10 == 1:
            log("hooned", n, "/", total)
        ids = [(f.get("properties") or {}).get("etak_id") for f in feats]
        ids = [i for i in ids if isinstance(i, (int, float))]
        if not ids or max(ids) <= last:
            break
        last = int(max(ids))
    return n, total


class BuildingIndex:
    """Hoone loetakse kinnistule kuuluvaks, kui hoone keskpunkt on kinnistul. Kui keskpunkt on mujal, kuid vähemalt
    kaks hoone nurka on kinnistul, märgitakse kinnistu osaliselt hoonestatuks."""

    def __init__(self, items):
        self.polys, self.grid, self.stats = {}, {}, {}
        for t, polys in items:
            if not polys:
                continue
            self.polys[t] = polys
            self.stats[t] = [0, 0.0, 0]
            x0, y0, x1, y1 = bbox_of(polys)
            for cx in range(int(x0 // CELL_B), int(x1 // CELL_B) + 1):
                for cy in range(int(y0 // CELL_B), int(y1 // CELL_B) + 1):
                    self.grid.setdefault((cx, cy), []).append(t)

    def add(self, feats):
        for f in feats:
            for r in _outer_rings(f.get("geometry")):
                pts = [(float(c[0]), float(c[1])) for c in r if len(c) >= 2]
                if len(pts) > 1 and pts[0] == pts[-1]:
                    pts = pts[:-1]
                if len(pts) < 3:
                    continue
                cx, cy, area = ring_centroid(pts)
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                cand = set()
                for gx in range(int(min(xs) // CELL_B), int(max(xs) // CELL_B) + 1):
                    for gy in range(int(min(ys) // CELL_B), int(max(ys) // CELL_B) + 1):
                        cand.update(self.grid.get((gx, gy), ()))
                for t in cand:
                    polys = self.polys[t]
                    if inside(cx, cy, polys):
                        s = self.stats[t]
                        s[0] += 1
                        s[1] += area
                    elif sum(1 for x, y in pts if inside(x, y, polys)) >= 2:
                        self.stats[t][2] += 1


# ---------------- kokku ----------------
def update(state, prev, full, http, log, now, fetch=None, min_segments=1000, min_buildings=500000):
    """Tagastab (tulemused tunnuse kaupa, teede nimed, liikluse kaardikiht, kihtide meta, uus kihtide seis)."""
    items = [(t, geo.polygons(state[t]["g"])) for t in sorted(state)]
    polys = {t: [[geo.simplify_ring(r, 1.0) for r in poly] for poly in p] for t, p in items if p}
    prev = prev or {}
    metas, new_state = [], {}

    # liiklus (iga päev; ebaõnnestumisel jääb eelmine kiht)
    traffic, tmap, roads, tmeta = {}, None, [], {"id": "traffic", "name": "Liiklussagedus (aasta keskmine ööpäevas)",
                                                  "source": "Transpordiameti teeregister", "url": TRAFFIC_URL,
                                                  "coverage": "peamiselt riigiteed; kuni 500 m kaugusel olev tugevaim voog"}
    try:
        if fetch is not None and "traffic" not in fetch:
            raise RuntimeError("andmeallikas puudub")
        segs = fetch["traffic"]() if fetch is not None else fetch_traffic(http, log)
        if len(segs) < min_segments:
            raise RuntimeError(f"liiga vähe teelõike ({len(segs)})")
        idx = TrafficIndex(segs)
        for t, p in polys.items():
            b = idx.best(p)
            if b:
                traffic[t] = (b[0], round(b[1]), b[2])
        tmap = traffic_map(segs)
        roads = tmap["names"]
        traffic = {t: (k, d, tmap["rows"][si][1]) for t, (k, d, si) in traffic.items()}
        tmeta.update(status="ok", lastSuccess=now, count=len(segs), matched=len(traffic))
        new_state["traffic"] = {"at": now, "v": traffic, "roads": roads}
        log("liiklus: lõike", len(segs), "kinnistuid ≤500 m", len(traffic))
    except Exception as e:  # noqa: BLE001
        old = prev.get("traffic") or {}
        traffic, roads = {t: tuple(v) for t, v in (old.get("v") or {}).items() if t in state}, old.get("roads") or []
        tmeta.update(status="vana" if old else "puudub", lastSuccess=old.get("at"), error=f"uuendus ebaõnnestus: {e}"[:200])
        new_state["traffic"] = old
        log("liiklus EBAÕNNESTUS:", e)
    metas.append(tmeta)

    # hooned (kord nädalas või kui varasemat tulemust pole)
    bmeta = {"id": "buildings", "name": "Hooned (ETAK)", "source": "Maa- ja Ruumiamet, ETAK", "url": ETAK_URL,
             "coverage": "maapealsed hooned; ehitusjärgus ja uued hooned võivad puududa"}
    old = prev.get("buildings") or {}
    gm = {t: (state[t]["p"].get("geom_muudet") or "") for t in state}
    buildings = {}
    if full or not old.get("v"):
        try:
            bi = BuildingIndex(list(polys.items()))
            if fetch is not None and "buildings" not in fetch:
                raise RuntimeError("andmeallikas puudub")
            n, total = fetch["buildings"](bi.add) if fetch is not None else fetch_buildings(http, log, bi.add)
            if n < min_buildings:
                raise RuntimeError(f"liiga vähe hooneid ({n})")
            buildings = {t: (s[0], round(s[1]), s[2]) for t, s in bi.stats.items()}
            bmeta.update(status="ok", lastSuccess=now, count=n, matched=sum(1 for v in buildings.values() if v[0] or v[2]))
            new_state["buildings"] = {"at": now, "v": buildings, "gm": {t: gm[t] for t in buildings}}
            log("hooned:", n, "hoonestatud kinnistuid", bmeta["matched"])
        except Exception as e:  # noqa: BLE001
            bmeta.update(error=f"uuendus ebaõnnestus: {e}"[:200])
            log("hooned EBAÕNNESTUS:", e)
    if not buildings and old.get("v"):
        ogm = old.get("gm") or {}
        buildings = {t: tuple(v) for t, v in old["v"].items() if t in state and ogm.get(t) == gm.get(t)}
        bmeta.setdefault("status", "ok" if "error" not in bmeta else "vana")
        bmeta.setdefault("lastSuccess", old.get("at"))
        bmeta.setdefault("count", None)
        new_state["buildings"] = {"at": old.get("at"), "v": {t: list(v) for t, v in buildings.items()}, "gm": {t: gm[t] for t in buildings}}
    bmeta.setdefault("status", "puudub")
    metas.append(bmeta)

    # elanikud (ruutkaart kord kuus või täislaadimisel; raadiuste summad arvutatakse iga kord uuesti)
    pmeta = {"id": "population", "name": "Elanikud (rahvastiku ruutkaart 1 km)", "source": "Statistikaamet", "url": population.PAGE,
             "coverage": "elanike arv 2, 5 ja 15 km raadiuses kinnistu keskpunktist; ruudu sees eeldatakse ühtlast asustust"}
    oldp = prev.get("population") or {}
    grid = None
    if full or not oldp.get("cells") or _age_days(oldp.get("at"), now) > 27:
        try:
            if fetch is not None and "population" not in fetch:
                raise RuntimeError("andmeallikas puudub")
            grid = fetch["population"]() if fetch is not None else population.fetch(http, log)
            if len(grid["cells"]) < (1 if fetch is not None else 5000):
                raise RuntimeError(f"liiga vähe asustatud ruute ({len(grid['cells'])})")
            new_state["population"] = {"at": now, **grid}
            pmeta.update(status="ok", lastSuccess=now)
        except Exception as e:  # noqa: BLE001
            grid = None
            pmeta["error"] = f"uuendus ebaõnnestus: {e}"[:200]
            log("rahvastik EBAÕNNESTUS:", e)
    if grid is None and oldp.get("cells"):
        grid = oldp
        new_state["population"] = oldp
        pmeta.setdefault("status", "ok" if "error" not in pmeta else "vana")
        pmeta.setdefault("lastSuccess", oldp.get("at"))
    pop = {}
    if grid:
        idx = population.Index(grid["cells"])
        for t, p in polys.items():
            cx, cy = geo.centroid(p)
            pop[t] = idx.around(cx, cy)
        pmeta.update(count=sum(c[2] for c in grid["cells"]), date=grid.get("date"))
        if grid.get("date"):
            pmeta["coverage"] = "seis " + ".".join(reversed(str(grid["date"]).split("-"))) + "; " + pmeta["coverage"]
        log("rahvastik: kinnistuid", len(pop))
    pmeta.setdefault("status", "puudub")
    metas.append(pmeta)
    return {"traffic": traffic, "roads": roads, "buildings": buildings, "population": pop}, tmap, metas, new_state


def _age_days(at, now):
    """Päevi kahe ISO-aja vahel; loetamatu aeg loetakse värskeks (testid kasutavad sümboolseid aegu)."""
    import datetime as _dt
    try:
        a, b = _dt.datetime.fromisoformat(str(at)), _dt.datetime.fromisoformat(str(now))
        return (b - a).total_seconds() / 86400
    except (TypeError, ValueError):
        return 0
