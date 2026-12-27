import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap import layout  # noqa: E402
from campusmap.geo import Feature  # noqa: E402


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]


def building(name, x0, y0, x1, y1, osm_id=1):
    return Feature(kind="building", name=name, points=rect(x0, y0, x1, y1), osm_id=osm_id)


def road_h(y, x0, x1, width=2, osm_id=50):
    return Feature(kind="road", name=None, points=[(x0, y), (x1, y)], osm_id=osm_id, width=width)


def placed(lay, key):
    return [(p.x, p.y) for p in lay.placements if p.key == key]


def test_building_ring_and_roof():
    lay = layout.build([building("CS/IT Block", 5, 5, 11, 11)], 20, 20, random.Random(1))
    # footprint 6x6 at 5..10: 20 ring cells + 16 roof cells
    ring = [p for p in lay.placements if p.key.startswith(("wall-", "wallbase-", "window-"))]
    roof = [p for p in lay.placements if p.key.startswith("roof-")]
    assert len(ring) + 2 == 20  # two bottom-edge cells are covered by the door instead
    assert len(roof) == 16
    assert all(lay.elements[p.key].layer == "wall" and lay.elements[p.key].static for p in ring)


def test_door_faces_nearest_road_and_sign_above():
    feats = [building("Canteen", 5, 5, 11, 11), road_h(13.0, 0, 20)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    assert lay.doors == [("Canteen", 7, 9)]  # bottom edge y=10, door is 2 tall → top-left at y=9
    d = lay.elements["door"]
    assert d.layer == "objects" and d.static is False and d.image_url.endswith("door.png")
    assert (7, 9) in placed(lay, "door")
    sign = [p for p in lay.placements if p.key.startswith("sign:")]
    assert len(sign) == 1 and sign[0].y == 8 and lay.signs[sign[0].key] == "Canteen"


def test_door_on_north_edge_when_road_is_north():
    feats = [building("Canteen", 5, 8, 11, 14), road_h(3.0, 0, 20)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    # north-facing doors are drawn on the bottom edge anyway (top-down art has no back doors);
    # the approach path becomes a paver strip around the building to the road.
    assert lay.doors[0][0] == "Canteen"
    assert len(placed(lay, "paver")) > 0


def test_building_without_road_still_gets_door():
    lay = layout.build([building("Lonely Hall", 5, 5, 11, 11)], 20, 20, random.Random(1))
    assert len(lay.doors) == 1 and lay.doors[0][2] == 9


def test_touching_buildings_do_not_overlap_walls():
    feats = [building("A", 2, 2, 8, 8, osm_id=1), building("B", 8, 2, 14, 8, osm_id=2)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    seen = set()
    for p in lay.placements:
        e = lay.elements[p.key]
        if e.layer != "wall":
            continue
        for dx in range(e.width):
            for dy in range(e.height):
                assert (p.x + dx, p.y + dy) not in seen
                seen.add((p.x + dx, p.y + dy))


def test_trees_skip_door_approach():
    feats = [building("Canteen", 5, 5, 11, 11), road_h(13.0, 0, 20)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    approach = {(x, y) for x in (7, 8) for y in (11, 12)}
    for key in ("tree-a", "tree-b", "lamp", "bin"):
        for (x, y) in placed(lay, key):
            h = layout.SPRITE_SIZES[key][1]
            assert (x, y + h - 1) not in approach, key


def test_unnamed_building_has_no_sign_or_door():
    lay = layout.build([building(None, 5, 5, 11, 11)], 20, 20, random.Random(1))
    assert lay.doors == [] and not any(p.key.startswith("sign:") for p in lay.placements)



def test_parking_gets_cars_and_bikes():
    car_park = Feature(kind="asphalt", name=None, points=rect(2, 2, 10, 6), osm_id=3, sub="parking")
    bike_park = Feature(kind="asphalt", name=None, points=rect(2, 10, 10, 14), osm_id=4, sub="motorcycle_parking")
    lay = layout.build([car_park, bike_park], 20, 20, random.Random(1))
    cars = [p for p in lay.placements if p.key.startswith("car-")]
    assert cars and placed(lay, "bike")
    assert all(2 <= p.x < 10 and 2 <= p.y < 6 for p in cars)


def test_door_avoids_bottom_edge_blocked_by_another_building():
    # A's widest bottom run (x 2..7) sits on top of B; only x 8..11 opens onto ground
    feats = [building("A", 2, 2, 12, 8, osm_id=1), building(None, 2, 8, 8, 12, osm_id=2), road_h(14.5, 0, 20)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    assert lay.doors == [("A", 9, 6)]


def test_gate_gets_notice_board_and_welcome_sign():
    lay = layout.build([road_h(15.5, 8, 22, width=3)], 30, 20, random.Random(1))
    assert placed(lay, "notice-board") and placed(lay, "sign-welcome")
    assert lay.elements["notice-board"].layer == "objects" and lay.elements["notice-board"].static
    assert (lay.elements["notice-board"].width, lay.elements["notice-board"].height) == (2, 2)
    assert (lay.elements["sign-welcome"].width, lay.elements["sign-welcome"].height) == (3, 2)


def test_first_hostel_gets_hostels_sign():
    feats = [building("Amarkantak Hostel", 5, 5, 11, 11), road_h(13.0, 0, 20)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    assert len(placed(lay, "sign-hostels")) == 1






def test_lamps_are_sparse():
    lay = layout.build([road_h(10.5, 0, 60, width=3)], 60, 20, random.Random(1))
    assert 0 < len(placed(lay, "lamp")) <= 12


def test_roof_uses_edge_and_corner_tiles():
    lay = layout.build([building("Hall", 2, 2, 10, 10)], 20, 20, random.Random(1))
    keys = {p.key for p in lay.placements if p.key.startswith("roof-")}
    assert {"roof-a-tl", "roof-a-t", "roof-a-tr", "roof-a-l", "roof-a-r", "roof-a-bl", "roof-a-b", "roof-a-br", "roof-a"} <= keys
    assert (3, 3) in placed(lay, "roof-a-tl") and (8, 8) in placed(lay, "roof-a-br") and (5, 5) in placed(lay, "roof-a")


def test_no_grass_placements_renderer_paints_the_base():
    lay = layout.build([road_h(10.5, 2, 18, width=3)], 20, 20, random.Random(1))
    assert placed(lay, "grass") == [] and placed(lay, "grass-tuft") == []


def test_gate_pillars_never_block_road():
    # a 3-wide road whose lowest row is narrower than the rows above it
    feats = [road_h(15.5, 4, 16, width=3), Feature(kind="road", name=None, points=[(10, 15.5), (10, 19)], osm_id=8, width=2)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    grid = layout.paint(feats, 20, 20)
    roads = set(grid.find("road"))
    for (x, y) in placed(lay, "gate-pillar"):
        assert (x, y + 1) not in roads


def test_touching_buildings_pass_validate(tmp_path):
    from campusmap import emit
    feats = [building("A", 2, 2, 8, 8, osm_id=1), building("B", 8, 2, 14, 8, osm_id=2), road_h(12.0, 0, 20)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    for e in lay.elements.values():
        (tmp_path / e.image_url.rsplit("/", 1)[-1]).write_bytes(b"")
    assert emit.validate(lay, tmp_path) == []


def test_roads_are_rendered_tiles_not_autotiled():
    feats = [Feature(kind="road", name=None, points=[(2, 2), (18, 18)], osm_id=7, width=3)]
    lay = layout.build(feats, 20, 20, random.Random(1))
    keys = {p.key for p in lay.placements}
    assert any(k.startswith("road:") for k in keys)
    assert not any(k in keys for k in ("road-h", "road-v", "road-x", "road-plain", "sidewalk"))
    rk = next(k for k in keys if k.startswith("road:"))
    assert lay.elements[rk].layer == "floor" and lay.elements[rk].image_url.startswith("/campus/road-")
    assert lay.road_tiles  # hash -> png bytes, written by generate.py


def test_forest_fills_grass_away_from_roads_and_buildings():
    feats = [road_h(20.5, -2, 42, width=3), building("Hall", 10, 5, 20, 12)]  # road runs off both edges
    lay = layout.build(feats, 40, 40, random.Random(1))
    trees = [(p.x, p.y) for p in lay.placements if p.key in ("tree-a", "tree-b")]
    assert len(trees) > 60  # the open south half is forest
    # no tree stands on the road or its sidewalk, nor on the building's surroundings (tree bottom row = y + 1)
    for (x, y) in trees:
        assert not (18 <= y + 1 <= 22), (x, y)
        assert not (9 <= x <= 20 and 4 <= y + 1 <= 12), (x, y)  # not touching the building


def test_forest_uses_dense_canopy_blocks():
    feats = [road_h(20.5, -2, 42, width=3)]
    lay = layout.build(feats, 40, 40, random.Random(1))
    blocks = [p for p in lay.placements if p.key.startswith("forest-")]
    assert len(blocks) > 40
    sizes = set()
    for p in blocks:
        e = lay.elements[p.key]
        assert (e.layer, e.static) == ("wall", True)
        sizes.add((e.width, e.height))
    assert sizes == {(6, 6), (3, 3)}  # deep forest in big blocks, its edges in small ones
    covered = set()
    for p in blocks:
        e = lay.elements[p.key]
        for dx in range(e.width):
            for dy in range(e.height):
                assert (p.x + dx, p.y + dy) not in covered  # blocks never overlap
                covered.add((p.x + dx, p.y + dy))
                assert not (15 <= p.y + dy <= 25)             # margin around the road stays open


def test_gate_and_spawn_sit_on_the_road_nearest_the_main_building():
    feats = [
        building("Main Building", 10, 4, 22, 12),
        road_h(16.5, -2, 42, width=3),   # passes right below the Main Building door
        road_h(36.5, -2, 42, width=3),   # a road at the very south, which must NOT win
    ]
    lay = layout.build(feats, 40, 40, random.Random(1))
    name, dx, dy = next(d for d in lay.doors if d[0] == "Main Building")
    sx, sy = lay.spawn
    assert abs(sx - (dx + 1)) <= 4 and 13 <= sy <= 18, lay.spawn
    arch = next(p for p in lay.placements if p.key == "gate-arch")
    assert abs(arch.y - sy) <= 5


def test_gate_props_stand_on_grass_or_sidewalk_only():
    parking = Feature(kind="asphalt", name=None, points=rect(2, 10, 20, 14), osm_id=3, sub="parking")
    feats = [building("Main Building", 10, 2, 22, 8), road_h(15.5, -2, 42, width=3), parking]
    lay = layout.build(feats, 40, 30, random.Random(1))
    grid = layout.paint(feats, 40, 30)
    for p in lay.placements:
        if p.key in ("gate-pillar", "flag", "sign-welcome", "notice-board"):
            e = lay.elements[p.key]
            for dx in range(e.width):
                assert grid.get(p.x + dx, p.y + e.height - 1) in ("grass", "sidewalk"), (p.key, p.x, p.y)


def test_outlines_sharing_an_id_are_one_building():
    from campusmap.geo import Feature
    a = Feature(kind="building", name="Girls Hostel", points=[(5, 5), (10, 5), (10, 10), (5, 10), (5, 5)], osm_id=7)
    b = Feature(kind="building", name="Girls Hostel", points=[(10, 5), (15, 5), (15, 10), (10, 10), (10, 5)], osm_id=7)
    lay = layout.build([a, b, road_h(14.5, -2, 32, width=3)], 30, 20, random.Random(1))
    assert [d[0] for d in lay.doors] == ["Girls Hostel"]  # one door, one sign
    spots = [(p.x, p.y, p.area) for p in lay.placements if lay.elements[p.key].layer == "wall"]
    assert len(spots) == len(set(spots))  # nothing placed twice
    covered = {(p.x, p.y) for p in lay.placements if p.key.startswith(("wall-", "roof-", "wallbase-", "window-"))}
    assert (6, 6) in covered and (14, 6) in covered  # both outlines are part of it


def test_blue_sheet_roof_uses_the_white_buildings_walls():
    b = building("CS/IT Annexe", 5, 5, 13, 11)
    b.style = "e"
    lay = layout.build([b, road_h(14.0, 0, 20)], 20, 20, random.Random(1))
    keys = {p.key for p in lay.placements}
    assert {"roof-e", "roof-e-tl", "roof-e-b", "wall-d", "wallbase-d", "window-d"} <= keys
    assert not {"wall-e", "wallbase-e", "window-e"} & keys
    assert lay.elements["roof-e"].layer == "wall" and lay.elements["roof-e"].static
    assert all(k in layout.SPRITE_SIZES for k in keys if k.startswith(("roof-", "wall")))


def test_shelter_is_all_roof_blocks_and_has_no_door():
    shed = Feature(kind="building", name=None, points=rect(5, 5, 11, 7), osm_id=3, sub="shelter", style="e")
    thin = Feature(kind="building", name=None, points=rect(5, 10, 11, 11), osm_id=4, sub="shelter", style="e")
    lay = layout.build([shed, thin, road_h(15.0, 0, 20)], 20, 20, random.Random(1))
    cells = {(p.x, p.y): p.key for p in lay.placements if p.key.startswith("roof-e")}
    assert set(cells) == {(x, y) for x in range(5, 11) for y in (5, 6, 10)}
    assert cells[5, 5] == "roof-e-tl" and cells[10, 6] == "roof-e-br"
    assert all(lay.elements[k].static for k in cells.values())
    assert not lay.doors and not [p for p in lay.placements if p.key.startswith(("wall", "window"))]


def test_vehicles_dont_park_inside_a_shelter():
    lot = Feature(kind="asphalt", name=None, points=rect(4, 4, 16, 12), osm_id=5, sub="motorcycle_parking")
    shed = Feature(kind="building", name=None, points=rect(5, 5, 11, 7), osm_id=3, sub="shelter", style="e")
    lay = layout.build([lot, shed, road_h(15.0, 0, 20)], 20, 20, random.Random(1))
    bikes = placed(lay, "bike")
    assert bikes and not [b for b in bikes if 5 <= b[0] < 11 and 5 <= b[1] < 7]


def test_narrow_blue_annexe_shows_its_roof():
    annexe = Feature(kind="building", name=None, points=rect(5, 5, 7, 11), osm_id=3, style="e", storeys=1)
    lay = layout.build([annexe, road_h(15.0, 0, 20)], 20, 20, random.Random(1))
    assert len([p for p in lay.placements if p.key.startswith("roof-e")]) == 12
    assert not [p for p in lay.placements if p.key.startswith("wall")]


def test_vehicles_keep_off_the_pavement_and_out_of_the_shed_next_to_them():
    lot = Feature(kind="asphalt", name=None, points=rect(2, 4, 22, 14), osm_id=5, sub="parking")
    bikes = Feature(kind="asphalt", name=None, points=rect(24, 4, 38, 14), osm_id=6, sub="motorcycle_parking")
    sheds = [Feature(kind="building", name=None, points=rect(x, 7, x + 6, 9), osm_id=i, sub="shelter", style="e") for i, x in ((3, 8), (4, 28))]
    lay = layout.build([lot, bikes, *sheds, road_h(15.0, 0, 40)], 40, 20, random.Random(1))
    parked = [p for p in lay.placements if p.key.startswith("car-") or p.key == "bike"]
    assert len(parked) > 6
    for p in parked:
        for x in range(p.x - 1, p.x + lay.elements[p.key].width + 1):
            for y in range(p.y - 1, p.y + 2):
                assert not lay.grid.get(x, y).startswith(("building", "road", "sidewalk")), (p.key, p.x, p.y)


def test_a_ring_of_trees_leaves_a_way_in():
    from campusmap import reach
    lay = layout.Layout(30, 30)
    ring = [(x, y) for x in range(5, 20) for y in range(5, 20) if x in (5, 19) or y in (5, 19)]
    for x, y in ring:
        lay.put("tree-a", x, y - 1)
    lay.spawn = (1, 1)
    before = reach.reachable_count(lay)
    layout.open_pockets(lay)
    assert reach.reachable_count(lay) == before + 13 * 13 + 1
    assert len(lay.placements) == len(ring) - 1  # one tree gone, no more
    # walls stay, and so do pockets too small to matter
    lay = layout.Layout(30, 30)
    for x, y in ring:
        lay.put("wall-a", x, y)
    for x, y in ((25, 24), (24, 25), (26, 25), (25, 26)):
        lay.put("tree-a", x, y - 1)
    lay.spawn = (1, 1)
    n = len(lay.placements)
    layout.open_pockets(lay)
    assert len(lay.placements) == n


def test_no_vehicle_stands_in_the_gate():
    lay = layout.Layout(40, 30)
    grid = layout.paint([road_h(15.5, 10, 15, width=3)], 40, 30)
    layout.main_gate(lay, grid)
    arch = next(p for p in lay.placements if p.key == "gate-arch")
    w = lay.elements["gate-arch"].width
    foot = arch.y + 1  # the row its pillars stand on

    lay = layout.Layout(40, 30)
    lay.put("car-h-green", arch.x + w - 1, foot - 1)  # inside the right pillar
    lay.put("bike", arch.x, foot)                     # inside the left one
    lay.put("car-h-gray", arch.x + w + 2, foot - 1)   # clear of it
    lay.put("tree-a", arch.x, foot - 6)
    layout.main_gate(lay, grid)
    kept = [p.key for p in lay.placements]
    assert "car-h-green" not in kept and "bike" not in kept
    assert "car-h-gray" in kept and "tree-a" in kept


def test_a_clearing_behind_another_clearing_opens_too():
    from campusmap import reach
    # two rooms of trees side by side; the first scanned touches open ground nowhere a single tree wide
    lay = layout.Layout(40, 40)
    for x in range(5, 30):
        for y in range(5, 16):
            if x in (5, 29) or y in (5, 15) or x == 17:
                lay.put("wall-a" if x < 17 else "tree-a", x, y if x < 17 else y - 1)
    lay.spawn = (1, 1)
    before = reach.reachable_count(lay)
    layout.open_pockets(lay)
    assert reach.reachable_count(lay) == before + 11 * 9 * 2 + 2  # both rooms and one tree out of each side
    n = len(lay.placements)
    layout.open_pockets(lay)
    assert len(lay.placements) == n


def test_the_campus_has_no_clearing_shut_off_by_one_tree():
    import json, pathlib
    path = pathlib.Path(__file__).resolve().parents[3] / "packages/db/prisma/maps/gec-bilaspur.json"
    data = json.loads(path.read_text())
    m, els = data["map"], {e["id"]: e for e in data["elements"]}
    lay = layout.Layout(m["width"], m["height"])
    for p in data["placements"]:
        e = els[p["elementId"]]
        if p.get("area", "main") == "main" and e["static"]:
            key = p["elementId"].removeprefix("campus-")
            lay.put(key, p["x"], p["y"], w=e["width"], h=e["height"], image_url=e["imageUrl"])
            lay.elements[key].layer, lay.elements[key].static = e["layer"], True
    lay.spawn = (m["spawnX"], m["spawnY"])
    n = len(lay.placements)
    assert n > 1000
    layout.open_pockets(lay)
    assert len(lay.placements) == n
