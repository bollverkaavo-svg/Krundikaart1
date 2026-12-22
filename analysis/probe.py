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


def overpass_audit():
    t = time.time()
    st, _, _, raw = get(build.OVERPASS, timeout=420, data=urllib.parse.urlencode({"data": build.OVERPASS_Q}).encode(), headers={"Accept": "*/*"})
    print(f"\n== Overpass: HTTP {st}, {len(raw)//1024} kB, {time.time()-t:.0f} s")
    if st != 200:
        return
    els = json.loads(raw).get("elements", [])
    raw_brand = collections.Counter()
    res = {c: collections.Counter() for c, _ in CHAINS}
    ex = {c: [] for c, _ in CHAINS}
    for e in els:
        tg = e.get("tags") or {}
        b = tg.get("brand") or ""
        if b:
            raw_brand[b] += 1
        txt = " | ".join(x for x in (tg.get("name"), b, tg.get("operator"), tg.get("brand:et")) if x)
        for c, pat in CHAINS:
            if re.search(pat, txt, re.I):
                kind = "brand" if re.search(pat, b, re.I) else "name"
                res[c][kind] += 1
                if kind == "name" and len(ex[c]) < 4:
                    ex[c].append((tg.get("name") or "")[:40] + " [" + (tg.get("shop") or tg.get("amenity") or "") + "]")
                break
    print(f"elemente {len(els)}; brändisildiga {sum(raw_brand.values())}")
    print("\n-- ketid: brändisildiga / ainult nime järgi / näited")
    for c, _ in CHAINS:
        print(f"{c:18s} {res[c]['brand']:4d} {res[c]['name']:4d}  {'; '.join(ex[c])}")
    print("\n-- sagedasemad brändisildid")
    for b, n in raw_brand.most_common(90):
        print(f"{n:4d} {b}")


def overture_probe():
    print("\n== Overture Maps places")
    try:
        import duckdb
    except ImportError:
        print("duckdb puudub"); return
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    try:
        rels = [r[0] for r in con.execute("SELECT DISTINCT regexp_extract(file, 'release/([^/]+)/', 1) FROM glob('s3://overturemaps-us-west-2/release/*/theme=places/type=place/*.parquet')").fetchall()]
        rels.sort(); print("väljalasked:", rels[-4:])
    except Exception as e:  # noqa: BLE001
        print("glob ebaõnnestus:", str(e)[:200]); return
    rel = rels[-1]; t = time.time()
    q = f"""SELECT brand.names.primary b, count(*) n, avg(confidence) c FROM read_parquet('s3://overturemaps-us-west-2/release/{rel}/theme=places/type=place/*.parquet')
            WHERE bbox.xmin > 21.6 AND bbox.xmax < 28.25 AND bbox.ymin > 57.5 AND bbox.ymax < 59.75 GROUP BY 1 ORDER BY 2 DESC LIMIT 70"""
    try:
        rows = con.execute(q).fetchall()
    except Exception as e:  # noqa: BLE001
        print("päring ebaõnnestus:", str(e)[:300]); return
    print(f"päring {time.time()-t:.0f} s")
    for b, n, c in rows:
        print(f"{n:6d} {c or 0:.2f} {b}")


if __name__ == "__main__":
    what = sys.argv[1:] or ["osm", "overture"]
    if "osm" in what: overpass_audit()
    if "overture" in what: overture_probe()
