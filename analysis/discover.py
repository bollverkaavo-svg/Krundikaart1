"""Kettide avalike kauplusenimekirjade leidmine (ühekordne uuring, kasutaja loal 22.12.2026).

Iga keti kohta: robots.txt kontroll (RFC 9309), avalehe ja kauplusenimekirja lehe avamine brauseriga, lehe enda
JSON-päringute salvestamine. Tulemused (avalikud veebilehed) laaditakse töö artefaktina, et lugejad saaks
kirjutada iga keti andmekuju järgi. Päringuid on vähe ja need on järjestikku, iga lehe vahel paus.

Kasutus: python analysis/discover.py VÄLJUNDKAUST   (keskkonnamuutuja CHAINS piirab kette, komadega)
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

from playwright.sync_api import sync_playwright

BOT = "KrundikaartBot"
UA_TAG = BOT + "/1.0 (+https://github.com/bollverkaavo-svg/krundikaart1)"

CHAINS = {
    # toidupoed
    "selver": ["https://www.selver.ee/", "https://www.selver.ee/kauplused"],
    "rimi": ["https://www.rimi.ee/", "https://www.rimi.ee/kauplused"],
    "maxima": ["https://www.maxima.ee/", "https://www.maxima.ee/kauplused"],
    "coop": ["https://www.coop.ee/", "https://www.coop.ee/kauplused"],
    "grossi": ["https://www.grossi.ee/", "https://www.grossi.ee/kauplused", "https://www.grossi.ee/poed"],
    "meietoidukaubad": ["https://www.meietoidukaubad.ee/"],
    # apteegid
    "apotheka": ["https://www.apotheka.ee/", "https://www.apotheka.ee/apteegid"],
    "benu": ["https://www.benu.ee/", "https://www.benu.ee/leia-apteek"],
    "sudameapteek": ["https://www.sudameapteek.ee/", "https://www.sudameapteek.ee/apteegid"],
    "euroapteek": ["https://www.euroapteek.ee/", "https://www.euroapteek.ee/apteegid"],
    # tanklad
    "circlek": ["https://www.circlek.ee/"],
    "neste": ["https://www.neste.ee/"],
    "alexela": ["https://www.alexela.ee/"],
    "olerex": ["https://www.olerex.ee/"],
    "terminal": ["https://terminalenergia.ee/", "https://www.terminaloil.ee/"],
    "jetoil": ["https://www.jetoil.ee/"],
    "krooning": ["https://www.krooning.ee/"],
    # ehituspoed
    "bauhof": ["https://www.bauhof.ee/"],
    "krauta": ["https://www.k-rauta.ee/"],
    "ehituseabc": ["https://www.ehituseabc.ee/"],
    "espak": ["https://www.espak.ee/"],
    "decora": ["https://www.decora.ee/"],
    "bauhaus": ["https://www.bauhaus.ee/"],
    "puumarket": ["https://www.puumarket.ee/"],
    "harno": ["https://www.harno.ee/"],
    "stokker": ["https://www.stokker.ee/"],
    # jõusaalid
    "myfitness": ["https://www.myfitness.ee/"],
    "gymeesti": ["https://www.gymeesti.ee/"],
    "fitness247": ["https://www.24-7fitness.ee/", "https://www.24-7fitness.ee/en/our-clubs/"],
    "lemongym": ["https://www.lemongym.ee/"],
    "revalsport": ["https://www.revalsport.ee/"],
    "sparta": ["https://www.sparta.ee/"],
    # muud
    "sportland": ["https://www.sportland.ee/"],
    "euronics": ["https://www.euronics.ee/"],
    "apollo": ["https://www.apollo.ee/"],
    "rahvaraamat": ["https://www.rahvaraamat.ee/"],
    "pizzakiosk": ["https://www.pizzakiosk.ee/"],
    "peetripizza": ["https://www.peetripizza.ee/"],
    "kfc": ["https://www.kfc.ee/"],
    "instrumentarium": ["https://www.instrumentarium.ee/"],
}
KW = re.compile(r"kauplus|kauplused|poed\b|apteegid|apteek|tankla|teenindusjaam|jaamad|esindus|restoran|asukoh|"
                r"klubid|klubi|jõusaal|saalid|kontakt|leia|stores|store-locator|kaart|our-clubs|locations", re.I)
ROBOTS = {}


def robots(url):
    """True, kui robots.txt lubab. 4xx: lubatud; 5xx või ühenduseta: kõik keelatud (RFC 9309)."""
    p = urllib.parse.urlsplit(url)
    base = f"{p.scheme}://{p.netloc}"
    if base not in ROBOTS:
        rp = urllib.robotparser.RobotFileParser()
        try:
            req = urllib.request.Request(base + "/robots.txt", headers={"User-Agent": UA_TAG})
            with urllib.request.urlopen(req, timeout=20) as r:
                rp.parse(r.read().decode("utf-8", "replace").splitlines())
        except urllib.error.HTTPError as e:
            if 400 <= e.code < 500:
                rp.allow_all = True
            else:
                rp.disallow_all = True
        except Exception:  # noqa: BLE001
            rp.disallow_all = True
        ROBOTS[base] = rp
    return ROBOTS[base].can_fetch(BOT, url)


def same_site(a, b):
    ha, hb = urllib.parse.urlsplit(a).netloc.lower(), urllib.parse.urlsplit(b).netloc.lower()
    return ha.split(".")[-2:] == hb.split(".")[-2:]


def main(out):
    want = [c.strip() for c in os.environ.get("CHAINS", "").split(",") if c.strip()]
    only = [c.strip() for c in os.environ.get("ONLY", "").split(",") if c.strip()]
    if only:
        want = [c for c in want if c in only] or ["-"]
    os.makedirs(out, exist_ok=True)
    summary = {}
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ua = br.new_context().new_page().evaluate("navigator.userAgent").replace("HeadlessChrome", "Chrome") + " " + UA_TAG
        for chain, urls in CHAINS.items():
            if want and chain not in want:
                continue
            d = os.path.join(out, chain)
            os.makedirs(d, exist_ok=True)
            ctx = br.new_context(user_agent=ua, locale="et-EE")
            page = ctx.new_page()
            js = []

            def on_resp(r, js=js, d=d):
                try:
                    ct = (r.headers.get("content-type") or "").lower()
                    if r.request.resource_type not in ("xhr", "fetch") and "json" not in ct:
                        return
                    if len(js) >= 40:
                        return
                    body = r.body()
                    if not body or len(body) > 6_000_000:
                        return
                    fn = f"json{len(js):02d}.txt"
                    with open(os.path.join(d, fn), "wb") as f:
                        f.write(body)
                    js.append({"url": r.url, "status": r.status, "type": ct, "size": len(body), "file": fn,
                               "method": r.request.method, "post": (r.request.post_data or "")[:2000],
                               "robots": robots(r.url)})
                except Exception as e:  # noqa: BLE001
                    js.append({"url": r.url, "error": str(e)[:200]})

            page.on("response", on_resp)
            visited, queue, pages = set(), list(urls), []
            while queue and len(pages) < 4:
                u = queue.pop(0)
                if u in visited:
                    continue
                visited.add(u)
                rec = {"url": u, "robots": robots(u)}
                pages.append(rec)
                if not rec["robots"]:
                    continue
                try:
                    resp = page.goto(u, wait_until="domcontentloaded", timeout=45000)
                    try:
                        page.wait_for_load_state("networkidle", timeout=12000)
                    except Exception:  # noqa: BLE001
                        pass
                    page.wait_for_timeout(2500)
                    rec.update({"status": resp.status if resp else None, "final": page.url, "title": page.title()})
                    html = page.content()
                    fn = f"page{len(pages) - 1}.html"
                    with open(os.path.join(d, fn), "w", encoding="utf-8") as f:
                        f.write(html[:8_000_000])
                    rec["file"] = fn
                    links = page.eval_on_selector_all(
                        "a[href]", "as => as.map(a => [a.href, (a.innerText || a.title || '').trim().slice(0, 80)])")
                    rec["links"] = [lk for lk in links if KW.search(lk[0] + " " + lk[1])][:80]
                    if len(pages) == 1 or u == urls[0]:
                        for href, _ in rec["links"]:
                            h = href.split("#")[0]
                            if h.startswith("http") and same_site(h, u) and h not in visited and h not in queue:
                                queue.append(h)
                except Exception as e:  # noqa: BLE001
                    rec["error"] = str(e)[:300]
                time.sleep(2)
            summary[chain] = {"pages": [{k: v for k, v in p.items() if k != "links"} for p in pages], "json": js}
            with open(os.path.join(d, "meta.json"), "w", encoding="utf-8") as f:
                json.dump({"pages": pages, "json": js}, f, ensure_ascii=False, indent=1)
            ctx.close()
            print(f"{chain}: lehti {len(pages)}, JSON-vastuseid {len(js)}; " +
                  "; ".join(f"{p.get('status')} {p.get('final', p['url'])[:70]}{'' if p['robots'] else ' (robots keelab)'}"
                            for p in pages), flush=True)
        br.close()
    with open(os.path.join(out, "summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(sys.argv[1])
