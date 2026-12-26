"""What the campus takes from pictures of the college itself (corrections.py): its real gate, which
building has how many floors, where the ways in are, the hedge round the garden, a look per building."""
import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap import areas, corrections, geo, layout, reach, scene  # noqa: E402
from campusmap.geo import Feature  # noqa: E402


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]


def building(name, x0, y0, x1, y1, osm_id=1):
    return Feature(kind="building", name=name, points=rect(x0, y0, x1, y1), osm_id=osm_id)


def road(points, osm_id=50, width=3):
    return Feature(kind="road", name=None, points=points, osm_id=osm_id, width=width)


def one(lay, key):
    found = [p for p in lay.placements if p.key == key]
    assert len(found) == 1, (key, found)
    return found[0]


def small(**kw):
    feats = [building("Main Building", 20, 4, 34, 12), road([(-2, 18.5), (52, 18.5)]), road([(10.5, 18.5), (10.5, 52)], 51)]
    return layout.build(feats, 50, 50, random.Random(1), **kw)


# ---------------------------------------------------------------- gate

def test_the_gate_stands_where_it_is_told_and_the_spawn_stays_by_the_main_building():
    lay = small(gate=(10.5, 40))
    arch = one(lay, "gate-arch")
    assert arch.x <= 10 < arch.x + lay.elements["gate-arch"].width and 34 <= arch.y <= 40
    assert abs(lay.spawn[1] - 18) <= 2 and abs(lay.spawn[0] - 27) <= 6, lay.spawn
    board = one(lay, "notice-board")  # read by people arriving, so near them and not at the gate
    assert abs(board.x - lay.spawn[0]) <= 10 and abs(board.y - lay.spawn[1]) <= 8


def test_the_gate_can_be_walked_through_and_its_walls_only_stand_beside_the_road():
    lay = small(gate=(10.5, 40))
    seen = reach.reachable(lay)
    assert any((x, 46) in seen for x in range(8, 14))  # past the gate
    roads = set(lay.grid.find("road")) | set(lay.grid.find("sidewalk"))
    g = lay.gate
    assert g["left"] and g["right"]
    walls = {(p.x, p.y) for p in lay.placements if p.key == layout.GATE_WALL}
    assert walls and not walls & set(lay.grid.find("road"))
    blocked = reach.blocked_tiles(lay)
    assert walls <= blocked
    assert len(walls) == g["left"] + g["right"] and roads


def test_a_gate_across_a_slanting_road_has_both_pillars_and_walls():
    feats = [building("Main Building", 20, 4, 34, 12), road([(-2, 18.5), (52, 18.5)]), road([(8, 18.5), (24, 52)], 51)]
    lay = layout.build(feats, 50, 50, random.Random(1), gate=(18.5, 40))
    roads, g = set(lay.grid.find("road")), lay.gate
    pillars = sorted(p.x for p in lay.placements if p.key == "gate-pillar")
    assert [x + 0.5 for x in pillars] == [g["x0"], g["x1"]]
    assert g["left"] and g["right"] and (int(g["x0"]), int(g["z"])) not in roads and (int(g["x1"]), int(g["z"])) not in roads


def test_the_gate_wall_stops_at_another_roads_pavement():
    feats = [building("Main Building", 20, 4, 34, 12), road([(-2, 18.5), (52, 18.5)]), road([(10.5, 18.5), (10.5, 52)], 51),
             road([(18, 24), (18, 52)], 52)]
    lay = layout.build(feats, 50, 50, random.Random(1), gate=(10.5, 40))
    pavement = {c for c in lay.grid.find("sidewalk") if c[0] > 14}
    walls = {(p.x, p.y) for p in lay.placements if p.key == layout.GATE_WALL and p.y > 30}
    assert walls and not walls & pavement


def test_a_gate_at_the_edge_of_the_map_keeps_what_fits():
    feats = [building("Main Building", 20, 4, 34, 12), road([(-2, 18.5), (52, 18.5)]), road([(1.5, 18.5), (1.5, 52)], 51)]
    lay = layout.build(feats, 50, 50, random.Random(1), gate=(1.5, 49))
    for p in lay.placements:
        e = lay.elements[p.key]
        assert 0 <= p.x and p.x + e.width <= 50 and 0 <= p.y and p.y + e.height <= 50, p


def test_without_a_place_for_it_the_gate_is_where_it_was():
    lay = small()
    assert abs(one(lay, "gate-arch").y - lay.spawn[1]) <= 5 and lay.gate is None


