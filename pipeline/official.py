"""Kettide ametlikud asukohad: kettide enda kodulehtede kauplusenimekirjad ja All the Places (CC0).

Kasutaja lubas 22.12.2026 lugeda kettide avalikke kauplusenimekirju. Reeglid:
- iga päringu enne kontrollitakse robots.txt-d (RFC 9309); kui see keelab, lehte ei loeta;
- päringuid on vähe (üks-kaks lehte keti kohta päevas), järjestikku ja pausiga, ausa kasutajaagendiga;
- kui leht keelab ligipääsu (403, robotikontroll), seda ei proovita mööda minna: keti andmed tulevad siis avaandmetest.
All the Places (https://www.alltheplaces.xyz) avaldab kettide kodulehtedelt kogutud asukohad CC0 litsentsiga; neid kasutatakse
kettide puhul, mille kohta seal Eesti andmed on.

Tulemus: {"at": aeg, "chains": {kett: {"rows": [[lat, lon, nimi, aadress]], "src": url, "at": aeg, "via": "site" | "atp"}}}
Kui lugemine ebaõnnestub, jääb kehtima keti eelmine seis (kuni 45 päeva vana).
"""
import datetime as dt
import html as H
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

BOT = "KrundikaartBot"
UA = BOT + "/1.0 (+https://github.com/bollverkaavo-svg/krundikaart1)"
BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 " + UA
EE = (57.45, 21.5, 59.85, 28.3)  # lõuna, lääs, põhi, ida
MAX_AGE_DAYS = 45


class Blocked(Exception):
    """robots.txt keelab või leht keelab ligipääsu: ei proovita uuesti ega mööda."""


class Web:
    def __init__(self, log, opener=None, pause=1.5):
        self.log, self.robots, self.last, self.pause = log, {}, {}, pause
        self.opener = opener  # testides: funktsioon(url, data) -> bytes

    def allowed(self, url):
        p = urllib.parse.urlsplit(url)
        base = f"{p.scheme}://{p.netloc}"
        if base not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                rp.parse(self._raw(base + "/robots.txt").decode("utf-8", "replace").splitlines())
            except urllib.error.HTTPError as e:
                rp.allow_all, rp.disallow_all = (True, False) if 400 <= e.code < 500 else (False, True)
            except Exception:  # noqa: BLE001
                rp.disallow_all = True
            self.robots[base] = rp
        return self.robots[base].can_fetch(BOT, url)

    def _raw(self, url, data=None, headers=None):
        if self.opener:
            return self.opener(url, data)
        host = urllib.parse.urlsplit(url).netloc
        wait = self.last.get(host, 0) + (0.25 if host.startswith("inaadress.") else self.pause) - time.time()
        if wait > 0:
            time.sleep(wait)
        h = {"User-Agent": BROWSER_UA, "Accept-Language": "et-EE,et;q=0.9"}
        h.update(headers or {})
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=60) as r:
                return r.read()
        finally:
            self.last[host] = time.time()

    def get(self, url, data=None, headers=None):
        if not self.allowed(url):
            raise Blocked(f"robots.txt keelab: {url}")
        try:
            return self._raw(url, data, headers).decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 429):
                raise Blocked(f"leht keelab ligipääsu ({e.code}): {url}") from None
            raise


def _num(x):
    try:
        return float(str(x).replace(",", "."))
    except (TypeError, ValueError):
        return None


def _ok(lat, lon):
    return lat is not None and lon is not None and EE[0] <= lat <= EE[2] and EE[1] <= lon <= EE[3]


def _row(lat, lon, name, addr=""):
    lat, lon = _num(lat), _num(lon)
    if not _ok(lat, lon):
        return None
    return [round(lat, 6), round(lon, 6), H.unescape(str(name or "")).strip()[:80], H.unescape(str(addr or "")).strip()[:120]]


def _clean(rows):
    out, seen = [], set()
    for r in rows:
        if r and (r[0], r[1]) not in seen:
            seen.add((r[0], r[1]))
            out.append(r)
    return out


# ---------------- kettide lugejad ----------------
# Iga lugeja saab Web objekti ja tagastab {kett: [rida, ...]}.

