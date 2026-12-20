import copy
import gzip
import json
import math
import os
import shutil
import sys
import tempfile
import unittest


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import build  # noqa: E402
import geo  # noqa: E402

# Väljavahi tee 4 täpselt nii, nagu ametlik WFS selle 20.12.2026 tagastas
VALJAVAHI = {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[[632776.65, 6582678.99], [632865.53, 6582656.38], [632891.68, 6582759.17], [632805.26, 6582780.83], [632791.99, 6582736.13], [632776.65, 6582678.99]]]},
             "properties": {"tunnus": "66201:001:0582", "hkood": "8525", "mk_nimi": "Lääne-Viru maakond", "ov_nimi": "Rakvere vald", "ay_nimi": "Tõrremäe küla", "l_aadress": "Väljavahi tee 4", "registr": "2011-10-03Z", "muudet": "2026-10-26Z", "maks_hind": 58813, "siht1": "ARIMAA", "siht2": None, "siht3": None, "so_prts1": 100, "so_prts2": None, "so_prts3": None, "pindala": 9610, "kinnistu": "5303131", "omvorm": "Eraomand", "kolvik_muudet": "2024-04-15T11:34:52.045Z", "geom_muudet": "2024-04-05Z"}}


def square(t, x, y, s=100, **p):
    props = {"tunnus": t, "l_aadress": t, "mk_nimi": "Testi maakond", "ov_nimi": "Testi vald", "ay_nimi": "Testi küla",
             "siht1": "TOOTMISMAA", "so_prts1": 60, "siht2": "TRANSPORDIMAA", "so_prts2": 40, "pindala": s * s,
             "omvorm": "Eraomand", "muudet": "2025-01-01Z", "geom_muudet": "2025-01-01Z", "kolvik_muudet": None}
    props.update(p)
    ring = [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]}, "properties": props}


def fixture():
    # A ja B jagavad külge, C puudutab B-d ainult nurgaga, V on päris kinnistu
    return [VALJAVAHI, square("11111:111:0001", 600000, 6500000), square("11111:111:0002", 600100, 6500000),
            square("11111:111:0003", 600200, 6500100)]


def fake_fetch(feats, official=None):
    feats = copy.deepcopy(feats)

    def by_ids(ids):
        return [f for f in feats if f["properties"]["tunnus"] in set(ids)]

    def features(cql, props=None, page=5000, limit=None):
        if props:
            return [{"type": "Feature", "geometry": None, "properties": {k: f["properties"].get(k) for k in props}} for f in feats]
        return copy.deepcopy(feats)
    return {"hits": lambda cql=None: len(feats) if official is None or cql is None else official,
            "features": features, "by_ids": by_ids}, feats