def test_the_scene_says_the_gate_is_an_iron_one_with_its_hindi_board():
    lay = small(gate=(10.5, 40))
    arch = next(p for p in scene.build(lay, "t")["props"] if p["k"] == "gate-arch")
    assert arch["t"] == corrections.GATE_BOARD
    assert arch["gate"] == lay.gate and arch["gate"]["x0"] < 10.5 < arch["gate"]["x1"]
    plain = next(p for p in scene.build(small(), "t")["props"] if p["k"] == "gate-arch")
    assert plain["t"] == "GEC BILASPUR" and "gate" not in plain


# ---------------------------------------------------------------- ways in

def test_a_door_can_be_put_at_the_real_way_in():
    b = [building("CS/IT Block", 5, 5, 25, 11), road([(-2, 15.5), (42, 15.5)])]
    plain = layout.build(b, 40, 25, random.Random(1)).doors[0]
    lay = layout.build(b, 40, 25, random.Random(1), doors={"CS/IT Block": (8.2, 11)})
    assert lay.doors[0][1] == 7 and plain[1] != 7 and lay.doors[0][2] == plain[2]
    far = layout.build(b, 40, 25, random.Random(1), doors={"CS/IT Block": (90, 11)}).doors[0]
    assert 5 <= far[1] <= 23  # never off the building
    lay2 = layout.build(b, 40, 25, random.Random(1), doors={"Someone Else": (8, 11)})
    assert lay2.doors[0] == plain


def test_a_door_goes_to_the_run_of_wall_at_its_place_even_a_short_one():
    porch = Feature(kind="building", name="CS/IT Block", osm_id=1,
                    points=[(5, 5), (25, 5), (25, 11), (21, 11), (21, 12), (17, 12), (17, 11), (5, 11), (5, 5)])
    lay = layout.build([porch, road([(-2, 16.5), (42, 16.5)])], 40, 25, random.Random(1), doors={"CS/IT Block": (19, 12)})
    assert lay.doors == [("CS/IT Block", 18, 10)]


def front_campus(**kw):
    feats = [building("Main Building", 10, 5, 24, 14), road([(-2, 19.5), (42, 19.5)]), road([(6.5, 0), (6.5, 19.5)], 51, 2)]
    return layout.build(feats, 40, 30, random.Random(1), fronts={"Main Building": (10, 11)}, **kw)


def test_a_front_door_in_the_west_wall_lets_people_in_and_out():
    lay = front_campus()
    assert lay.fronts == {"Main Building": (9, 10)}  # the two tiles outside the wall, rows 10 and 11
    areas.RoomBuilder(lay).build()
    mats = {(p.x, p.y) for p in lay.placements if p.key == "door-in" and p.area == "main"}
    assert (9, 11) in mats and (9, 10) not in mats and len(mats) == 3  # the open half; the south door still works
    outs = {p.to for p in lay.placements if p.key == "door-out"}
    assert outs == {("main", 8, 11)}  # people leave by the front
    seen = reach.reachable(lay)
    assert (8, 11) in seen and {(9, 10), (9, 11)} <= seen
    assert (8, 11) not in mats


def test_a_front_that_meets_no_wall_is_left_out():
    feats = [building("Main Building", 10, 5, 24, 14), road([(-2, 19.5), (42, 19.5)])]
    for at in ((10, 25), (0, 2)):
        lay = layout.build(feats, 40, 30, random.Random(1), fronts={"Main Building": at})
        assert lay.fronts == {}
    west = [building("Main Building", 0, 5, 24, 14), road([(-2, 19.5), (42, 19.5)])]
    assert layout.build(west, 40, 30, random.Random(1), fronts={"Main Building": (0, 9)}).fronts == {}  # no room outside


def test_nothing_is_planted_or_parked_in_front_of_the_front_door():
    lay = front_campus()
    blocked = reach.blocked_tiles(lay)
    assert not blocked & {(x, y) for x in (8, 9) for y in (10, 11)}


def test_the_scene_carries_fronts_and_looks():
    lay = front_campus()
    f = next(f for f in scene.build(lay, "t")["features"] if f.get("n") == "Main Building")
    assert f["front"] == [9, 10] and f["look"] == corrections.LOOK["Main Building"]
    lay = layout.build([building("Some Hall", 5, 5, 15, 11), road([(-2, 15.5), (42, 15.5)])], 40, 25, random.Random(1))
    f = next(f for f in scene.build(lay, "t")["features"] if f.get("n") == "Some Hall")
    assert "front" not in f and "look" not in f and "shows" not in f


# ---------------------------------------------------------------- garden