def r_coop(w):
    url = "https://www.coop.ee/api/shops/all"
    food, diy = [], []
    for n in json.loads(w.get(url, headers={"Accept": "application/json"})).get("nodes", []):
        t = n.get("type") or ""
        r = _row(n.get("lat"), n.get("lng"), n.get("title"), n.get("address"))
        if t in ("Coop Konsum", "Coop väikepood", "Coop Maksimarket", "Peremarket", "Minimarket"):
            food.append(r)
        elif t in ("Ehituskeskus", "Tööriistamarket"):
            diy.append(r)
    return {"Coop": (_clean(food), url), "Coop Ehituskeskus": (_clean(diy), url)}


def r_rimi(w):
    url = "https://www.rimi.ee/kauplused"
    h = w.get(url).replace("\\/", "/")
    rows = [_row(m[2], m[1], json.loads('"' + m[0] + '"'), "")
            for m in re.findall(r'"full_name":"((?:[^"\\]|\\.)*)".*?"longitude":"([\d.]+)","latitude":"([\d.]+)"', h)]
    return {"Rimi": (_clean(rows), url)}


def r_maxima(w):
    url = "https://www.maxima.ee/kauplused"
    h = w.get(url)
    rows = []
    for m in re.finditer(r'data-lat="([\d.]+)"\s+data-lng="([\d.]+)"\s+data-size="([^"]*)"\s+data-address="([^"]*)"'
                         r'(?:(?!data-lat=).){0,1500}?data-status="([^"]*)"', h, flags=re.S):
        if m[5] in ("open", ""):
            rows.append(_row(m[1], m[2], "Maxima " + m[3], m[4]))
    return {"Maxima": (_clean(rows), url)}


def r_selver(w):
    url = "https://www.selver.ee/kauplused"
    h = w.get(url)
    rows = []
    for m in re.finditer(r'StoreDetailsTile__title">\s*(.*?)\s*</h4>(.*?)daddr=([\d.]+),([\d.]+)', h, flags=re.S):
        if len(m[2]) > 6000:  # plokk ulatuks järgmisse poodi
            continue
        a = re.findall(r'<!---->\s*<div[^>]*>\s*([^<]+?)\s*</div>', m[2])
        rows.append(_row(m[3], m[4], m[1], a[0] if a else ""))
    return {"Selver": (_clean(rows), url)}


def r_circlek(w):
    url = "https://www.circlek.ee/station-search"
    h = w.get(url).replace("\\/", "/")
    rows = []
    for m in re.finditer(r'/sites/\{siteId\}/location":\{"lat":"([\d.]+)","lng":"([\d.]+)"', h):
        seg = h[max(0, m.start() - 9000):m.start()]
        a = re.findall(r'"PHYSICAL":\{[^}]*?"street":"((?:[^"\\]|\\.)*)"[^}]*?"city":"((?:[^"\\]|\\.)*)"', seg)
        st, city = (json.loads('"' + a[-1][0] + '"'), json.loads('"' + a[-1][1] + '"')) if a else ("", "")
        rows.append(_row(m[1], m[2], "Circle K " + city if city else "Circle K", ", ".join(x for x in (st, city) if x)))
    return {"Circle K": (_clean(rows), url)}


def r_alexela(w):
    url = "https://www.alexela.ee/et/eraklient/teenused-teel/leia-lahim-teenindusjaam/tanklad-kohvik-poed-ja-muugipunktid"
    h = w.get(url)
    rows = []
    for blob in re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', h, flags=re.S):
        try:
            js = json.loads(blob)
        except ValueError:
            continue
        for it in (js.get("itemListElement") or []) if isinstance(js, dict) else []:
            p = it.get("item") or {}
            g = p.get("geo") or {}
            nm = p.get("name") or ""
            if nm.lower().startswith("alexela"):
                rows.append(_row(g.get("latitude"), g.get("longitude"), nm, p.get("address")))
    return {"Alexela": (_clean(rows), url)}


def r_jetoil(w):
    url = ("https://jetoil.ee/wp-json/wpgmza/v1/features/base64eJyrVkrLzClJLVKyUqqOUcpNLIjPTIlRsopRMo9R0gEJFGeUFni6FAPFom"
           "OBAsmlxSX5uW6ZqTkpELFapVoABk8WwA")
    js = json.loads(w.get(url, headers={"Accept": "application/json"}))
    rows = [_row(m.get("lat"), m.get("lng"), "Jetoil " + H.unescape(m.get("title") or "").title(), m.get("address"))
            for m in js.get("markers", []) if "(" not in (m.get("title") or "")]  # sulgudes on partnerite tanklad
    return {"Jetoil": (_clean(rows), "https://jetoil.ee/kaart/")}


