"""Elanikud kinnistu ümber: Statistikaameti rahvastiku ruutkaart (1 × 1 km ruudud, L-EST97).

Ruudu rahvaarv jaotatakse ühtlaselt 16 alamruudu (250 × 250 m) vahel ja raadiuse summa arvutatakse nende
alamruutude järgi, mille keskpunkt jääb ringi sisse. Tulemus on hinnang: Statistikaamet moonutab väikeste
ruutude arve konfidentsiaalsuse tagamiseks ja ruudu sees eeldatakse ühtlast asustust."""
import csv
import io
import math
import re
import struct
import zipfile
from array import array

PAGE = "https://www.stat.ee/en/find-statistics/spatial-data"
FALLBACK = ["https://www.stat.ee/sites/default/files/2025-10/2025_3301_0.zip"]
RADII = (2000, 5000, 15000)
SUB = 4  # alamruute ruudu küljel (250 m)
CELL = re.compile(r"1kmN(\d+)E(\d+)")


def discover(http, log):
    """Leiab Statistikaameti lehelt uusima L-EST97 ruutkaardi (failinimi <aasta>_3301*.zip)."""
    found = []
    try:
        html = http(PAGE, timeout=60, tries=2).decode("utf-8", "replace")
        for m in re.finditer(r"(?:https://www\.stat\.ee)?(/sites/default/files/(\d{4})-(\d{2})/(\d{4})_3301[^\"'\s<>]*\.zip)", html):
            found.append(("https://www.stat.ee" + m.group(1), (int(m.group(4)), int(m.group(2)), int(m.group(3)))))
    except Exception as e:  # noqa: BLE001
        log("rahvastik: Statistikaameti lehte ei saanud lugeda:", str(e)[:120])
    urls = [u for u, _ in sorted(set(found), key=lambda x: x[1], reverse=True)]
    return urls + [u for u in FALLBACK if u not in urls]


def _num(v):
    try:
        return float(str(v).strip().replace(",", ".") or 0)
    except ValueError:
        return 0.0


def _from_csv(text):
    rows = list(csv.reader(io.StringIO(text), delimiter=";"))
    head = [h.strip().upper() for h in rows[0]]
    ic = head.index("GRD_INSPIR")
    iv = next(i for i, h in enumerate(head) if h == "RAHVAARV" or h.startswith("TOTAL"))
    return [(r[ic], _num(r[iv])) for r in rows[1:] if len(r) > max(ic, iv)]


def _from_dbf(d):
    nrec, hlen, rlen = struct.unpack("<IHH", d[4:12])
    fields, p, off = [], 32, 1
    while d[p] != 0x0D:
        name, ln = d[p:p + 11].split(b"\0")[0].decode("latin-1").upper(), d[p + 16]
        fields.append((name, off, ln))
        off += ln
        p += 32
    fc = next(f for f in fields if f[0] == "GRD_INSPIR")
    fv = next(f for f in fields if f[0] == "RAHVAARV" or f[0].startswith("TOTAL"))
    out = []
    for k in range(nrec):
        rec = d[hlen + k * rlen:hlen + (k + 1) * rlen]
        if not rec or rec[:1] == b"*":
            continue
        out.append((rec[fc[1]:fc[1] + fc[2]].decode("latin-1").strip(), _num(rec[fv[1]:fv[1] + fv[2]].decode("latin-1"))))
    return out


def parse_zip(data):
    """Tagastab (seisuga kuupäev või aasta, [[ida_km, põhja_km, elanikke], ...]) ainult asustatud ruutudega."""
    z = zipfile.ZipFile(io.BytesIO(data))
    names = z.namelist()
    csvf = next((n for n in names if n.lower().endswith(".csv")), None)
    dbff = next((n for n in names if n.lower().endswith(".dbf")), None)
    if csvf:
        pairs = _from_csv(z.read(csvf).decode("utf-8-sig", "replace"))
    elif dbff:
        pairs = _from_dbf(z.read(dbff))
    else:
        raise RuntimeError("arhiivis pole CSV- ega DBF-faili")
    cells = []
    for cid, v in pairs:
        m = CELL.search(cid)
        if m and v > 0:
            cells.append([int(m.group(2)), int(m.group(1)), round(v)])
    m = re.search(r"(\d{2})(\d{2})(20\d{2})", csvf or dbff or "")
    date = f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else None
    return date, cells


def fetch(http, log):
    last = None
    for u in discover(http, log):
        try:
            date, cells = parse_zip(http(u, timeout=240, tries=3))
            if not date:
                y = re.search(r"/(\d{4})_3301", u)
                date = y.group(1) if y else None
            log("rahvastik:", u, "ruute", len(cells), "elanikke", sum(c[2] for c in cells), "seis", date)
            return {"src": u, "date": date, "cells": cells}
        except Exception as e:  # noqa: BLE001
            last = e
            log("rahvastik: fail ebaõnnestus", u, str(e)[:160])
    raise RuntimeError(f"rahvastiku ruutkaarti ei saanud: {last}")


class Index:
    """Summeerib elanikud ringis kiirelt: iga 250 m rea kohta on kumulatiivne summa."""

    def __init__(self, cells):
        cells = [c for c in cells if c[2] > 0]
        self.e0 = min(c[0] for c in cells)
        self.n0 = min(c[1] for c in cells)
        self.w = (max(c[0] for c in cells) - self.e0 + 1) * SUB
        rows = {}
        for e, n, v in cells:
            q = v / (SUB * SUB)
            for b in range(SUB):
                row = rows.setdefault((n - self.n0) * SUB + b, {})
                for a in range(SUB):
                    row[(e - self.e0) * SUB + a] = q
        self.pre = {}
        for r, row in rows.items():
            acc, arr = 0.0, array("d", [0.0]) * (self.w + 1)
            for c in range(self.w):
                acc += row.get(c, 0.0)
                arr[c + 1] = acc
            self.pre[r] = arr

    def total(self, x, y, radius):
        s = 1000.0 / SUB
        fx, fy, rr = (x - self.e0 * 1000) / s - 0.5, (y - self.n0 * 1000) / s - 0.5, radius / s
        tot = 0.0
        for r in range(math.ceil(fy - rr), math.floor(fy + rr) + 1):
            arr = self.pre.get(r)
            if arr is None:
                continue
            dx = math.sqrt(max(0.0, rr * rr - (r - fy) ** 2))
            c0, c1 = max(0, math.ceil(fx - dx)), min(self.w - 1, math.floor(fx + dx))
            if c1 >= c0:
                tot += arr[c1 + 1] - arr[c0]
        return tot

    def around(self, x, y):
        return tuple(int(round(self.total(x, y, r), -1)) for r in RADII)
