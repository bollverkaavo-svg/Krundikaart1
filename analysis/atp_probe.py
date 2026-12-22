"""All the Places (avaandmed, CC0): Eesti kohad teadaolevatest ämblikest. Ühekordne uuring.

Kasutus: python analysis/atp_probe.py VÄLJUNDKAUST
"""
import json
import os
import sys
import urllib.request

UA = {"User-Agent": "KrundikaartBot/1.0 (+https://github.com/bollverkaavo-svg/krundikaart1)"}
SPIDERS = ["lidl", "hesburger", "pepco", "sinsay", "jysk", "ikea", "takko_fashion", "mcdonalds_ee", "burger_king_ee_lt_lv",
           "subway", "specsavers", "swedbank_ee_lt_lv", "seb_ee_lt_lv", "citadele_ee_lt_lv", "luminor_ee", "hm", "newyorker",
           "bauhaus_nordics", "neste_fi", "circle_k", "anytime_fitness", "omniva"]
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
latest = json.load(urllib.request.urlopen(urllib.request.Request("https://data.alltheplaces.xyz/runs/latest.json", headers=UA), timeout=60))
run = latest["run_id"]
base = latest["output_url"].rsplit("/", 1)[0] + "/output/"
print("All the Places:", run, base, flush=True)
for sp in SPIDERS:
    try:
        raw = urllib.request.urlopen(urllib.request.Request(base + sp + ".geojson", headers=UA), timeout=180).read()
        fc = json.loads(raw)
    except Exception as e:  # noqa: BLE001
        print(f"  {sp}: VIGA {str(e)[:120]}", flush=True)
        continue
    ee = []
    for f in fc.get("features", []):
        g = f.get("geometry") or {}
        p = f.get("properties") or {}
        if g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        cc = (p.get("addr:country") or "").upper()
        if cc == "EE" or (not cc and 21.6 <= lon <= 28.25 and 57.5 <= lat <= 59.75):
            ee.append(f)
    json.dump({"type": "FeatureCollection", "features": ee}, open(os.path.join(out, sp + ".geojson"), "w"), ensure_ascii=False)
    names = {}
    for f in ee:
        b = f["properties"].get("brand") or f["properties"].get("name")
        names[b] = names.get(b, 0) + 1
    print(f"  {sp}: kokku {len(fc.get('features', []))}, Eestis {len(ee)}  {names}", flush=True)
json.dump(latest, open(os.path.join(out, "latest.json"), "w"))