def r_gym(w):
    page = "https://gymeesti.ee/klubid/"
    h = w.get(page)
    nonce = re.findall(r'nonce["\']?\s*[:=]\s*["\']([0-9a-f]{8,12})["\']', h)
    rows = []
    for n in nonce[:2]:
        try:
            js = json.loads(w.get(f"https://gymeesti.ee/wp-admin/admin-ajax.php?action=pgym_get_all_clubs_data&nonce={n}",
                                  headers={"Accept": "application/json", "X-Requested-With": "XMLHttpRequest"}))
        except (ValueError, urllib.error.HTTPError):
            continue
        clubs = (js.get("data") or js).get("clubs") if isinstance(js, dict) else None
        for city, lst in (clubs or {}).items():
            for c in lst:
                rows.append(_row(c.get("lat"), c.get("lng"), "Gym! " + H.unescape(c.get("title") or ""), c.get("address")))
        if rows:
            break
    return {"Gym!": (_clean(rows), page)}


def r_euronics(w):
    url = "https://www.euronics.ee/kauplused"
    h = w.get(url)
    rows = [_row(a, b, n, ad) for a, b, n, ad in
            re.findall(r'data-lat="([\d.]+)"\s+data-lng="([\d.]+)"\s+data-id="\d+"\s+data-name="([^"]*)"\s+data-address="([^"]*)"', h)]
    return {"Euronics": (_clean(rows), url)}


def _gmaps(h, name):
    out = []
    for m in re.finditer(r'google\.[a-z.]+/maps/place/([^/"\'<>]*)/@([\d.]+),([\d.]+)[^"\'<>]*', h):
        d = re.search(r'!3d([\d.]+)!4d([\d.]+)', m[0])
        lat, lon = (d[1], d[2]) if d else (m[2], m[3])
        out.append(_row(lat, lon, name, urllib.parse.unquote_plus(m[1])))
    return out


def r_bauhof(w):
    url = "https://www.bauhof.ee/et/info/kauplused"
    rows = [[r[0], r[1], r[2], ""] for r in _gmaps(w.get(url), "Bauhof") if r]
    return {"Bauhof": (_clean(rows), url)}


def r_puumarket(w):
    url = "https://puumarket.ee/kontakt/"
    return {"Puumarket": (_clean(_gmaps(w.get(url), "Puumarket")), url)}


def r_pizzakiosk(w):
    url = "https://api.pizzakiosk.ee/api/public/sale-points"
    js = json.loads(w.get(url, headers={"Accept": "application/json", "Origin": "https://pizzakiosk.ee"}))
    rows = [_row(p.get("coordinateLat"), p.get("coordinateLng"), "Pizzakiosk " + (p.get("name") or ""), p.get("address"))
            for p in js if p.get("enabled", True) and not p.get("isDeleted")]
    return {"Pizzakiosk": (_clean(rows), "https://pizzakiosk.ee/")}


def _balanced(h, i):
    """JSON-objekt alates kohast i ('{') kuni sellele vastava '}'-ni (arvestab jutumärke)."""
    depth, q, esc = 0, False, False
    for k in range(i, len(h)):
        c = h[k]
        if q:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                q = False
        elif c == '"':
            q = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return h[i:k + 1]
    return "{}"


def r_benu(w):
    url = "https://www.benu.ee/leia-apteek"
    h = w.get(url)
    blobs = [_balanced(h, m.end() - 1) for m in re.finditer(r'pharmacies\s*=\s*\{', h)]
    blob = max(blobs, key=len) if blobs else "{}"
    rows = []
    if len(blob) > 2:
        for p in json.loads(blob).values():
            if (p.get("eshop") or "EE") == "EE" and p.get("openStatus") != "closed":
                rows.append(_row(p.get("latitude"), p.get("longitude"), p.get("name"), p.get("address")))
    return {"Benu": (_clean(rows), url)}