class GeoTest(unittest.TestCase):
    def test_origin(self):
        x, y = geo.to_lest(24.0, 57.51755393055556)
        self.assertAlmostEqual(x, 500000, places=3)
        self.assertAlmostEqual(y, 6375000, places=3)

    def test_round_trip(self):
        for lon, lat in [(21.8, 57.5), (24.75, 59.43), (28.2, 59.4), (26.33, 59.36)]:
            x, y = geo.to_lest(lon, lat)
            lo, la = geo.to_wgs(x, y)
            self.assertAlmostEqual(lo, lon, places=9)
            self.assertAlmostEqual(la, lat, places=9)

    def test_valjavahi_location_and_area(self):
        polys = geo.polygons(VALJAVAHI["geometry"])
        lon, lat = geo.to_wgs(*geo.centroid(polys))
        # olemasoleva Krundikaardi Google Mapsi link: 59.361582, 26.336098
        self.assertLess(abs(lat - 59.361582), 0.0002)
        self.assertLess(abs(lon - 26.336098), 0.0003)
        self.assertLess(abs(geo.area(polys) - 9610) / 9610, 0.01)
        pp, rect, short = geo.shape_metrics(polys)
        self.assertTrue(0.6 < pp <= 1 and 0.8 < rect <= 1 and 80 < short < 110, (pp, rect, short))

    def test_square_metrics(self):
        polys = geo.polygons(square("x", 0, 0)["geometry"])
        pp, rect, short = geo.shape_metrics(polys)
        self.assertAlmostEqual(pp, round(math.pi / 4, 3))
        self.assertEqual(rect, 1.0)
        self.assertEqual(short, 100.0)

    def test_simplify_keeps_closed_ring(self):
        r = [[0, 0], [50, 0.1], [100, 0], [100, 100], [50, 100.2], [0, 100], [0, 0]]
        s = geo.simplify_ring(r, 0.5)
        self.assertEqual(s[0], s[-1])
        self.assertEqual(len(s), 5)

    def test_neighbours_and_groups(self):
        items = [(f["properties"]["tunnus"], geo.polygons(f["geometry"])) for f in fixture()]
        nb = geo.shared_vertex_neighbours(items)
        self.assertEqual(nb["11111:111:0001"], {"11111:111:0002"})
        self.assertNotIn("11111:111:0003", nb["11111:111:0002"])  # ainult nurk
        g = geo.groups([t for t, _ in items], nb)
        self.assertEqual(g["11111:111:0001"], g["11111:111:0002"])
        self.assertNotEqual(g["11111:111:0002"], g["11111:111:0003"])


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_build(self, out, fetch, prev=None, extra=()):
        pois = json.dumps({"elements": [
            {"type": "node", "lat": 59.3620, "lon": 26.3347, "tags": {"name": "Olerex", "brand": "Olerex", "amenity": "fuel"}},
            {"type": "way", "center": {"lat": 59.36, "lon": 26.34}, "tags": {"name": "Rimi", "brand": "Rimi", "shop": "supermarket"}},
            {"type": "node", "lat": 59.0, "lon": 25.0, "tags": {"shop": "bakery"}}]}).encode()
        args = ["--out", out, "--full-day", "-1"] + (["--prev-url", prev] if prev else []) + list(extra)
        build.main(args, fetch=fetch, pois_raw=pois)
        with open(os.path.join(out, "data", "parcels.json"), encoding="utf-8") as fh:
            return json.load(fh)

    def test_full_then_incremental(self):
        fetch, feats = fake_fetch(fixture())
        out1 = os.path.join(self.dir, "a")
        data = self.run_build(out1, fetch)
        self.assertEqual(len(data["rows"]), 4)
        row = {r[0]: r for r in data["rows"]}["66201:001:0582"]
        c = {k: i for i, k in enumerate(data["cols"])}
        self.assertEqual(row[c["aadress"]], "Väljavahi tee 4")
        self.assertEqual(data["ay"][row[c["ay"]]], "Tõrremäe küla")
        self.assertEqual((row[c["ari"]], row[c["tootmis"]]), (100, 0))
        self.assertEqual(row[c["maksustamishind"]], 58813)
        b = {r[0]: r for r in data["rows"]}["11111:111:0001"]
        self.assertEqual(b[c["muud"]], "Transpordimaa 40%")
        self.assertEqual(b[c["grupiArv"]], 2)
        self.assertEqual(b[c["grupiPindala"]], 20000)
        meta = load(os.path.join(out1, "data", "meta.json"))
        cad = meta["layers"][0]
        self.assertEqual((cad["count"], cad["official"], cad["status"]), (4, 4, "ok"))
        self.assertEqual(meta["layers"][2]["count"], 2)  # nimeta pagarikoda jäeti välja
        with gzip.open(os.path.join(out1, "data", "state", "cadastre.json.gz")) as fh:
            self.assertEqual(len(json.load(fh)["features"]), 4)
        # teine käik: üks üksus muutus, üks kustus, üks lisandus
        feats2 = fixture()
        feats2[1]["properties"]["muudet"] = "2026-12-19Z"
        feats2[1]["properties"]["siht1"] = "ARIMAA"
        feats2 = [f for f in feats2 if f["properties"]["tunnus"] != "11111:111:0003"] + [square("11111:111:0009", 610000, 6500000)]
        fetch2, _ = fake_fetch(feats2)
        out2 = os.path.join(self.dir, "b")
        data2 = self.run_build(out2, fetch2, prev=out1)
        self.assertEqual(len(data2["rows"]), 4)
        ch = load(os.path.join(out2, "data", "changes.json"))
        self.assertEqual(ch[0]["mode"], "muutused")
        self.assertEqual((ch[0]["added"], ch[0]["removed"], ch[0]["changed"]), (1, 1, 1))
        self.assertEqual(ch[0]["purposeChanges"][0][0], "11111:111:0001")
        self.assertEqual(len(ch), 2)

    def test_count_mismatch_fails(self):
        fetch, _ = fake_fetch(fixture(), official=99)
        with self.assertRaises(SystemExit):
            self.run_build(os.path.join(self.dir, "c"), fetch)

    def test_bad_code_fails(self):
        bad = fixture() + [square("ABC", 0, 0)]
        fetch, _ = fake_fetch(bad)
        with self.assertRaises(SystemExit):
            self.run_build(os.path.join(self.dir, "d"), fetch)

    def test_poi_categories(self):
        self.assertEqual(build.poi_cat({"shop": "supermarket"}), 0)
        self.assertEqual(build.poi_cat({"shop": "doityourself"}), 1)
        self.assertEqual(build.poi_cat({"amenity": "fuel"}), 2)
        self.assertEqual(build.poi_cat({"leisure": "fitness_centre"}), 5)


if __name__ == "__main__":
    unittest.main()
