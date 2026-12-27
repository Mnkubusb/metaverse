"""One main entrance: the departments joined to the Main Building are entered from its corridor."""
import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import generate  # noqa: E402
from campusmap import areas, corrections, emit, layout, reach, scene  # noqa: E402
from campusmap.geo import Feature  # noqa: E402

INSIDE = {"Main Building": ["Electrical Dept", "Civil Dept", "Nowhere Dept"]}
FRONT = {"Main Building": (10, 11)}


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]


def build(inside=INSIDE, fronts=FRONT, skip=(), style=None, small=False):
    feats = [
        Feature(kind="building", name="Main Building", points=rect(10, 5, 24, 14), osm_id=1),
        Feature(kind="building", name="Electrical Dept", points=rect(24.1, 5.1, 24.3, 5.3) if small else rect(24, 5, 34, 11), osm_id=2, style=style),
        Feature(kind="building", name="Civil Dept", points=rect(34, 5, 44, 11), osm_id=3),
        Feature(kind="building", name="Canteen", points=rect(48, 5, 56, 11), osm_id=4),
        Feature(kind="road", name=None, points=[(-2, 19.5), (62, 19.5)], osm_id=50, width=3),
        Feature(kind="road", name=None, points=[(6.5, 0), (6.5, 19.5)], osm_id=51, width=2),
    ]
    return layout.build([f for f in feats if f.name not in skip or f.name is None], 60, 30, random.Random(1), fronts=fronts, inside=inside)


def rooms(lay):
    return {a["id"]: a for a in areas.RoomBuilder(lay).build()}


def placed(lay, key, area="main"):
    return [p for p in lay.placements if p.key == key and p.area == area]


def view(lay, defs, area):
    a = defs[area]
    return emit._area_view(lay, area, (a["width"], a["height"]), (a["spawnX"], a["spawnY"]))


def test_buildings_entered_from_inside_have_no_door_outside():
    lay = build()
    assert [d[0] for d in lay.doors] == ["Canteen"]
    assert len(placed(lay, "door")) == 1
    rooms(lay)
    outdoors = {(p.x, p.y): p.to[0] for p in placed(lay, "door-in")}
    assert [xy for xy, to in outdoors.items() if to == "in-main-building"] == [(9, 11)]  # one way in
    assert set(outdoors.values()) == {"in-main-building", "in-canteen"}
    # their walls close where the door was, and their names stay on the map
    keys = {p.key for p in lay.placements}
    assert {"sign:main-building", "sign:electrical-dept", "sign:civil-dept"} <= keys
    blocked = reach.blocked_tiles(lay)
    assert all((x, 10) in blocked for x in range(24, 34)) and all((x, 13) in blocked for x in range(10, 24))


def test_a_blue_roofed_one_still_has_walls():
    lay = build(style="e")
    assert any(p.key.startswith(("wallbase-", "window-")) and 24 <= p.x < 34 for p in lay.placements)


def test_without_the_table_everything_is_as_it_was():
    for inside in (None, {}, {"Someone Else": ["Civil Dept"]}):
        lay = build(inside)
        assert [d[0] for d in lay.doors] == ["Main Building", "Electrical Dept", "Civil Dept", "Canteen"]
        defs = rooms(lay)
        assert "in-main-building-office" not in defs
        assert {p.to[0] for p in placed(lay, "door-in")} == {"in-main-building", "in-electrical-dept", "in-civil-dept", "in-canteen"}


def test_with_no_main_entrance_the_outside_doors_stay():
    # nobody may be shut out: the front meets no wall, or there is none
    for fronts in (None, {"Main Building": (10, 25)}):
        lay = build(fronts=fronts)
        assert [d[0] for d in lay.doors] == ["Main Building", "Electrical Dept", "Civil Dept", "Canteen"]
        assert "in-main-building-office" not in rooms(lay)
        assert reach.unreachable_doors(lay) == []


def test_only_buildings_on_the_map_get_a_door_in_the_corridor():
    lay = build(skip=("Civil Dept",))
    defs = rooms(lay)
    assert {p.to[0] for p in placed(lay, "door-in", "in-main-building")} == {"in-main-building-office", "in-electrical-dept"}
    assert "in-nowhere-dept" not in defs
    alone = build(skip=("Main Building",))  # nothing to be inside of
    assert [d[0] for d in alone.doors] == ["Electrical Dept", "Civil Dept", "Canteen"]


def test_corridor_doors_lead_in_and_back_out_to_the_same_door():
    lay = build()
    defs = rooms(lay)
    mats = {}
    for p in placed(lay, "door-in", "in-main-building"):
        mats.setdefault(p.to[0], []).append((p.x, p.y))
        assert p.to[1:] == (defs[p.to[0]]["spawnX"], defs[p.to[0]]["spawnY"])
    assert set(mats) == {"in-main-building-office", "in-electrical-dept", "in-civil-dept"}
    every = {xy for v in mats.values() for xy in v}
    names = {p.x: p.key for p in lay.placements if p.area == "in-main-building" and p.key.startswith("sign:")}
    doors = {(p.x, p.y) for p in lay.placements if p.area == "in-main-building" and p.key.startswith("room-door")}
    for area, tiles in mats.items():
        (x, y), (x2, _) = sorted(tiles)
        assert y == 2 and x2 == x + 1 and (x, 0) in doors  # at the foot of a door in the back wall
        out = {p.to for p in placed(lay, "door-out", area)}
        assert out == {("in-main-building", x, 3)} and (x, 3) not in every
        assert any(abs(sx - x) <= 1 for sx in names)
    # people leave the college by the one entrance
    assert {p.to for p in placed(lay, "door-out", "in-main-building")} == {("main", 8, 11)}