def r_euroapteek(w):
    url = "https://www.euroapteek.ee/apteegid"
    h = w.get(url).replace('\\"', '"')
    rows = [_row(m[3], m[4], m[0], m[1] + ", " + m[2]) for m in re.findall(
        r'\{"name":"([^"]+)","priority":[^{}]*?"address":"([^"]*)","city":"([^"]*)"[^{}]*?"location":(?:"[^"]*"|null)[^{}]*?"lat":"([\d.]+)","lng":"([\d.]+)"', h)]
    return {"Euroapteek": (_clean(rows), url)}


def _pharmacy_list(w, url):
    """Apotheka ja Südameapteek: apteekide nimekiri lehe struktureeritud andmetes (schema.org ItemList), aadressidega."""
    rows = []
    for blob in re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', w.get(url), flags=re.S):
        try:
            js = json.loads(blob)
        except ValueError:
            continue
        for node in (js.get("@graph") or [js]) if isinstance(js, dict) else js:
            for it in (node.get("itemListElement") or []) if isinstance(node, dict) else []:
                p = it.get("item") if isinstance(it, dict) else None
                a = p.get("address") if isinstance(p, dict) else None
                if isinstance(a, dict) and p.get("@type") == "Pharmacy" and a.get("streetAddress"):
                    rows.append((H.unescape(p.get("name") or "").title(), a["streetAddress"] + ", " + (a.get("addressLocality") or "")))
    return rows


def r_apotheka(w):
    url = "https://www.apotheka.ee/apteegid"
    return {"Apotheka": (_pharmacy_list(w, url), url)}


def r_sudameapteek(w):
    url = "https://www.sudameapteek.ee/apteegid"
    return {"Südameapteek": (_pharmacy_list(w, url), url)}


# Aadressidega nimekirjad: koordinaadid Maa- ja Ruumiameti aadressiandmete süsteemist (In-ADS).
def r_myfitness(w):
    url = "https://www.myfitness.ee/klubid/"
    h = w.get(url)
    rows = []
    for m in re.finditer(r'club-item__info', h):
        seg = h[max(0, m.start() - 6000):m.start()]
        t = re.findall(r'e-n-accordion-item-title-text[^>]*>\s*([^<]+?)\s*<', seg)
        a = re.search(r'<p>\s*([^<]+?)\s*<br', h[m.start():m.start() + 1500])
        if a:
            rows.append(("MyFitness " + (H.unescape(t[-1]) if t else ""), H.unescape(a[1])))
    return {"MyFitness": (rows, url)}


def r_ehituseabc(w):
    url = "https://www.ehituseabc.ee/ee/kauplused"
    h = w.get(url)
    rows = [("Ehituse ABC " + H.unescape(t), H.unescape(t)) for t in
            dict.fromkeys(re.findall(r'class="shop-link"[^>]*title="([^"]+)"', h))]
    return {"Ehituse ABC": (rows, url)}


def r_decora(w):
    url = "https://www.decora.ee/kauplused"
    h = w.get(url)
    rows = [("Decora " + H.unescape(c), H.unescape(a) + ", " + H.unescape(c)) for c, a in
            re.findall(r'<h2><a[^>]*>([^<]+)</a></h2>\s*<p>([^<]+)</p>', h)]
    return {"Decora": (rows, url)}


READERS = [r_coop, r_rimi, r_maxima, r_selver, r_circlek, r_jetoil, r_gym, r_euronics, r_bauhof, r_puumarket,
           r_pizzakiosk, r_benu, r_euroapteek, r_apotheka, r_sudameapteek, r_myfitness, r_ehituseabc, r_decora]
NEEDS_GEOCODE = {"MyFitness", "Ehituse ABC", "Decora", "Apotheka", "Südameapteek"}

# All the Places: ämblik -> (kett, lubatud brändid või None)
ATP = {"lidl": ("Lidl", None), "hesburger": ("Hesburger", None), "pepco": ("Pepco", None), "sinsay": ("Sinsay", None),
       "takko_fashion": ("Takko", None), "mcdonalds_ee": ("McDonald's", {"McDonald's"}),
       "burger_king_ee_lt_lv": ("Burger King", None), "hm": ("H&M", None), "newyorker": ("New Yorker", None)}


