"""Overture Mapsi avaandmed (places): kettide asukohad Eestis.

Andmed on avalikus S3 hoidlas (Overture Maps Foundation, CDLA Permissive 2.0). DuckDB loeb parquet-failidest ainult Eesti
piirkonna ridu. Uus väljalase ilmub umbes kord kuus, seega hoitakse tulemust olekufailis ja laaditakse uuesti ainult siis,
kui väljalase on muutunud. Kui duckdb puudub või päring ebaõnnestub, kasutatakse eelmist seisu.
"""
import chains

BUCKET = "s3://overturemaps-us-west-2/release"
BBOX = (21.6, 57.5, 28.25, 59.75)  # lääs, lõuna, ida, põhi


def _connect():
    import duckdb  # paigaldatakse töövoos; testides puudub
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    return con


def latest_release(con):
    rels = [r[0] for r in con.execute(
        f"SELECT DISTINCT regexp_extract(file, 'release/([^/]+)/', 1) FROM glob('{BUCKET}/*/theme=places/type=place/*.parquet')").fetchall()]
    rels = sorted(r for r in rels if r)
    if not rels:
        raise RuntimeError("Overture väljalaset ei leitud")
    return rels[-1]


def fetch(log, prev=None):
    """Tagastab {"release", "rows": [[nimi, bränd, kategooria, kindlus, olek, lat, lon], ...]} ainult tuntud kettide kohtadega."""
    try:
        con = _connect()
    except ImportError:
        log("Overture: duckdb puudub, kasutan eelmist seisu")
        return prev
    rel = latest_release(con)
    if prev and prev.get("release") == rel and prev.get("rows") and prev.get("chains") == chains.VERSION:
        log("Overture: väljalase", rel, "on juba olemas")
        return prev
    src = f"read_parquet('{BUCKET}/{rel}/theme=places/type=place/*.parquet')"
    cols = {r[0] for r in con.execute(f"DESCRIBE SELECT * FROM {src} LIMIT 0").fetchall()}
    cat = "basic_category" if "basic_category" in cols else "categories.primary"
    st = "operating_status" if "operating_status" in cols else "NULL"
    w, s, e, n = BBOX
    rows = con.execute(f"""SELECT names.primary, brand.names.primary, {cat}, confidence, {st},
                                  (bbox.ymin + bbox.ymax) / 2, (bbox.xmin + bbox.xmax) / 2, addresses[1].country
                           FROM {src} WHERE bbox.xmin > {w} AND bbox.xmax < {e} AND bbox.ymin > {s} AND bbox.ymax < {n}""").fetchall()
    keep = []
    for name, brand, c, conf, status, lat, lon, country in rows:
        if country != "EE" or not name:
            continue
        if chains.chain_for([name, brand], ov_cat=c):
            keep.append([name, brand, c, round(conf or 0, 2), status, round(lat, 6), round(lon, 6)])
    log("Overture:", rel, "kohti", len(rows), "kettide kohti", len(keep))
    if len(keep) < 500:
        raise RuntimeError(f"Overture: liiga vähe kettide kohti ({len(keep)})")
    return {"release": rel, "rows": keep, "chains": chains.VERSION}
