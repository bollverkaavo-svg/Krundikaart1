"""All the Places (avaandmed, CC0): millised ketid on Eesti kohta olemas. Ühekordne uuring.

Kasutus: python analysis/atp_probe.py VÄLJUNDKAUST
"""
import csv
import json
import os
import sys
import urllib.request

import duckdb

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
req = urllib.request.Request("https://data.alltheplaces.xyz/runs/latest.json", headers={"User-Agent": "KrundikaartBot/1.0"})
latest = json.load(urllib.request.urlopen(req, timeout=60))
print("All the Places:", latest.get("run_id"), latest.get("parquet_url"), flush=True)
con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs;")
rows = con.execute(f"""
    SELECT map_extract(dataset_attributes, '@spider')[1] AS spider,
           map_extract(properties, 'brand')[1] AS brand,
           map_extract(properties, 'name')[1] AS name,
           map_extract(properties, 'addr:country')[1] AS country,
           map_extract(properties, 'addr:city')[1] AS city,
           map_extract(properties, 'addr:street_address')[1] AS street,
           map_extract(properties, 'addr:full')[1] AS full_addr,
           bbox.ymin AS lat, bbox.xmin AS lon
    FROM read_parquet('{latest["parquet_url"]}')
    WHERE bbox.xmin BETWEEN 21.6 AND 28.25 AND bbox.ymin BETWEEN 57.5 AND 59.75
""").fetchall()
with open(os.path.join(out, "atp_ee.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["spider", "brand", "name", "country", "city", "street", "full", "lat", "lon"])
    w.writerows(rows)
cnt = {}
for r in rows:
    if r[3] in (None, "", "EE"):
        k = (r[0], r[1])
        cnt[k] = cnt.get(k, 0) + 1
print(f"Eesti piirkonnas {len(rows)} kohta, ämblikke {len({r[0] for r in rows})}")
for (sp, b), n in sorted(cnt.items(), key=lambda kv: -kv[1]):
    print(f"  {n:5d}  {sp}  [{b}]")
json.dump(latest, open(os.path.join(out, "latest.json"), "w"))
