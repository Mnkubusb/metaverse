import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch_buildings  # noqa: E402


def test_osm_polygons_keeps_buildings_and_the_campus_outline():
    nodes = [{"type": "node", "id": i, "lat": 22.0 + i * 1e-4, "lon": 82.0 + i * 1e-4} for i in range(1, 6)]
    osm = {"elements": nodes + [
        {"type": "way", "id": 10, "nodes": [1, 2, 3, 1], "tags": {"building": "yes"}},
        {"type": "way", "id": fetch_buildings.CAMPUS_WAY, "nodes": [1, 2, 3, 4, 1], "tags": {"amenity": "university"}},
        {"type": "way", "id": 11, "nodes": [1, 2], "tags": {"highway": "service"}},
        {"type": "way", "id": 12, "nodes": [1, 99, 2, 3, 1], "tags": {"building": "yes"}},  # a node not in the data
    ]}
    polys = fetch_buildings.osm_polygons(osm)
    assert set(polys) == {10, 12, fetch_buildings.CAMPUS_WAY}
    assert polys[10][0] == (82.0001, 22.0001)  # (lon, lat)
    assert len(polys[12]) == 4                 # the missing node is skipped
