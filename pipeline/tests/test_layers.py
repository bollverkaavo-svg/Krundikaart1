import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.dirname(__file__))
import build  # noqa: E402
import layers  # noqa: E402
from test_pipeline import VALJAVAHI, fake_fetch  # noqa: E402

SQ = [[[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]]]


def G(polys):
    return {"type": "MultiPolygon", "coordinates": polys}


def bld(coords):
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [coords + [coords[0]]]}, "properties": {"tyyp": 10}}


class Layers(unittest.TestCase):
    def test_geometry_helpers(self):
        self.assertAlmostEqual(layers.seg_dist(5, 5, 0, 0, 10, 0), 5)
        self.assertAlmostEqual(layers.seg_dist(-3, 4, 0, 0, 10, 0), 5)
        self.assertTrue(layers.inside(50, 50, SQ))
        self.assertFalse(layers.inside(150, 50, SQ))
        holed = [[[[0, 0], [100, 0], [100, 100], [0, 100]], [[40, 40], [60, 40], [60, 60], [40, 60]]]]
        self.assertFalse(layers.inside(50, 50, holed), "auk ei kuulu kinnistule")

    def test_traffic_prefers_strong_nearby_flow(self):
        segs = [(2000, "Kõrvaltee", 1, [(-50, -30), (150, -30)]), (20000, "Tallinn–Narva", 1, [(-50, 300), (150, 300)]),
                (90000, "Kauge", 2, [(-50, 900), (150, 900)])]
        k, d, si = layers.TrafficIndex(segs).best(SQ)
        self.assertEqual((k, round(d), si), (20000, 200, 1))
        self.assertIsNone(layers.TrafficIndex([(5000, "x", 3, [(2000, 0), (2100, 0)])]).best(SQ), "üle 500 m ei arvestata")
        k, d, _ = layers.TrafficIndex([(800, "läbi", 4, [(50, -50), (50, 150)])]).best(SQ)
        self.assertEqual(d, 0.0, "tee läbib kinnistut")

    def test_buildings(self):
        bi = layers.BuildingIndex([("A", SQ), ("B", [[[[100, 0], [200, 0], [200, 100], [100, 100], [100, 0]]]])])
        bi.add([bld([[10, 10], [30, 10], [30, 30], [10, 30]]),          # A sees, 400 m²
                bld([[90, 40], [130, 40], [130, 60], [90, 60]]),        # keskpunkt B-s, kaks nurka A-s
                bld([[500, 500], [510, 500], [510, 510]])])             # kaugel
        self.assertEqual(bi.stats["A"][0], 1)
        self.assertAlmostEqual(bi.stats["A"][1], 400)
        self.assertEqual(bi.stats["A"][2], 1)
        self.assertEqual(bi.stats["B"][:2], [1, 800.0])

    def test_update_reuses_buildings_only_for_unchanged_geometry(self):
        st = {"A": {"p": {"geom_muudet": "2020-01-01"}, "g": G(SQ)}, "B": {"p": {"geom_muudet": "2020-01-01"}, "g": G([[[[300, 0], [400, 0], [400, 100], [300, 100], [300, 0]]]])}}
        fetch = {"traffic": lambda: [(12000, "Tee", 5, [(-10, 120), (500, 120)])],
                 "buildings": lambda add: (add([bld([[10, 10], [30, 10], [30, 30], [10, 30]])]) or 1, 1)}
        ext, tmap, metas, lstate = layers.update(st, {}, True, None, lambda *a: None, "T1", fetch=fetch, min_segments=1, min_buildings=1)
        self.assertEqual(ext["buildings"]["A"][0], 1)
        self.assertEqual(ext["buildings"]["B"][0], 0)
        self.assertEqual(ext["traffic"]["A"][0], 12000)
        self.assertEqual(tmap["names"], ["Tee"])
        self.assertEqual([m["status"] for m in metas], ["ok", "ok"])
        st["B"]["p"]["geom_muudet"] = "2026-12-01"
        st = json.loads(json.dumps(st))
        lstate = json.loads(json.dumps(lstate))
        ext2, _, metas2, _ = layers.update(st, lstate, False, None, lambda *a: None, "T2", fetch={"traffic": fetch["traffic"]}, min_segments=1)
        self.assertIn("A", ext2["buildings"])
        self.assertNotIn("B", ext2["buildings"], "muutunud piiriga üksuse hoonestus on teadmata")
        self.assertEqual(metas2[1]["lastSuccess"], "T1")

    def test_failures_keep_previous(self):
        st = {"A": {"p": {}, "g": G(SQ)}}
        prev = {"traffic": {"at": "T0", "v": {"A": [7000, 40, 0]}, "roads": ["Vana tee"]}}
        ext, tmap, metas, _ = layers.update(st, prev, True, None, lambda *a: None, "T1",
                                            fetch={"traffic": lambda: (_ for _ in ()).throw(OSError("502"))}, min_segments=1, min_buildings=1)
        self.assertEqual(ext["traffic"]["A"], (7000, 40, 0))
        self.assertIsNone(tmap)
        self.assertEqual(metas[0]["status"], "vana")
        self.assertEqual(metas[1]["status"], "puudub")

    def test_main_writes_new_columns(self):
        fake, _ = fake_fetch([VALJAVAHI])
        fake["traffic"] = lambda: [(9000, "Rakvere–Haljala", 21, [(632700, 6582600), (632950, 6582600)])]
        fake["buildings"] = lambda add: (add([]) or 1, 1)
        with tempfile.TemporaryDirectory() as d:
            build.main(["--out", d, "--full", "--full-day", "-1", "--skip-pois"], fetch=fake)
            data = json.load(open(os.path.join(d, "data", "parcels.json")))
            row = dict(zip(data["cols"], data["rows"][0]))
            self.assertEqual(row["liiklus"], 9000)
            self.assertLess(row["teeKaugus"], 80)
            self.assertEqual(data["tee"][row["tee"]], "Rakvere–Haljala")
            self.assertEqual((row["hooneid"], row["hooneala"], row["hooneidOsaliselt"]), (0, 0, 0))
            self.assertTrue(os.path.exists(os.path.join(d, "data", "traffic.json")))
            meta = json.load(open(os.path.join(d, "data", "meta.json")))
            self.assertEqual({l["id"]: l["status"] for l in meta["layers"]}["traffic"], "ok")


if __name__ == "__main__":
    unittest.main()
