"""Ajutine kontroll: kettide asukohad pärast ühtlustamist (OpenStreetMap + Overture Maps). Ainult avaandmed; logi on avalik.

Kasutus: python analysis/probe.py [Kett1,Kett2,...]  — ilma argumendita prindib kokkuvõtte, ketinimedega iga koha eraldi.
"""
import collections
import sys

sys.path.insert(0, "pipeline")
import build  # noqa: E402
import chains  # noqa: E402
import overture  # noqa: E402

if sys.argv[1:2] == ["pop"]:  # Statistikaameti rahvastiku ruutkaardi (1 km) failide kuju
    import io
    import struct
    import urllib.request
    import zipfile
    for u in sys.argv[2:] or ["https://www.stat.ee/sites/default/files/2025-10/2025_3301_0.zip",
                              "https://www.stat.ee/sites/default/files/2025-03/2024_3301.zip"]:
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "KrundikaartBot/1.0 (+https://github.com/bollverkaavo-svg/krundikaart1)"})
            with urllib.request.urlopen(req, timeout=180) as r:
                b = r.read()
                print(u, r.status, r.headers.get("Content-Type"), len(b))
        except Exception as e:  # noqa: BLE001
            print(u, "VIGA", e)
            continue
        z = zipfile.ZipFile(io.BytesIO(b))
        for i in z.infolist():
            print("  ", i.filename, i.file_size)
        for i in z.infolist():
            n = i.filename.lower()
            if n.endswith(".csv"):
                t = z.read(i).decode("utf-8-sig", "replace").splitlines()
                print("CSV", i.filename, len(t), "rida")
                print("\n".join(t[:6]))
            elif n.endswith(".prj"):
                print("PRJ", z.read(i)[:300])
            elif n.endswith(".dbf"):
                d = z.read(i)
                nrec, hlen, rlen = struct.unpack("<IHH", d[4:12])
                fields, p = [], 32
                while d[p] != 0x0D:
                    fields.append((d[p:p + 11].split(b"\0")[0].decode(), chr(d[p + 11]), d[p + 16]))
                    p += 32
                print("DBF", i.filename, nrec, "kirjet", fields)
                for k in range(3):
                    rec = d[hlen + k * rlen:hlen + (k + 1) * rlen]
                    print("   ", rec[:200])
    sys.exit(0)

if sys.argv[1:2] == ["official"]:  # kettide lehtede kontroll: mida tavaline päring tagastab
    import re
    import official
    w = official.Web(print)
    for u, pats in [("https://www.maxima.ee/kauplused", ["data-lat=", "data-status", "data-address"]),
                    ("https://www.selver.ee/kauplused", ["latitude", "__INITIAL_STATE__", "Arsenali", "storelocator", "Erika tn 14"]),
                    ("https://www.euronics.ee/kauplused", ["data-lat=", "data-name", "maps-list"])]:
        try:
            h = w.get(u)
        except Exception as e:  # noqa: BLE001
            print(u, "VIGA", e)
            continue
        print(u, len(h), {p: h.count(p) for p in pats})
        for p in pats[:1] + (["Erika tn 14", "Arsenali"] if "selver" in u else []):
            i = h.find(p)
            if i >= 0:
                print("   ", re.sub(r"\s+", " ", h[max(0, i - 300):i + 400]))
        if not any(h.count(p) for p in pats):
            print("   ALGUS:", re.sub(r"\s+", " ", h[:600]))
    sys.exit(0)

want = [w.strip() for w in " ".join(sys.argv[1:]).split(",") if w.strip()]
ov = overture.fetch(build.log, None)
pois = build.fetch_pois(None, ov["rows"])
by = collections.defaultdict(list)
for r in pois["rows"]:
    if r[4] >= 0:
        by[pois["brands"][r[4]]].append(r)

if want:
    for b in want:
        rows = sorted(by.get(b, []), key=lambda r: (-r[0], r[1]))
        print(f"\n== {b}: {len(rows)} kohta (Overture {sum(r[6] for r in rows)})")
        for r in rows:
            others = [chains.dist(r[0], r[1], q[0], q[1]) for q in rows if q is not r]
            osm = [chains.dist(r[0], r[1], q[0], q[1]) for q in rows if q is not r and q[6] == 0]
            near = f"lähim sama kett {min(others):.0f} m" if others else ""
            near_osm = f", lähim OSM {min(osm):.0f} m" if r[6] == 1 and osm else ""
            print(f"  {'OV ' if r[6] else 'OSM'} {r[0]:.4f},{r[1]:.4f} {r[5]:<12} {r[3][:34]:<34} {near}{near_osm}")
    sys.exit(0)

add = collections.defaultdict(list)
for b, rows in by.items():
    for r in rows:
        if r[6] == 1:
            add[b].append(f"{r[3][:30]} ({r[0]:.3f},{r[1]:.3f}) [{r[5]}]")
print("\n== Overture lisatud kohad ketiti")
for b, xs in sorted(add.items(), key=lambda kv: -len(kv[1])):
    print(f"{b} ({len(xs)}): " + "; ".join(xs[:30]))
print("\n== brändid (kõik allikad), 120 suurimat")
print("; ".join(f"{b}={len(rows)}" for b, rows in sorted(by.items(), key=lambda kv: -len(kv[1]))[:120]))
