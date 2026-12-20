"""Geomeetria ja L-EST97 (EPSG:3301) teisendused puhtas Pythonis.

L-EST97: Lamberti koonusprojektsioon, GRS80, lat_1=59°20', lat_2=58°,
lat_0=57.51755393055556, lon_0=24, x_0=500000, y_0=6375000.
ETRS89 ja WGS84 erinevus jääb siin alla meetri ega mõjuta kaarti.
"""
import math

A = 6378137.0
F_INV = 298.257222101
E2 = (2 - 1 / F_INV) / F_INV
E = math.sqrt(E2)
LAT1, LAT2, LAT0, LON0 = map(math.radians, (59 + 1 / 3, 58.0, 57.51755393055556, 24.0))
X0, Y0 = 500000.0, 6375000.0


def _m(p):
    return math.cos(p) / math.sqrt(1 - E2 * math.sin(p) ** 2)


def _t(p):
    s = math.sin(p)
    return math.tan(math.pi / 4 - p / 2) / ((1 - E * s) / (1 + E * s)) ** (E / 2)


N = (math.log(_m(LAT1)) - math.log(_m(LAT2))) / (math.log(_t(LAT1)) - math.log(_t(LAT2)))
FF = _m(LAT1) / (N * _t(LAT1) ** N)
RHO0 = A * FF * _t(LAT0) ** N


def to_lest(lon, lat):
    """WGS84 kraadid -> L-EST97 meetrid (x idasuund, y põhjasuund)."""
    p, l = math.radians(lat), math.radians(lon)
    rho = A * FF * _t(p) ** N
    th = N * (l - LON0)
    return X0 + rho * math.sin(th), Y0 + RHO0 - rho * math.cos(th)


def to_wgs(x, y):
    """L-EST97 meetrid -> (lon, lat) kraadides."""
    dx, dy = x - X0, RHO0 - (y - Y0)
    rho = math.copysign(math.hypot(dx, dy), N)
    t = (rho / (A * FF)) ** (1 / N)
    th = math.atan2(dx, dy)
    lon = th / N + LON0
    p = math.pi / 2 - 2 * math.atan(t)
    for _ in range(15):
        s = math.sin(p)
        p2 = math.pi / 2 - 2 * math.atan(t * ((1 - E * s) / (1 + E * s)) ** (E / 2))
        if abs(p2 - p) < 1e-12:
            p = p2
            break
        p = p2
    return math.degrees(lon), math.degrees(p)


# ---------- polügoonid (rõngad on [[x, y], ...], esimene = viimane) ----------

def polygons(geom):
    """GeoJSON Polygon/MultiPolygon -> list polügoonidest, igaüks list rõngastest."""
    if not geom:
        return []
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return list(geom["coordinates"])
    return []


def ring_area(r):
    s = 0.0
    for i in range(len(r) - 1):
        s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
    return s / 2


def ring_len(r):
    return sum(math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]) for i in range(len(r) - 1))


def area(polys):
    return sum(abs(ring_area(p[0])) - sum(abs(ring_area(h)) for h in p[1:]) for p in polys)


def perimeter(polys):
    return sum(ring_len(r) for p in polys for r in p)


def centroid(polys):
    """Pindalaga kaalutud raskuskese välisrõngastest (augud lahutatud)."""
    sx = sy = sa = 0.0
    for p in polys:
        for k, r in enumerate(p):
            a = ring_area(r)
            if a == 0:
                continue
            cx = cy = 0.0
            for i in range(len(r) - 1):
                f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
                cx += (r[i][0] + r[i + 1][0]) * f
                cy += (r[i][1] + r[i + 1][1]) * f
            cx /= 6 * a
            cy /= 6 * a
            w = abs(a) * (1 if k == 0 else -1)
            sx += cx * w
            sy += cy * w
            sa += w
    if sa <= 0:
        pts = [pt for p in polys for pt in p[0]]
        return (sum(q[0] for q in pts) / len(pts), sum(q[1] for q in pts) / len(pts)) if pts else (0.0, 0.0)
    return sx / sa, sy / sa


