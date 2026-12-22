"""Padelikeskused ja jõusaalid avaandmetes (OpenStreetMap, Overture Maps). Ühekordne uuring, avalikud andmed."""
import collections
import re
import sys

sys.path.insert(0, "pipeline")
import build  # noqa: E402
import duckdb  # noqa: E402
import overture  # noqa: E402

con = overture._connect()
rel = overture.latest_release(con)
rows = con.execute(f"""
    SELECT names.primary, basic_category, confidence, operating_status, (bbox.ymin + bbox.ymax) / 2, (bbox.xmin + bbox.xmax) / 2
    FROM read_parquet('{overture.BUCKET}/{rel}/theme=places/type=place/*.parquet', hive_partitioning=1)
    WHERE bbox.xmin BETWEEN 21.6 AND 28.25 AND bbox.ymin BETWEEN 57.5 AND 59.75 AND addresses[1].country = 'EE'
      AND (names.primary ILIKE '%padel%' OR basic_category IN ('gym', 'fitness_center', 'fitness_studio', 'sports_club_and_league',
           'sports_and_recreation_venue', 'tennis_court', 'padel_court', 'recreation_center'))
""").fetchall()
print("Overture", rel, "kohti", len(rows))
print("== Overture padel")
for r in rows:
    if "padel" in (r[0] or "").lower():
        print(f"  {r[0]} | {r[1]} | {r[2]:.2f} | {r[3]} | {r[4]:.4f},{r[5]:.4f}")
print("== Overture jõusaalide nimed, mis esinevad vähemalt 2 korda")
cnt = collections.Counter(re.sub(r"\s+\S+$", "", (r[0] or "").strip()).lower() for r in rows if r[1] in ("gym", "fitness_center", "fitness_studio"))
print("; ".join(f"{k}={v}" for k, v in cnt.most_common(60) if v >= 2))
raw = build.overpass("""[out:json][timeout:200];area(id:3600079510)->.ee;
(nwr["sport"~"padel"](area.ee);nwr["leisure"="fitness_centre"](area.ee););out center tags;""")
import json  # noqa: E402
els = json.loads(raw)["elements"]
print("== OSM padel")
for e in els:
    t = e.get("tags", {})
    if "padel" in (t.get("sport") or "").lower():
        c = e.get("center") or e
        print(f"  {t.get('name')} | {t.get('leisure')} | {t.get('sport')} | {c.get('lat'):.4f},{c.get('lon'):.4f}")
cnt = collections.Counter(re.sub(r"\s+\S+$", "", (e.get("tags", {}).get("name") or "").strip()).lower()
                          for e in els if e.get("tags", {}).get("leisure") == "fitness_centre")
print("== OSM jõusaalide nimed (≥2)")
print("; ".join(f"{k}={v}" for k, v in cnt.most_common(60) if v >= 2))