def walked(lay, defs):
    """area -> tiles reached on foot from where people arrive, through every mat on the way."""
    size = {"main": (lay.width, lay.height)}
    seen, todo = {}, [("main", lay.spawn)]
    while todo:
        area, at = todo.pop()
        if at in seen.get(area, ()):
            continue
        w, h = size.get(area) or (defs[area]["width"], defs[area]["height"])
        got = reach._flood(emit._area_view(lay, area, (w, h), at), area)
        assert at in got, (area, at)
        seen.setdefault(area, set()).update(got)
        todo += [(p.to[0], p.to[1:]) for p in lay.placements if p.area == area and p.to and (p.x, p.y) in got]
    return seen


def test_every_room_can_be_walked_to_from_where_people_arrive():
    lay = build()
    defs = rooms(lay)
    assert set(walked(lay, defs)) == {"main", *defs}


def test_a_building_too_small_to_get_a_tile_gets_no_door_in_the_corridor():
    lay = build(small=True)
    defs = rooms(lay)
    assert {p.to[0] for p in placed(lay, "door-in", "in-main-building")} == {"in-main-building-office", "in-civil-dept"}
    assert "in-electrical-dept" not in defs


def test_the_corridor_is_a_hall_and_a_veranda_along_a_courtyard():
    lay = build()
    defs = rooms(lay)
    here = [p for p in lay.placements if p.area == "in-main-building"]
    keys = {p.key for p in here}
    assert {"emblem-wall", "jali", "model-case", "pillar-red", "palm-pot", "notice-board", "stairs-up"} <= keys
    assert any(k.startswith("floor-court") for k in keys) and any(k.startswith("corridor-line") for k in keys)
    assert not keys & {"window-in", "clock"}  # they would hang over the doors
    assert any(k.startswith("in-wall-back-white") for k in keys)
    assert defs["in-main-building"]["name"] == "Main Building"  # notes pinned on its board keep their area
    assert defs["in-main-building-office"]["name"] == "Student Section"
    v = view(lay, defs, "in-main-building")
    got = reach._flood(v, "in-main-building")
    free = {(x, y) for x in range(1, v.width - 1) for y in range(2, v.height - 1)} - reach.blocked_tiles(v, "in-main-building")
    assert free <= got  # the courtyard too


def test_the_library_is_up_the_stairs_of_the_hall():
    lay = build()
    defs = rooms(lay)
    assert defs["in-main-building-1f"]["width"] == areas.SIZES["admin"][0] + areas.STAIR_W  # the room it was
    ups, downs = placed(lay, "stairs-up", "in-main-building"), placed(lay, "stairs-down", "in-main-building-1f")
    assert ups and all(p.to[0] == "in-main-building-1f" for p in ups) and max(p.x for p in ups) < 6  # by the entrance
    got = reach._flood(view(lay, defs, "in-main-building"), "in-main-building")
    mats = {(p.x, p.y) for p in ups}
    assert downs and all(p.to[1:] in got and p.to[1:] not in mats for p in downs)


def test_the_3d_scene_has_no_doors_or_loose_boards_for_them():
    data = scene.build(build(), "t")
    assert [d["n"] for d in data["doors"]] == ["Canteen"]
    assert [p["t"] for p in data["props"] if p["k"].startswith("sign:")] == ["Canteen"]


@pytest.fixture(scope="module")
def real():
    _, _, _, lay, _, defs = generate.build_campus()
    return lay, {a["id"]: a for a in defs}


def test_the_real_college_has_one_entrance(real):
    lay, defs = real
    ways = {p.to[0] for p in placed(lay, "door-in")}
    assert ways == {"in-main-building", "in-cs-it-block", "in-canteen", "in-amarkantak-hostel", "in-svns-hostel",
                    "in-panchsheel-hostel", "in-girls-hostel"}
    assert len([p for p in placed(lay, "door-in") if p.to[0] == "in-main-building"]) == 1
    from_corridor = {p.to[0] for p in placed(lay, "door-in", "in-main-building")}
    assert from_corridor == {"in-main-building-office", "in-electrical-dept", "in-visvesvaraya-hall", "in-mining-dept",
                             "in-mechanical-dept", "in-civil-dept", "in-electronics-dept", "in-workshop", "in-cs-it-annexe"}
    assert set(corrections.INSIDE["Main Building"]) <= {f.name for f in lay.features}
    assert set(walked(lay, defs)) == {"main", *defs}


def test_every_area_people_may_have_notes_in_is_still_there(real):
    _, defs = real
    for a in ("in-main-building", "in-main-building-1f", "in-civil-dept", "in-civil-dept-1f", "in-visvesvaraya-hall", "in-cs-it-annexe-2f"):
        assert a in defs


def test_new_art_leaves_the_old_as_it_was():
    # the room art shares one random sequence: new pictures must not shift the grain of the old
    import interiors
    interiors.rng.seed(9)
    seen = []
    interiors.catalogue(lambda key, img, layer, static, image_url=None: seen.append((key, interiors.rng.getstate())))
    keys = [k for k, _ in seen]
    last = keys.index("railing")
    assert keys[last + 1:] and all(state == seen[last][1] for _, state in seen[last:])