def garden(**kw):
    lawn = Feature(kind="lawn", name="Shubhash Garden", points=rect(8, 6, 22, 16), osm_id=9)
    return layout.build([lawn, road([(-2, 20.5), (42, 20.5)])], 40, 30, random.Random(1), **kw)


def test_the_hedge_goes_all_the_way_round_the_garden_but_for_its_gate():
    lay = garden(hedged={"Shubhash Garden": (22, 13)})
    hedge = {(p.x, p.y) for p in lay.placements if p.key == "hedge"}
    edge = {(x, y) for x in range(8, 22) for y in range(6, 16) if x in (8, 21) or y in (6, 15)}
    gap = edge - hedge
    assert hedge <= edge and gap == {(21, 12), (21, 13)}
    seen = reach.reachable(lay)
    assert (15, 11) in seen
    # the gate is the only way in
    for x, y in gap:
        lay.put("hedge", x, y)
    assert (15, 11) not in reach.reachable(lay)


def test_nothing_else_stands_in_the_hedge_or_the_garden_gate():
    lay = garden(hedged={"Shubhash Garden": (22, 13)})
    spots = {}
    for p in lay.placements:
        e = lay.elements[p.key]
        if e.layer == "floor":
            continue
        for dx in range(e.width):
            for dy in range(e.height):
                spots.setdefault((p.x + dx, p.y + dy), []).append(p.key)
    for (x, y), keys in spots.items():
        assert not ("hedge" in keys and len(keys) > 1), (x, y, keys)
        assert (x, y) not in {(21, 12), (21, 13), (22, 12), (22, 13), (20, 12), (20, 13)}, keys


def test_other_lawns_and_no_corrections_stay_open():
    assert not [p for p in garden().placements if p.key == "hedge"]
    assert not [p for p in garden(hedged={"Somewhere": (1, 1)}).placements if p.key == "hedge"]


def test_the_scene_tells_the_garden_gate():
    f = next(f for f in scene.build(garden(hedged={"Shubhash Garden": (22, 13)}), "t")["features"] if f["k"] == "lawn")
    assert f["gate"] == [22, 13] and f["t"] == corrections.GARDEN_BOARDS["Shubhash Garden"]
    assert "gate" not in next(f for f in scene.build(garden(), "t")["features"] if f["k"] == "lawn")


# ---------------------------------------------------------------- the real campus

@pytest.fixture(scope="module")
def campus():
    import generate
    return generate.build_campus()[3]


def test_floors_are_on_the_buildings_that_have_them():
    F = corrections.FLOORS
    assert F["CS/IT Annexe"] == 3 and F["CS/IT Block"] == 2 and F["Main Building"] == 2
    assert set(corrections.LOOK) <= set(corrections.ROOF) | set(corrections.FLOORS) | set(corrections.EXTRA.values())


def test_the_real_gate_is_on_the_college_road_by_the_highway_side(campus):
    x, y = geo.Projector().to_tile(*corrections.GATE)
    g = campus.gate
    assert g["x0"] - 2 <= x <= g["x1"] + 2 and abs(g["z"] - y) <= 2
    main = next(d for d in campus.doors if d[0] == "Main Building")
    assert g["z"] > main[2] + 15  # well south of the building
    assert g["left"] and g["right"] and sum(p.key == "gate-pillar" for p in campus.placements) == 2
    seen = reach.reachable(campus)
    assert {(round(x), round(y) + d) for d in (-6, 6)} & seen


def test_people_arrive_before_the_main_entrance(campus):
    fx, fy = campus.fronts["Main Building"]
    sx, sy = campus.spawn
    assert 0 < fx - sx <= 8 and 0 <= sy - fy <= 10


def test_the_garden_can_be_entered_and_every_door_reached(campus):
    seen = reach.reachable(campus)
    assert reach.unreachable_doors(campus) == []
    x, y = geo.Projector().to_tile(22.136314, 82.129713)  # the round spot in its middle
    assert (int(x), int(y)) in seen


def test_the_it_block_is_entered_by_its_middle_porch(campus):
    _, dx, dy = next(d for d in campus.doors if d[0] == "CS/IT Block")
    assert 146 <= dx <= 150 and dy >= 115


