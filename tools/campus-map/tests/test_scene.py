import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap import scene  # noqa: E402
from campusmap.geo import Feature  # noqa: E402
from campusmap.layout import ElementDef, Layout, Placement  # noqa: E402

SCENES = Path(__file__).resolve().parents[3] / "apps" / "web" / "public" / "campus" / "scenes"
SQUARE = [(0, 0), (10, 0), (10, 10), (0, 10), (0, 0)]


def test_inset_moves_every_edge_in():
    ring = scene.inset(SQUARE, 2)
    assert ring[0] == ring[-1]
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    assert (min(xs), max(xs), min(ys), max(ys)) == (2, 8, 2, 8)


def test_inset_works_for_either_winding():
    ring = scene.inset(list(reversed(SQUARE)), 3)
    xs = sorted({round(p[0], 6) for p in ring})
    assert xs == [3, 7]


def test_inset_past_the_middle_gives_nothing():
    assert scene.inset(SQUARE, 5) is None
    assert scene.inset(SQUARE, 7) is None
    assert scene.inset([(0, 0), (10, 0), (10, 2), (0, 2), (0, 0)], 1.5) is None


def _layout():
    lay = Layout(12, 12)
    lay.elements = {
        "tree-a": ElementDef("tree-a", "/campus/tree-a.png", 1, 2, True, "objects"),
        "grass": ElementDef("grass", "/campus/grass.png", 1, 1, False, "floor"),
        "wall-a": ElementDef("wall-a", "/campus/wall-a.png", 1, 1, True, "wall"),
        "sign:hall": ElementDef("sign:hall", "/campus/sign-hall.png", 3, 1, True, "objects"),
    }
    lay.placements = [
        Placement("tree-a", 1, 1), Placement("grass", 2, 2), Placement("wall-a", 5, 5),
        Placement("sign:hall", 4, 8), Placement("tree-a", 3, 3, area="hall-ground"),
    ]
    lay.signs = {"sign:hall": "Hall"}
    lay.spawn = (6, 10)
    lay.doors = [("Hall", 5, 9)]
    lay.features = [
        Feature("building", "Hall", SQUARE, 1, yard=3, style="b", storeys=2),
        Feature("building", "Thin", [(0, 0), (6, 0), (6, 1), (0, 1), (0, 0)], 2, yard=2),
        Feature("road", "Lane", [(0, 11), (5, 11), (9, 7)], 3, width=2),
    ]
    return lay


def test_build_shape():
    data = scene.build(_layout(), "test-map")
    assert (data["id"], data["width"], data["height"], data["spawn"]) == ("test-map", 12, 12, [6, 10])
    hall, thin, lane = data["features"]
    assert hall["k"] == "building" and hall["n"] == "Hall" and hall["floors"] == 2 and hall["style"] == "b"
    assert len(hall["holes"]) == 1 and hall["holes"][0][0] == hall["holes"][0][-1]
    assert "holes" not in thin  # a yard deeper than the building is dropped, not turned inside out
    assert lane["k"] == "road" and lane["w"] == 2 and len(lane["p"]) >= 2
    # outdoor props only, without ground or building skin; signs carry their text
    assert [p["k"] for p in data["props"]] == ["tree-a", "sign:hall"]
    assert data["props"][1]["t"] == "Hall"
    assert data["doors"] == [{"n": "Hall", "x": 5, "y": 9}]
    assert data["placements"] == 4  # outdoor placements, all of them (the client compares a space's count)


def test_committed_scenes_match_their_maps():
    # the 3D view finds a scene by map id and checks its size against the space (apps/web/lib/world3d/index.ts)
    maps = Path(__file__).resolve().parents[3] / "packages" / "db" / "prisma" / "maps"
    sizes, counts = {}, {}
    for m in maps.glob("*.json"):
        info = json.loads(m.read_text())["map"]
        sizes[info["id"]] = (info["width"], info["height"])
        counts[info["id"]] = sum(1 for p in json.loads(m.read_text())["placements"] if p.get("area", "main") == "main")
    found = sorted(SCENES.glob("*.json"))
    assert found
    for path in found:
        data = json.loads(path.read_text())
        assert data["id"] == path.stem
        assert {"width", "height", "spawn", "features", "props", "doors"} <= data.keys()
        assert sizes.get(path.stem) == (data["width"], data["height"]), path.stem
        assert data["placements"] == counts[path.stem], path.stem


def test_shelters_are_marked_for_the_3d_view():
    lay = _layout()
    lay.features = [Feature("building", None, SQUARE, 9, sub="shelter", style="e", storeys=1)]
    shed = scene.build(lay, "m")["features"][0]
    assert (shed["sub"], shed["style"], shed["floors"]) == ("shelter", "e", 1)


def test_committed_campus_has_the_sheds_round_the_garden():
    data = json.loads((SCENES / "gec-bilaspur-campus.json").read_text())
    sheds = [f for f in data["features"] if f.get("sub") == "shelter"]
    assert len(sheds) == 5
    garden = next(f for f in data["features"] if f.get("n") == "Shubhash Garden")
    xs, ys = [p[0] for p in garden["p"]], [p[1] for p in garden["p"]]
    inside = [f for f in data["features"] if f["k"] == "building" and all(min(xs) < x < max(xs) and min(ys) < y < max(ys) for x, y in f["p"])]
    assert not inside  # the traced "building" in the garden is its paved round spot


def test_3d_roads_with_a_true_course_are_drawn_on_it():
    from campusmap.raster import snap45
    line = [(0, 0), (45, 7.01), (90, 14)]
    lay = _layout()
    lay.features = [Feature("road", None, line, 1, width=2, true=True), Feature("road", None, line, 2, width=2)]
    fine, coarse = scene.build(lay, "m")["features"]
    assert fine["p"] == [[0, 0], [90, 14]]  # the real line, without the tiles' jogs (or needless points)
    assert coarse["p"] == scene._pts(snap45(line))  # other places: as the tiles are cut
