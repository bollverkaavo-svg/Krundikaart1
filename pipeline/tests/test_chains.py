import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import build  # noqa: E402
import chains  # noqa: E402
import overture  # noqa: E402


def node(lat, lon, **tags):
    return {"type": "node", "lat": lat, "lon": lon, "tags": tags}


def run(elements, ov_rows=None):
    return build.fetch_pois(json.dumps({"elements": elements}).encode(), ov_rows)


def brands_of(p):
    out = {}
    for r in p["rows"]:
        b = p["brands"][r[4]] if r[4] >= 0 else ""
        out.setdefault(b, []).append(r)
    return out


class ChainTest(unittest.TestCase):
    def test_chain_by_name_and_kind(self):
        self.assertEqual(chains.chain_for(["LIDL Rakvere"], kind="convenience")[0], "Lidl")
        self.assertEqual(chains.chain_for(["Grossi Toidukaubad"], kind="supermarket")[0], "Grossi")
        self.assertEqual(chains.chain_for(["Maxima XX"], kind="supermarket")[0], "Maxima")
        self.assertEqual(chains.chain_for(["Coop Konsum"], kind="supermarket")[0], "Coop")
        self.assertEqual(chains.chain_for(["Coop Pank"], kind="bank")[0], "Coop Pank")
        self.assertIsNone(chains.chain_for(["Rimi Apteek"], kind="pharmacy"))
        self.assertIsNone(chains.chain_for(["Coffee Terminal"], kind="cafe"))
        self.assertEqual(chains.chain_for(["Terminal Tapa"], kind="fuel")[0], "Terminal")
        self.assertEqual(chains.chain_for(["Circle K Adavere"], kind="convenience")[0], "Circle K")
        self.assertEqual(chains.chain_for(["BENU Apteek"], ov_cat="pharmacy_and_drug_store")[0], "Benu")
        self.assertIsNone(chains.chain_for(["Maxima pakiautomaat"], ov_cat="storage_facility"))

    def test_osm_merge_and_names(self):
        p = run([
            node(59.0, 25.0, name="Grossi Toidukaubad", shop="supermarket"),
            node(59.36, 26.33, name="Circle K", brand="Circle K", amenity="fuel"),
            node(59.3604, 26.33, name="Circle K", shop="convenience"),  # sama jaama pood ~45 m
            node(58.0, 24.0, name="Kodumaailm", brand="Kodumaailm", shop="furniture"),
            node(58.5, 24.5, name="Kodumaailm", brand="kodumaailm", shop="furniture"),
            node(58.38, 24.5, name="Rimi Apteek", brand="Rimi", amenity="pharmacy"),
            node(58.1, 25.1, name="Kohvik Õun", amenity="cafe"),
            {"type": "way", "center": {"lat": 58.1001, "lon": 25.1}, "tags": {"name": "Kohvik Õun", "amenity": "cafe"}},
        ])
        b = brands_of(p)
        self.assertEqual(len(b["Grossi"]), 1)
        self.assertEqual(len(b["Circle K"]), 1)
        self.assertEqual(b["Circle K"][0][5], "fuel")
        self.assertEqual(len(b["Kodumaailm"]), 2)
        self.assertNotIn("kodumaailm", b)
        self.assertNotIn("Rimi", b)  # apteek ei ole Rimi toidupood
        self.assertEqual(sum(1 for r in b[""] if r[3] == "Kohvik Õun"), 1)
        self.assertEqual(p["chains"]["Circle K"], [1, 0])
        self.assertTrue(all(r[6] == 0 for r in p["rows"]))

    def test_overture_adds_only_missing_open_stores(self):
        osm = [node(59.40, 24.70, name="Lidl", brand="Lidl", shop="supermarket")]
        ov = [
            ["Lidl", "Lidl", "food_and_beverage_store", 0.95, None, 59.401, 24.701],   # OSM-i lähedal: sama pood
            ["Lidl Rapla", None, "food_and_beverage_store", 0.95, "open", 59.0, 24.79],  # puudu: lisatakse
            ["Lidl", None, "food_and_beverage_store", 0.95, "permanently_closed", 58.0, 26.0],
            ["Lidl Eesti", None, "food_and_beverage_store", 0.95, None, 59.43, 24.75],  # kontor
            ["Lidl", None, "food_and_beverage_store", 0.5, None, 58.5, 25.0],           # ebakindel
            ["Lidl", None, "storage_facility", 0.95, None, 58.6, 25.0],                 # vale liik
            ["Pepco", "Pepco", "fashion_and_apparel_store", 0.95, None, 59.352, 27.419],
            ["Pepco", "Pepco", "fashion_and_apparel_store", 0.95, None, 59.353, 27.421],  # sama pood
            ["Kohvik", None, "restaurant", 0.95, None, 58.0, 25.0],                     # pole kett
            ["Lidl", None, None, 0.95, None, 57.9, 26.9],                                # liik teadmata
        ]
        p = run(osm, ov)
        b = brands_of(p)
        self.assertEqual(len(b["Lidl"]), 2)
        added = [r for r in b["Lidl"] if r[6] == 1]
        self.assertEqual(len(added), 1)
        self.assertAlmostEqual(added[0][0], 59.0)
        self.assertEqual(len(b["Pepco"]), 1)
        self.assertEqual(p["chains"]["Lidl"], [1, 1])
        self.assertEqual(p["src"], ["OpenStreetMap", "Overture Maps"])

    def test_overture_without_duckdb_keeps_previous(self):
        prev = {"release": "x", "rows": [["Lidl", None, "food_and_beverage_store", 0.9, None, 59.0, 24.0]]}
        try:
            import duckdb  # noqa: F401
        except ImportError:
            self.assertIs(overture.fetch(lambda *a: None, prev), prev)


if __name__ == "__main__":
    unittest.main()


class OverpassFallbackTest(unittest.TestCase):
    def test_bad_reply_tries_next_server(self):
        calls = []

        def fake_http(url, **kw):
            calls.append(url)
            if url == build.OVERPASS:
                return b"<html>502 Bad Gateway</html>"
            if url == build.OVERPASS_ALT[0]:
                return b'{"elements": [], "remark": "runtime error: Query timed out"}'
            return b'{"elements": [{"type": "node"}]}'

        orig, logf = build.http, build.log
        build.http, build.log = fake_http, (lambda *a: None)
        try:
            raw = build.overpass("q")
        finally:
            build.http, build.log = orig, logf
        self.assertEqual(json.loads(raw)["elements"], [{"type": "node"}])
        self.assertEqual(calls, [build.OVERPASS] + build.OVERPASS_ALT[:2])

    def test_all_servers_down_retries_then_fails(self):
        calls = []

        def fake_http(url, **kw):
            calls.append(url)
            raise RuntimeError("502")

        orig, logf, sl = build.http, build.log, build.time.sleep
        build.http, build.log, build.time.sleep = fake_http, (lambda *a: None), (lambda s: None)
        try:
            with self.assertRaises(RuntimeError):
                build.overpass("q", rounds=2, pause=1)
        finally:
            build.http, build.log, build.time.sleep = orig, logf, sl
        self.assertEqual(len(calls), 2 * (1 + len(build.OVERPASS_ALT)))