def test_a_hedged_garden_is_planted_with_trees_you_can_walk_between(campus):
    lay = garden(hedged={"Shubhash Garden": (22, 13)})
    trees = [p for p in lay.placements if p.key.startswith("tree-") and 8 <= p.x < 22 and 6 <= p.y + 1 < 16]
    assert len(trees) >= 8
    feet = {(p.x, p.y + 1) for p in trees}
    assert not any((x + dx, y + dy) in feet for x, y in feet for dx, dy in ((1, 0), (0, 1), (1, 1), (1, -1)))
    seen = reach.reachable(lay)
    inner = {(x, y) for x in range(9, 21) for y in range(7, 15)}
    assert len(inner & seen) >= len(inner - reach.blocked_tiles(lay))  # no spot shut in
    x, y = (int(v) for v in geo.Projector().to_tile(22.136314, 82.129713))
    real = [p for p in campus.placements if p.key.startswith("tree-") and abs(p.x - x) <= 7 and abs(p.y - y) <= 9]
    assert len(real) >= 20
    paving = set(campus.grid.find("paver"))
    assert not {(p.x, p.y + 1) for p in real} & paving


def test_the_scene_draws_the_hedge_where_it_blocks(campus):
    import math
    from campusmap.raster import _dist_to_segment
    for lay in (campus, garden(hedged={"Shubhash Garden": (22, 13)})):
        data = scene.build(lay, "t")
        assert all(p["row"] for p in data["props"] if p["k"] == "hedge")  # its outline is drawn instead
        ring = next(f for f in data["features"] if f.get("gate"))["hedge"]
        assert 4 <= len(ring) <= 30 and ring[0] != ring[-1]
        sides = list(zip(ring, ring[1:] + ring[:1]))
        near = lambda x, y: min(_dist_to_segment(x, y, *a, *b) for a, b in sides)  # noqa: E731
        tiles = {(p.x, p.y) for p in lay.placements if p.key == "hedge"}
        assert all(near(x + 0.5, y + 0.5) <= 1.2 for x, y in tiles)
        seen, inner = reach.reachable(lay), 0
        cx, cy = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
        for a, b in sides:  # the middle of the hedge, half a tile in: almost nowhere on open ground
            n = max(1, int(math.dist(a, b) * 2))
            for k in range(n):
                x, y = a[0] + (b[0] - a[0]) * (k + .5) / n, a[1] + (b[1] - a[1]) * (k + .5) / n
                d = math.dist((x, y), (cx, cy))
                x, y = x + (cx - x) / d * 0.6, y + (cy - y) / d * 0.6
                inner += (int(x), int(y)) in seen and math.dist((x, y), lay.hedged["Shubhash Garden"]) > 2.5
        assert inner <= 14, inner


def test_a_garden_in_two_parts_keeps_all_its_hedge():
    cells = {(x, y) for x in range(8, 20) for y in range(4, 12)} | {(x, y) for x in range(24, 29) for y in range(4, 9)}
    assert len(layout.outline(cells)) == 4
    whole = Feature(kind="lawn", name="Shubhash Garden", points=rect(8, 4, 29, 12), osm_id=9)
    road_ = road([(-2, 20.5), (42, 20.5)])
    # a road through it: the smaller part isn't in the drawn outline, so its hedge tiles draw themselves
    lay = layout.build([whole, road([(22, -2), (22, 20)], 51), road_], 40, 30, random.Random(1), hedged={"Shubhash Garden": (8, 8)})
    data = scene.build(lay, "t")
    ring = next(f for f in data["features"] if f.get("hedge"))["hedge"]
    x0, x1 = min(p[0] for p in ring), max(p[0] for p in ring)
    hedge = [p for p in data["props"] if p["k"] == "hedge"]
    outside = [p for p in hedge if not x0 - 1 <= p["x"] <= x1 + 1]
    assert outside and not any(p.get("row") for p in outside)
    assert all(p.get("row") for p in hedge if x0 <= p["x"] < x1)


def test_the_gate_leaves_are_in_nobodys_way():
    lay = small(gate=(10.5, 40))
    g, blocked = lay.gate, reach.blocked_tiles(lay)
    for x in (g["x0"], g["x1"]):
        assert {(int(x), int(g["z"]) - 1), (int(x), int(g["z"]) - 2)} <= blocked


def test_the_garden_gate_is_open_beside_its_place(campus):
    gx, gy = campus.hedged["Shubhash Garden"]
    hedge = {(p.x, p.y) for p in campus.placements if p.key == "hedge"}
    seen = reach.reachable(campus)
    inside = [(int(gx) - d, int(gy)) for d in (1, 2, 3)]
    assert any(c in seen for c in inside)
    assert len([c for c in seen if c[0] >= gx - 2.5 and c[0] <= gx + 1 and abs(c[1] + 0.5 - gy) <= 1.5 and c not in hedge]) >= 4
