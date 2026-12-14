import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap import geo  # noqa: E402


def test_projector_origin_and_scale():
    p = geo.Projector((82.0, 22.0, 82.01, 22.01))
    x, y = p.to_tile(22.01, 82.0)  # NW corner
    assert (round(x), round(y)) == (geo.MARGIN, geo.MARGIN)
    # 3 m east ≈ one tile
    dlon = 3.0 / (111320 * math.cos(math.radians(22.005)))
    x2, _ = p.to_tile(22.01, 82.0 + dlon)
    assert abs((x2 - x) - 1.0) < 0.01
    # 3 m south ≈ one tile, y grows downward
    dlat = 3.0 / 111320
    _, y2 = p.to_tile(22.01 - dlat, 82.0)
    assert abs((y2 - y) - 1.0) < 0.01


def test_projector_size_includes_margin():
    p = geo.Projector((82.0, 22.0, 82.001, 22.001))
    inner_h = 0.001 * 111320 / 3
    assert p.height == math.ceil(inner_h) + 2 * geo.MARGIN


def square(nid0, lat, lon, d=0.0001):
    nodes = [
        {"type": "node", "id": nid0, "lat": lat, "lon": lon},
        {"type": "node", "id": nid0 + 1, "lat": lat, "lon": lon + d},
        {"type": "node", "id": nid0 + 2, "lat": lat - d, "lon": lon + d},
        {"type": "node", "id": nid0 + 3, "lat": lat - d, "lon": lon},
    ]
    return nodes, [nid0, nid0 + 1, nid0 + 2, nid0 + 3, nid0]


def test_load_features_classifies_tags():
    nodes, ring = square(1, 22.001, 82.0)
    osm = {"elements": nodes + [
        {"type": "way", "id": 10, "nodes": ring, "tags": {"building": "college", "name": "GEC Bilaspur CS/IT/ET&T Building"}},
        {"type": "way", "id": 11, "nodes": ring[:2], "tags": {"highway": "service"}},
        {"type": "way", "id": 12, "nodes": ring[:2], "tags": {"highway": "residential"}},
        {"type": "way", "id": 13, "nodes": ring, "tags": {"leisure": "garden"}},
        {"type": "way", "id": 14, "nodes": ring, "tags": {"leisure": "pitch"}},
        {"type": "way", "id": 15, "nodes": ring, "tags": {"amenity": "parking"}},
        {"type": "way", "id": 16, "nodes": ring, "tags": {"amenity": "motorcycle_parking"}},
        {"type": "way", "id": 17, "nodes": ring, "tags": {"amenity": "college", "name": "Electrical Quadrangle"}},
        {"type": "way", "id": 18, "nodes": ring, "tags": {"amenity": "college"}},
        {"type": "way", "id": 19, "nodes": ring, "tags": {"amenity": "university", "name": "Guru Ghasidas"}},
    ]}
    feats = geo.load_features(osm, geo.Projector((82.0, 22.0, 82.001, 22.001)))
    by_id = {f.osm_id: f for f in feats}
    assert by_id[10].kind == "building" and by_id[10].name == "CS/IT Block"
    assert by_id[11].kind == "road" and by_id[11].width == 2
    assert by_id[12].kind == "road" and by_id[12].width == 3
    assert by_id[13].kind == "lawn"
    assert by_id[14].kind == "court"
    assert by_id[15].kind == "asphalt" and by_id[15].sub == "parking"
    assert by_id[16].kind == "asphalt" and by_id[16].sub == "motorcycle_parking"
    assert by_id[17].kind == "lawn"  # planted quadrangle (corrections.QUADS)
    assert 18 not in by_id and 19 not in by_id


def test_load_features_skips_missing_nodes():
    nodes, ring = square(1, 22.001, 82.0)
    ring_with_gap = ring[:2] + [999] + ring[2:]
    osm = {"elements": nodes + [{"type": "way", "id": 10, "nodes": ring_with_gap, "tags": {"building": "yes"}}]}
    feats = geo.load_features(osm, geo.Projector((82.0, 22.0, 82.001, 22.001)))
    assert len(feats) == 1 and len(feats[0].points) == 5


def test_load_features_drops_degenerate_ways():
    nodes, ring = square(1, 22.001, 82.0)
    osm = {"elements": nodes + [{"type": "way", "id": 10, "nodes": [1, 999, 998], "tags": {"building": "yes"}}]}
    assert geo.load_features(osm, geo.Projector((82.0, 22.0, 82.001, 22.001))) == []


def test_display_name_alias_and_passthrough():
    assert geo.display_name("Amarkantak Boys Hostel GEC") == "Amarkantak Hostel"
    assert geo.display_name("Unknown Hall") == "Unknown Hall"
    assert geo.display_name(None) is None


