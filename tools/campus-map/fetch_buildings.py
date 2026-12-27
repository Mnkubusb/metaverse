#!/usr/bin/env python3
"""
Fetches the building outlines OpenStreetMap is missing on the GEC Bilaspur campus and caches
them in osm/extra-buildings.json. OSM maps only the academic block and three hostels; the
south of the campus (Girls Hostel, quarters) exists only in the machine-traced datasets that
Overture Maps publishes (Google Open Buildings, Microsoft ML Buildings), traced from
satellite imagery. The generator reads only the cached file.

Kept: outlines whose centre is inside the campus boundary (OSM way 1467767888), at least
MIN_AREA square metres (smaller ones are mostly sheds and tree crowns), not overlapping a
building OSM already has.

Run: uv run --with duckdb --with shapely python tools/campus-map/fetch_buildings.py
"""
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OSM = HERE / "osm" / "gec-bilaspur.osm.json"
OUT = HERE / "osm" / "extra-buildings.json"
RELEASE = "2026-11-18.0"
SOURCE = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/*"
CAMPUS_WAY = 1467767888
MIN_AREA = 60  # m²


def osm_polygons(osm):
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in osm["elements"] if e["type"] == "node"}
    out = {}
    for e in osm["elements"]:
        if e["type"] == "way" and ("building" in e.get("tags", {}) or e["id"] == CAMPUS_WAY):
            out[e["id"]] = [nodes[n] for n in e["nodes"] if n in nodes]
    return out


def main():
    import duckdb
    from shapely.geometry import Polygon, shape

    polys = osm_polygons(json.loads(OSM.read_text()))
    if CAMPUS_WAY not in polys:
        sys.exit(f"{OSM}: campus boundary way {CAMPUS_WAY} missing; run fetch_osm.py first")
    campus = Polygon(polys.pop(CAMPUS_WAY))
    known = [Polygon(p) for p in polys.values() if len(p) >= 4]
    w, s, e, n = campus.bounds
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    rows = con.sql(f"""
        SELECT id, ST_AsGeoJSON(geometry), sources[1].dataset
        FROM read_parquet('{SOURCE}', hive_partitioning=1)
        WHERE bbox.xmin > {w} AND bbox.xmax < {e} AND bbox.ymin > {s} AND bbox.ymax < {n}
    """).fetchall()
    m_lon = 111320.0 * math.cos(math.radians((s + n) / 2))
    kept = []
    for bid, geom, dataset in rows:
        g = shape(json.loads(geom))
        if g.geom_type != "Polygon" or dataset == "OpenStreetMap":
            continue
        area = g.area * m_lon * 110574.0
        if area < MIN_AREA or not campus.contains(g.centroid) or any(g.intersects(k) for k in known):
            continue
        kept.append({"id": bid, "source": dataset, "area": round(area),
                     "ring": [[round(x, 7), round(y, 7)] for x, y in g.exterior.coords]})
    kept.sort(key=lambda b: b["id"])
    OUT.write_text(json.dumps({"release": RELEASE, "buildings": kept}, indent=1) + "\n")
    print(f"wrote {OUT} ({len(kept)} buildings)")


if __name__ == "__main__":
    main()