def geocode(w, addr, cache):
    """Aadress -> [lat, lon] Maa- ja Ruumiameti In-ADS teenusest (ametlik aadressiandmete süsteem)."""
    key = addr.lower().strip()
    if key in cache:
        return cache[key]
    url = "https://inaadress.maaamet.ee/inaadress/gazetteer?" + urllib.parse.urlencode({"address": addr, "results": 1})
    res = None
    try:
        js = json.loads(w.get(url, headers={"Accept": "application/json"}))
        a = (js.get("addresses") or [None])[0]
        if a:
            x, y = _num(a.get("viitepunkt_x")), _num(a.get("viitepunkt_y"))
            if x and y:
                import geo  # L-EST97 -> WGS84
                e, n = (x, y) if x < y else (y, x)  # idakoordinaat on väiksem
                lon, lat = geo.to_wgs(e, n)
                if _ok(lat, lon):
                    res = [round(lat, 6), round(lon, 6)]
    except (ValueError, urllib.error.URLError, Blocked):
        res = None
    cache[key] = res
    return res


def read_atp(w, log):
    latest = json.loads(w.get("https://data.alltheplaces.xyz/runs/latest.json"))
    base = latest["output_url"].rsplit("/", 1)[0] + "/output/"
    out = {}
    for sp, (chain, brands) in ATP.items():
        try:
            fc = json.loads(w.get(base + sp + ".geojson"))
        except Exception as e:  # noqa: BLE001
            log(f"  All the Places {sp}: {str(e)[:120]}")
            continue
        rows = []
        for f in fc.get("features", []):
            g, p = f.get("geometry") or {}, f.get("properties") or {}
            if g.get("type") != "Point" or (brands and (p.get("brand") or p.get("name")) not in brands):
                continue
            cc = (p.get("addr:country") or "").upper()
            if cc and cc != "EE":
                continue
            addr = p.get("addr:full") or ", ".join(x for x in (p.get("addr:street_address"), p.get("addr:city")) if x)
            rows.append(_row(g["coordinates"][1], g["coordinates"][0], p.get("branch") and f"{chain} {p['branch']}" or p.get("name") or chain, addr))
        out[chain] = (_clean(rows), "https://www.alltheplaces.xyz/ (" + sp + ", " + latest.get("run_id", "") + ")")
    return out


def fetch(log, prev=None, web=None, now=None):
    prev = prev or {}
    now = now or dt.datetime.now(dt.timezone.utc)
    stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    w = web or Web(log)
    cache = dict(prev.get("geocache") or {})
    chains, notes = {}, {}
    for reader in READERS:
        try:
            res = reader(w)
        except Blocked as e:
            log(f"  {reader.__name__[2:]}: {e}")
            notes[reader.__name__[2:]] = str(e)
            continue
        except Exception as e:  # noqa: BLE001
            log(f"  {reader.__name__[2:]}: lugemine ebaõnnestus: {str(e)[:160]}")
            continue
        for chain, (rows, src) in res.items():
            if chain in NEEDS_GEOCODE:
                pts = []
                for name, addr in rows:
                    ll = geocode(w, addr, cache)
                    if ll:
                        pts.append([ll[0], ll[1], name[:80], addr[:120]])
                    else:
                        log(f"  {chain}: aadressi ei leitud: {addr}")
                rows = _clean(pts)
            chains[chain] = {"rows": rows, "src": src, "at": stamp, "via": "site"}
    try:
        for chain, (rows, src) in read_atp(w, log).items():
            chains[chain] = {"rows": rows, "src": src, "at": stamp, "via": "atp"}
    except Exception as e:  # noqa: BLE001
        log(f"  All the Places: {str(e)[:160]}")
    # ebaõnnestunud või tühjad: eelmine seis, kui see pole liiga vana
    for chain, old in (prev.get("chains") or {}).items():
        if chains.get(chain, {}).get("rows"):
            continue
        try:
            age = (now - dt.datetime.strptime(old["at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)).days
        except (KeyError, ValueError):
            continue
        if age <= MAX_AGE_DAYS and old.get("rows"):
            chains[chain] = dict(old, stale=True)
    for chain in sorted(chains):
        c = chains[chain]
        log(f"  ametlik nimekiri {chain}: {len(c['rows'])} kohta{' (eelmine seis)' if c.get('stale') else ''}")
    return {"at": stamp, "chains": {k: v for k, v in chains.items() if v.get("rows")}, "geocache": cache, "blocked": notes}
