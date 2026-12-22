"""Ajutine kontroll: kettide asukohad pärast ühtlustamist (OpenStreetMap + Overture Maps). Ainult avaandmed; logi on avalik."""
import collections
import sys

sys.path.insert(0, "pipeline")
import build  # noqa: E402
import overture  # noqa: E402

ov = overture.fetch(build.log, None)
pois = build.fetch_pois(None, ov["rows"])
add = collections.defaultdict(list)
for r in pois["rows"]:
    if r[6] == 1:
        add[pois["brands"][r[4]]].append(f"{r[3][:30]} ({r[0]:.3f},{r[1]:.3f}) [{r[5]}]")
print("\n== Overture lisatud kohad ketiti")
for b, xs in sorted(add.items(), key=lambda kv: -len(kv[1])):
    print(f"{b} ({len(xs)}): " + "; ".join(xs[:30]))
cnt = collections.Counter(pois["brands"][r[4]] for r in pois["rows"] if r[4] >= 0)
print("\n== brändid (kõik allikad), 120 suurimat")
print("; ".join(f"{b}={n}" for b, n in cnt.most_common(120)))