def hull(points):
    pts = sorted(set((p[0], p[1]) for p in points))
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def min_rect(points):
    """Väikseim pööratud ümbritsev ristkülik: (pindala, lühem külg, pikem külg)."""
    h = hull(points)
    if len(h) < 3:
        return 0.0, 0.0, 0.0
    best = None
    for i in range(len(h)):
        x1, y1 = h[i]
        x2, y2 = h[(i + 1) % len(h)]
        L = math.hypot(x2 - x1, y2 - y1)
        if L == 0:
            continue
        ux, uy = (x2 - x1) / L, (y2 - y1) / L
        us = [(p[0] - x1) * ux + (p[1] - y1) * uy for p in h]
        vs = [-(p[0] - x1) * uy + (p[1] - y1) * ux for p in h]
        w, d = max(us) - min(us), max(vs) - min(vs)
        if best is None or w * d < best[0]:
            best = (w * d, min(w, d), max(w, d))
    return best or (0.0, 0.0, 0.0)


def shape_metrics(polys):
    """Kuju näitajad: Polsby-Popper 0-1, täituvus ristkülikus 0-1, lühem külg m."""
    a, p = area(polys), perimeter(polys)
    ra, short, _ = min_rect([pt for poly in polys for pt in poly[0]])
    pp = 4 * math.pi * a / (p * p) if p > 0 else 0.0
    rect = a / ra if ra > 0 else 0.0
    return round(min(pp, 1.0), 3), round(min(rect, 1.0), 3), round(short, 1)


def _dp(pts, tol):
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy)
    best_d, best_i = -1.0, 0
    for i in range(1, len(pts) - 1):
        x, y = pts[i]
        d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / L if L > 0 else math.hypot(x - x1, y - y1)
        if d > best_d:
            best_d, best_i = d, i
    if best_d <= tol:
        return [pts[0], pts[-1]]
    return _dp(pts[: best_i + 1], tol)[:-1] + _dp(pts[best_i:], tol)


def simplify_ring(r, tol):
    """Douglas-Peucker suletud rõngale; säilitab vähemalt kolmnurga."""
    if len(r) <= 5 or tol <= 0:
        return r
    far = max(range(len(r) - 1), key=lambda i: (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2)
    out = _dp(r[: far + 1], tol)[:-1] + _dp(r[far:], tol)
    return out if len(out) >= 4 else r


def shared_vertex_neighbours(items, nd=1):
    """Naabrid ühiste tippude järgi (vähemalt 2 ühist tippu = ühine piirilõik).
    items: list (id, polys). Tagastab dict id -> set(id)."""
    owner = {}
    for pid, polys in items:
        seen = set()
        for p in polys:
            for r in p:
                for x, y in r:
                    k = (round(x, nd), round(y, nd))
                    if k in seen:
                        continue
                    seen.add(k)
                    owner.setdefault(k, []).append(pid)
    pair = {}
    for ids in owner.values():
        if 1 < len(ids) < 12:
            for i in range(len(ids)):
                for j in range(i + 1, len(ids)):
                    a, b = (ids[i], ids[j]) if ids[i] < ids[j] else (ids[j], ids[i])
                    pair[(a, b)] = pair.get((a, b), 0) + 1
    nb = {pid: set() for pid, _ in items}
    for (a, b), c in pair.items():
        if c >= 2:
            nb[a].add(b)
            nb[b].add(a)
    return nb


def groups(ids, nb):
    """Ühendatud naabrite grupid: dict id -> grupi number."""
    g, n = {}, 0
    for i in ids:
        if i in g:
            continue
        stack = [i]
        g[i] = n
        while stack:
            c = stack.pop()
            for o in nb.get(c, ()):
                if o not in g:
                    g[o] = n
                    stack.append(o)
        n += 1
    return g
