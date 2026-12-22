import datetime as dt
import json
import os
import sys
import unittest
import urllib.error

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import official  # noqa: E402

NOW = dt.datetime(2026, 12, 22, 10, 0, tzinfo=dt.timezone.utc)


def web(pages, robots=""):
    def opener(url, data):
        if url.endswith("/robots.txt"):
            return robots.encode()
        for k, v in pages.items():
            if k in url:
                return v.encode() if isinstance(v, str) else v
        raise urllib.error.HTTPError(url, 404, "nf", None, None)
    return official.Web(lambda *a: None, opener=opener)


class OfficialTest(unittest.TestCase):
    def setUp(self):
        self.readers = official.READERS
        official.READERS = [official.r_maxima, official.r_myfitness]
        self.atp = official.read_atp
        official.read_atp = lambda w, log: {}

    def tearDown(self):
        official.READERS = self.readers
        official.read_atp = self.atp

    def test_reads_list_and_geocodes_addresses(self):
        maxima = ('<div data-lat="59.4" data-lng="24.7" data-size="XX" data-address="Testi tee 1, Tallinn" data-x="" data-status="open">'
                  '<div data-lat="58.3" data-lng="26.7" data-size="X" data-address="Proovi 2, Tartu" data-status="closed">'
                  '<div data-lat="51.0" data-lng="10.0" data-size="X" data-address="Väljas" data-status="open">')
        club = ('<div class="e-n-accordion-item-title-text"> Testiklubi </div>' + 'x' * 50 +
                '<div class="club-item__info"><p>Testi tee 5, Tallinn 10111<br><a>tel</a></p></div>')
        inads = json.dumps({"addresses": [{"viitepunkt_x": "6589000.0", "viitepunkt_y": "542000.0"}]})
        res = official.fetch(lambda *a: None, {}, web=web({"maxima.ee": maxima, "myfitness.ee": club, "inaadress": inads}), now=NOW)
        mx = res["chains"]["Maxima"]["rows"]
        self.assertEqual(len(mx), 1)  # suletud ja Eestist väljas jäävad välja
        self.assertEqual(mx[0][:3], [59.4, 24.7, "Maxima XX"])
        mf = res["chains"]["MyFitness"]["rows"]
        self.assertEqual(len(mf), 1)
        self.assertEqual(mf[0][2], "MyFitness Testiklubi")
        self.assertTrue(59.3 < mf[0][0] < 59.5 and 24.6 < mf[0][1] < 24.8)
        self.assertIn("testi tee 5, tallinn 10111", res["geocache"])

    def test_robots_block_and_stale_fallback(self):
        prev = {"chains": {"Maxima": {"rows": [[59.4, 24.7, "Maxima", ""]], "src": "x", "at": "2026-12-01T00:00:00Z", "via": "site"},
                           "MyFitness": {"rows": [[59.4, 24.7, "MF", ""]], "src": "x", "at": "2026-10-01T00:00:00Z", "via": "site"}}}
        res = official.fetch(lambda *a: None, prev, web=web({}, robots="User-agent: *\nDisallow: /\n"), now=NOW)
        self.assertTrue(res["chains"]["Maxima"]["stale"])  # 21 päeva vana: kasutatakse
        self.assertNotIn("MyFitness", res["chains"])  # 82 päeva vana: liiga vana
        self.assertIn("robots.txt", res["blocked"]["maxima"])

    def test_access_denied_is_not_retried(self):
        calls = []

        def opener(url, data):
            calls.append(url)
            if url.endswith("/robots.txt"):
                return b""
            raise urllib.error.HTTPError(url, 403, "forbidden", None, None)
        res = official.fetch(lambda *a: None, {}, web=official.Web(lambda *a: None, opener=opener), now=NOW)
        self.assertEqual(res["chains"], {})
        self.assertIn("403", res["blocked"]["maxima"])
        self.assertEqual(len([c for c in calls if "maxima.ee/kauplused" in c]), 1)


if __name__ == "__main__":
    unittest.main()