def test_projector_rotation_turns_a_diagonal_into_a_vertical():
    import math as m
    p0 = geo.Projector((82.0, 22.0, 82.01, 22.01))
    p45 = geo.Projector((82.0, 22.0, 82.01, 22.01), angle=45)
    # two points on a NE-SW diagonal in the unrotated projection
    a, b = (22.002, 82.002), (22.008, 82.008 / 1 if False else 82.002 + 0.006 / p0.cos)
    ax, ay = p0.to_tile(*a); bx, by = p0.to_tile(*b)
    assert abs((bx - ax) + (by - ay)) < 0.5            # 45° in tile space (y grows down)
    rx, ry = p45.to_tile(*a); sx, sy = p45.to_tile(*b)
    assert abs(sx - rx) < 0.5 and sy < ry               # now vertical, b above a
    assert p45.width > p0.width and p45.height > p0.height  # rotated bbox needs a bigger map


def campus_osm():
    """A campus outline over the west half of a 0.002-degree box, a building and a campus road
    inside it, a building and a campus road outside it, and a public road crossing both."""
    _, outline = square(100, 22.002, 82.0, d=0.002)
    outline_nodes = [
        {"type": "node", "id": 100, "lat": 22.002, "lon": 82.0},
        {"type": "node", "id": 101, "lat": 22.002, "lon": 82.001},
        {"type": "node", "id": 102, "lat": 22.0, "lon": 82.001},
        {"type": "node", "id": 103, "lat": 22.0, "lon": 82.0},
    ]
    in_nodes, in_ring = square(1, 22.0015, 82.0003)
    far_nodes, far_ring = square(10, 22.0015, 82.0015)
    road_nodes = [
        {"type": "node", "id": 200, "lat": 22.001, "lon": 82.0002}, {"type": "node", "id": 201, "lat": 22.001, "lon": 82.0008},
        {"type": "node", "id": 202, "lat": 22.001, "lon": 82.0012}, {"type": "node", "id": 203, "lat": 22.001, "lon": 82.0018},
    ]
    return {"elements": outline_nodes + in_nodes + far_nodes + road_nodes + [
        {"type": "way", "id": geo.CAMPUS_WAY, "nodes": outline, "tags": {"amenity": "university", "name": "GEC"}},
        {"type": "way", "id": 20, "nodes": in_ring, "tags": {"building": "yes"}},
        {"type": "way", "id": 21, "nodes": far_ring, "tags": {"building": "university"}},
        {"type": "way", "id": 22, "nodes": [200, 201], "tags": {"highway": "service"}},
        {"type": "way", "id": 23, "nodes": [202, 203], "tags": {"highway": "service"}},
        {"type": "way", "id": 24, "nodes": [200, 203], "tags": {"highway": "tertiary"}},
    ]}


def test_load_features_keeps_only_the_campus():
    feats = geo.load_features(campus_osm(), geo.Projector((82.0, 22.0, 82.002, 22.002)))
    ids = {f.osm_id for f in feats}
    assert 20 in ids and 22 in ids         # building and campus road inside the outline
    assert 21 not in ids and 23 not in ids  # a neighbour's building and road
    assert 24 in ids                        # public road along the campus: drawn even outside it


def extra_ring(lat, lon, d=0.0001):
    return [[lon, lat], [lon + d, lat], [lon + d, lat - d], [lon, lat - d], [lon, lat]]


def test_extra_buildings_named_merged_and_clipped(monkeypatch):
    monkeypatch.setitem(geo.EXTRA, "gh-1", "Girls Hostel")
    monkeypatch.setitem(geo.EXTRA, "gh-2", "Girls Hostel")
    extra = {"buildings": [
        {"id": "gh-1", "ring": extra_ring(22.0015, 82.0002)},
        {"id": "gh-2", "ring": extra_ring(22.0015, 82.0004)},
        {"id": "q-1", "ring": extra_ring(22.0005, 82.0005)},
        {"id": "far", "ring": extra_ring(22.0015, 82.0015)},  # outside the campus outline
    ]}
    feats = geo.load_features(campus_osm(), geo.Projector((82.0, 22.0, 82.002, 22.002)), extra)
    added = [f for f in feats if f.osm_id >= geo.EXTRA_ID]
    assert len(added) == 3
    hostel = [f for f in added if f.name == "Girls Hostel"]
    assert len(hostel) == 2 and hostel[0].osm_id == hostel[1].osm_id  # two outlines, one building
    quarters = next(f for f in added if f.name is None)
    assert quarters.storeys == 1 and quarters.osm_id != hostel[0].osm_id
    assert hostel[0].storeys == 0  # named: floors come from corrections.FLOORS


def test_inside_point_in_polygon():
    sq = [(0, 0), (1, 0), (1, 1), (0, 1)]
    assert geo.inside(sq, 0.5, 0.5) and not geo.inside(sq, 1.5, 0.5)
