"""Ajutine kontroll: kui täielikud on kettide asukohad OpenStreetMapis ja Overture Mapsi avaandmetes.
Kasutab ainult avaandmeid; logi on avalik."""
import json, re, sys, time, urllib.request, urllib.parse, urllib.error, collections

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
sys.path.insert(0, "pipeline")
import build  # noqa: E402


def get(url, timeout=40, data=None, headers=None):
    h = {"User-Agent": UA, "Accept-Language": "et,en;q=0.8", "Accept": "text/html,application/json;q=0.9,*/*;q=0.8"}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.geturl(), r.headers.get("content-type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, url, e.headers.get("content-type", "") if e.headers else "", e.read() if hasattr(e, "read") else b""
    except Exception as e:  # noqa: BLE001
        return -1, url, str(e)[:120], b""


CHAINS = [  # nimi, kategooria, muster (nimi/bränd/operaator)
    ("Lidl", r"\blidl\b"), ("Maxima", r"\bmaxima\b"), ("Rimi", r"\brimi\b"), ("Selver", r"\bselver\b"), ("Prisma", r"\bprisma\b"),
    ("Coop", r"\bcoop\b|\bkonsum\b|maksimarket"), ("Grossi", r"\bgrossi\b"), ("Meie toidukaubad", r"meie toidukaubad"),
    ("Circle K", r"circle\s*k\b"), ("Neste", r"\bneste\b"), ("Alexela", r"alexela"), ("Olerex", r"olerex"), ("Terminal", r"\bterminal\b"),
    ("Jetoil", r"jetoil"), ("Hesburger", r"hesburger"), ("McDonald's", r"mc\s*donald"), ("KFC", r"\bkfc\b"), ("Burger King", r"burger\s*king"),
    ("Apotheka", r"apotheka"), ("Benu", r"\bbenu\b"), ("Südameapteek", r"s[üu]dameapteek"), ("Euroapteek", r"euroapteek"),
    ("Pepco", r"\bpepco\b"), ("Sinsay", r"sinsay"), ("JYSK", r"\bjysk\b"), ("Euronics", r"euronics"), ("Bauhof", r"bauhof"),
    ("K-Rauta", r"k-?rauta"), ("Ehituse ABC", r"ehituse\s*abc"), ("Espak", r"\bespak\b"), ("Decora", r"\bdecora\b"),
    ("Stokker", r"stokker"), ("Sportland", r"sportland"), ("Swedbank", r"swedbank"), ("Takko", r"\btakko\b"),
]


def chain_of(txt):
    for c, pat in CHAINS:
        if re.search(pat, txt or "", re.I):
            return c
    return None


def dist(a, b, c, d):
    import math
    kx = 111320 * math.cos(math.radians((a + c) / 2))
    return math.hypot((a - c) * 111320, (b - d) * kx)


def grid(points):
    g = collections.defaultdict(list)
    for p in points:
        g[(int(p[0] / 0.01), int(p[1] / 0.02))].append(p)
    return g


def near(g, lat, lon, r):
    best = 1e9
    gy, gx = int(lat / 0.01), int(lon / 0.02)
    for y in (gy - 1, gy, gy + 1):
        for x in (gx - 1, gx, gx + 1):
            for p in g.get((y, x), ()):
                best = min(best, dist(lat, lon, p[0], p[1]))
    return best


KINDS = collections.defaultdict(collections.Counter)


def osm_chains():
    t = time.time()
    raw = None
    for ep in (build.OVERPASS, "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"):
        try:
            raw = build.http(ep, data=urllib.parse.urlencode({"data": build.OVERPASS_Q}).encode(), timeout=420)
            print("Overpass:", ep); break
        except Exception as e:  # noqa: BLE001
            print("Overpass ebaõnnestus:", ep, str(e)[:100])
    els = json.loads(raw).get("elements", [])
    print(f"\n== Overpass: {len(els)} elementi, {time.time()-t:.0f} s")
    pts = collections.defaultdict(list); bycnt = collections.Counter(); ex = collections.defaultdict(list); raw_brand = collections.Counter()
    for e in els:
        tg = e.get("tags") or {}
        lat = e.get("lat", (e.get("center") or {}).get("lat")); lon = e.get("lon", (e.get("center") or {}).get("lon"))
        if lat is None:
            continue
        b = tg.get("brand") or ""
        if b:
            raw_brand[b] += 1
        txt = " | ".join(x for x in (tg.get("name"), b, tg.get("operator"), tg.get("brand:et")) if x)
        c = chain_of(txt)
        if not c:
            continue
        kind = "brand" if chain_of(b) == c else "name"
        bycnt[(c, kind)] += 1
        KINDS[c][tg.get("shop") or tg.get("amenity") or tg.get("leisure") or "?"] += 1
        if kind == "name" and len(ex[c]) < 3:
            ex[c].append((tg.get("name") or "")[:34] + "[" + (tg.get("shop") or tg.get("amenity") or "") + "]")
        g = grid(pts[c])
        if near(g, lat, lon, 60) > 60:
            pts[c].append((lat, lon))
    return pts, bycnt, ex, raw_brand


def overture_places():
    import duckdb
    con = duckdb.connect(); con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    rels = sorted(r[0] for r in con.execute("SELECT DISTINCT regexp_extract(file, 'release/([^/]+)/', 1) FROM glob('s3://overturemaps-us-west-2/release/*/theme=places/type=place/*.parquet')").fetchall())
    rel = rels[-1]
    src = f"read_parquet('s3://overturemaps-us-west-2/release/{rel}/theme=places/type=place/*.parquet')"
    cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM {src} LIMIT 0").fetchall()]
    print(f"\n== Overture {rel}; veerud: {', '.join(cols)}")
    st = "operating_status" if "operating_status" in cols else "NULL"
    q = f"""SELECT names.primary, brand.names.primary, basic_category, confidence, addresses[1].freeform, addresses[1].locality, addresses[1].country,
            {st}, ST_Y(geometry), ST_X(geometry) FROM {src}
            WHERE bbox.xmin > 21.6 AND bbox.xmax < 28.25 AND bbox.ymin > 57.5 AND bbox.ymax < 59.75"""
    con.execute("INSTALL spatial; LOAD spatial;")
    rows = con.execute(q).fetchall()
    rows = [r for r in rows if (r[6] or "EE") == "EE"]
    print(f"kohti Eestis {len(rows)}; staatus: {collections.Counter(r[7] for r in rows).most_common(5)}")
    return rows


def audit():
    pts, bycnt, ex, raw_brand = osm_chains()
    ov = overture_places()
    ovc = collections.defaultdict(list)
    for r in ov:
        c = chain_of(" | ".join(x for x in (r[0], r[1]) if x))
        if c and (r[3] or 0) >= 0.5 and r[7] not in ("permanently_closed", "temporarily_closed"):
            ovc[c].append(r)
    print("\nkett               OSM-bränd OSM-nimi OSM-kokku | Overture | ainult Overture (näited)")
    for c, _ in CHAINS:
        g = grid(pts[c]); only = []
        og = grid([])
        for r in ovc[c]:
            if near(g, r[8], r[9], 150) > 150 and near(og, r[8], r[9], 80) > 80:
                only.append(r); og = grid([(x[8], x[9]) for x in only])
        exs = "; ".join(f"{(r[0] or '')[:26]}/{(r[5] or '')[:12]}/{r[3]:.2f}" for r in only[:3])
        print(f"{c:18s} {bycnt[(c,'brand')]:8d} {bycnt[(c,'name')]:8d} {len(pts[c]):9d} | {len(ovc[c]):8d} | {len(only):3d} {exs}")
    print("\nliigid: OSM | Overture basic_category")
    for c, _ in CHAINS:
        oc = collections.Counter(r[2] for r in ovc[c])
        print(f"  {c}: {dict(KINDS[c].most_common(6))} | {dict(oc.most_common(8))}")
    print("\nOSM nime järgi leitud näited: ")
    for c, _ in CHAINS:
        if ex[c]:
            print(f"  {c}: {'; '.join(ex[c])}")
    print("\n-- OSM sagedasemad brändisildid")
    print("; ".join(f"{b}={n}" for b, n in raw_brand.most_common(120)))


if __name__ == "__main__":
    audit()
