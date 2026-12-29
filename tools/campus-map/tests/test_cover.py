import base64
import json
import math
import sys
from pathlib import Path

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap import cover, geo, scene  # noqa: E402
from campusmap.corrections import GATE  # noqa: E402
from campusmap.layout import Layout  # noqa: E402

HERE = Path(__file__).resolve().parents[1]
SCENES = Path(__file__).resolve().parents[3] / "apps" / "web" / "public" / "campus" / "scenes"
# (colours as the dry-season picture of the campus has them: it is a dark picture)
CANOPY, GRASS, EARTH, PALE, ROOF = (53, 54, 36), (45, 56, 33), (91, 74, 60), (163, 138, 109), (75, 65, 54)


def test_greenness_tells_leaves_from_brown_earth_from_bare_pale_ground():
    assert cover.greenness(*CANOPY) >= 230
    assert cover.greenness(*GRASS) >= 200
    assert 70 <= cover.greenness(*EARTH) <= 140
    assert cover.greenness(*PALE) <= 30
    assert cover.greenness(*ROOF) <= 140       # (roofs and roads are covered by what is built on them)
    assert cover.greenness(0, 0, 0) <= 140     # black: no division by zero


def test_greenness_grows_with_how_green_a_pixel_is():
    steps = [cover.greenness(140 - k, 120 + k // 2, 90 - k // 2) for k in range(0, 80, 8)]
    assert steps == sorted(steps) and steps[0] < steps[-1]
    assert all(0 <= v <= 255 and isinstance(v, int) for v in steps)


def _picture(proj, paint):
    """A north-up Web Mercator picture of the campus bbox, 1 px ~ 1.5 m, painted by paint(lon, lat)."""
    w, s, e, n = geo.BBOX
    size = (700, 760)
    img = Image.new("RGB", size)
    px = img.load()
    for j in range(size[1]):
        lat = cover.unmercator(cover.mercator(n) + (cover.mercator(s) - cover.mercator(n)) * (j + 0.5) / size[1])
        for i in range(size[0]):
            px[i, j] = paint(w + (e - w) * (i + 0.5) / size[0], lat)
    return img


def test_grid_has_a_cell_for_every_two_tiles_and_keeps_west_west_and_north_north():
    proj = geo.Projector()
    w, s, e, n = geo.BBOX
    west = _picture(proj, lambda lon, lat: CANOPY if lon < (w + e) / 2 else PALE)
    g = cover.from_image(west, geo.BBOX, proj)
    assert g.mode == "L" and g.size == (math.ceil(proj.width / cover.STEP), math.ceil(proj.height / cover.STEP))
    assert g.getpixel((g.width // 4, g.height // 2)) >= 220 and g.getpixel((3 * g.width // 4, g.height // 2)) <= 35
    north = cover.from_image(_picture(proj, lambda lon, lat: CANOPY if lat > (s + n) / 2 else PALE), geo.BBOX, proj)
    assert north.getpixel((g.width // 2, g.height // 4)) >= 220 and north.getpixel((g.width // 2, 3 * g.height // 4)) <= 35


def test_grid_puts_a_green_patch_at_the_college_gate_on_the_gates_own_tiles():
    proj = geo.Projector()
    lat0, lon0 = GATE
    near = lambda lon, lat: abs(lat - lat0) < 0.00018 and abs(lon - lon0) < 0.00019  # noqa: E731 (about 20 m each way)
    g = cover.from_image(_picture(proj, lambda lon, lat: CANOPY if near(lon, lat) else PALE), geo.BBOX, proj)
    x, y = proj.to_tile(lat0, lon0)
    cx, cy = int(x / cover.STEP), int(y / cover.STEP)
    assert g.getpixel((cx, cy)) >= 200
    for dx, dy in ((8, 0), (-8, 0), (0, 8), (0, -8)):
        assert g.getpixel((cx + dx, cy + dy)) <= 35, (dx, dy)


def test_ground_outside_the_picture_counts_as_ordinary_dry_ground():
    proj = geo.Projector()
    w, s, e, n = geo.BBOX
    half = (w, s, (w + e) / 2, n)  # a picture of the western half only
    img = Image.new("RGB", (300, 600), CANOPY)
    g = cover.from_image(img, half, proj)
    assert g.getpixel((g.width - 3, g.height // 2)) == cover.UNKNOWN
    assert g.getpixel((g.width // 5, g.height // 2)) >= 220


def test_a_rotated_map_is_refused():
    with pytest.raises(ValueError):
        cover.from_image(Image.new("RGB", (8, 8)), geo.BBOX, geo.Projector(angle=45))


def test_embed_packs_the_grid_row_by_row_and_refuses_one_of_another_size(tmp_path):
    img = Image.new("L", (3, 2))
    img.putdata([0, 10, 20, 30, 40, 250])
    img.save(tmp_path / "c.png")
    got = cover.embed(tmp_path / "c.png", 6, 4)
    assert got["w"] == 3 and got["h"] == 2
    assert list(base64.b64decode(got["d"])) == [0, 10, 20, 30, 40, 250]
    assert cover.embed(tmp_path / "c.png", 5, 3)["w"] == 3  # odd sizes round up
    with pytest.raises(ValueError):
        cover.embed(tmp_path / "c.png", 8, 4)  # traced for a map of another size
    with pytest.raises(FileNotFoundError):
        cover.embed(tmp_path / "none.png", 6, 4)


def test_scene_carries_the_cover_only_when_given_one():
    lay = Layout(12, 12)
    assert "cover" not in scene.build(lay, "t")
    c = {"w": 6, "h": 6, "d": "AAAA"}
    assert scene.build(lay, "t", cover=c)["cover"] == c


def test_the_campus_cover_is_traced_for_this_map_and_is_not_one_flat_tone():
    proj = geo.Projector()
    got = cover.embed(cover.TRACED, proj.width, proj.height)
    data = base64.b64decode(got["d"])
    assert len(data) == got["w"] * got["h"]
    share = lambda ok: sum(1 for v in data if ok(v)) / len(data)  # noqa: E731
    assert share(lambda v: v <= 60) > 0.03, "some bare ground"
    assert share(lambda v: v >= 200) > 0.08, "some green"
    assert share(lambda v: 60 < v < 200) > 0.2, "mostly dry ground"
    # Shubhash Garden is wooded round a paved middle: on the whole it reads green
    garden = next(f for f in json.loads((SCENES / "gec-bilaspur-campus.json").read_text())["features"] if f.get("n") == "Shubhash Garden")
    xs, ys = [p[0] for p in garden["p"]], [p[1] for p in garden["p"]]
    cells = [data[cy * got["w"] + cx] for cy in range(int(min(ys) / cover.STEP) + 1, int(max(ys) / cover.STEP))
             for cx in range(int(min(xs) / cover.STEP) + 1, int(max(xs) / cover.STEP))]
    assert len(cells) > 50 and sum(cells) / len(cells) >= 140


def test_the_campus_scene_holds_the_traced_cover_and_other_places_none():
    proj = geo.Projector()
    for f in SCENES.glob("*.json"):
        s = json.loads(f.read_text())
        if s["id"] == "gec-bilaspur-campus":
            assert s["cover"] == cover.embed(cover.TRACED, proj.width, proj.height)
        else:
            assert "cover" not in s, f.name


def test_generator_refuses_a_cover_of_the_wrong_size_before_it_writes_anything(tmp_path, monkeypatch):
    import types

    import generate
    stale = tmp_path / "ground-cover.png"
    Image.new("L", (7, 7), 100).save(stale)
    wrote = []
    lay = types.SimpleNamespace(width=40, height=30)
    monkeypatch.setattr(generate.cover, "TRACED", stale)
    monkeypatch.setattr(generate, "build_campus", lambda: (generate.MAP_ID, "Campus", "/campus/t.png", lay, [], []))
    monkeypatch.setattr(generate.places, "all_plans", lambda: [])
    for mod, name in [(generate.textures, "paint_ground"), (generate.props, "render_all"), (generate.emit, "render_forest_blocks")]:
        monkeypatch.setattr(mod, name, lambda *a, _n=name, **k: wrote.append(_n))
    for name in ["PUBLIC", "SCENES"]:
        monkeypatch.setattr(generate, name, tmp_path / name.lower())
        (tmp_path / name.lower()).mkdir()
    monkeypatch.setattr(generate, "MAP_JSON", tmp_path / "maps" / "gec-bilaspur.json")
    with pytest.raises(ValueError, match="run trace_cover.py again"):
        generate.main()
    assert wrote == []
    assert [p for p in tmp_path.rglob("*") if p.is_file()] == [stale]


def test_generator_refuses_a_missing_cover_before_it_writes_anything(tmp_path, monkeypatch):
    import types

    import generate
    wrote = []
    monkeypatch.setattr(generate.cover, "TRACED", tmp_path / "nothing.png")
    monkeypatch.setattr(generate, "build_campus", lambda: (generate.MAP_ID, "Campus", "/campus/t.png", types.SimpleNamespace(width=40, height=30), [], []))
    monkeypatch.setattr(generate.places, "all_plans", lambda: [])
    for mod, name in [(generate.textures, "paint_ground"), (generate.props, "render_all"), (generate.emit, "render_forest_blocks")]:
        monkeypatch.setattr(mod, name, lambda *a, _n=name, **k: wrote.append(_n))
    monkeypatch.setattr(generate, "PUBLIC", tmp_path)
    with pytest.raises(FileNotFoundError):
        generate.main()
    assert wrote == [] and list(tmp_path.iterdir()) == []


def test_grid_is_not_a_cell_out_of_place():
    """A green block three cells square (18 m) round the gate reads green on exactly those cells."""
    proj = geo.Projector()
    x, y = proj.to_tile(*GATE)
    cx, cy = int(x / cover.STEP), int(y / cover.STEP)

    def paint(lon, lat):
        tx, ty = proj.to_tile(lat, lon)
        return CANOPY if abs(int(tx // cover.STEP) - cx) <= 1 and abs(int(ty // cover.STEP) - cy) <= 1 else PALE

    w, s, e, n = geo.BBOX
    span = 0.0012  # a close picture of the gate (about 0.35 m a pixel), so each cell is many pixels
    box = (GATE[1] - span, GATE[0] - span, GATE[1] + span, GATE[0] + span)
    img = Image.new("RGB", (720, 720))
    px = img.load()
    for j in range(720):
        lat = cover.unmercator(cover.mercator(box[3]) + (cover.mercator(box[1]) - cover.mercator(box[3])) * (j + 0.5) / 720)
        for i in range(720):
            px[i, j] = paint(box[0] + (box[2] - box[0]) * (i + 0.5) / 720, lat)
    g = cover.from_image(img, box, proj)
    for dx in range(-3, 4):
        for dy in range(-3, 4):
            v = g.getpixel((cx + dx, cy + dy))
            if max(abs(dx), abs(dy)) <= 1:
                assert v >= 200, (dx, dy, v)
            else:
                assert v <= 60, (dx, dy, v)


def _tiles(monkeypatch, trace_cover, paint, fail=None):
    """Stands in for the imagery server: each tile is painted by paint(lon, lat) of its middle."""
    import io
    asked = []

    class Reply:
        def __init__(self, data):
            self.data = data

        def read(self):
            return self.data

    def urlopen(req, timeout=None):
        z, ty, tx = (int(v) for v in req.full_url.rsplit("/", 3)[1:])
        asked.append((req.full_url, req.get_header("User-agent")))
        if fail and fail(tx, ty):
            raise OSError("tile server said no")
        n = 2 ** z
        tile = Image.new("RGB", (256, 256))
        px = tile.load()
        for j in range(0, 256, 4):
            lat = cover.unmercator((ty + (j + 2) / 256) / n)
            for i in range(0, 256, 4):
                c = paint((tx + (i + 2) / 256) / n * 360 - 180, lat)
                for b in range(4):
                    for a in range(4):
                        px[i + a, j + b] = c
        out = io.BytesIO()
        tile.save(out, "PNG")
        return Reply(out.getvalue())

    monkeypatch.setattr(trace_cover.urllib.request, "urlopen", urlopen)
    return asked


def test_tracing_fetches_the_pictures_and_writes_the_grid_with_the_gate_in_place(tmp_path, monkeypatch):
    import trace_cover
    proj = geo.Projector()
    lat0, lon0 = GATE
    asked = _tiles(monkeypatch, trace_cover, lambda lon, lat: CANOPY if abs(lat - lat0) < 0.00012 and abs(lon - lon0) < 0.00013 else PALE)
    out = tmp_path / "ground-cover.png"
    monkeypatch.setattr(cover, "TRACED", out)
    monkeypatch.setattr(sys, "argv", ["trace_cover.py"])
    softened, soften = [], cover.soften
    monkeypatch.setattr(cover, "soften", lambda grid, *a: softened.append(soften(grid, *a)) or softened[-1])
    trace_cover.main()
    with Image.open(out) as g:
        assert len(softened) == 1 and list(g.getdata()) == list(softened[0].getdata()), "the grid kept is the one with its speckle taken out"
        assert g.mode == "L" and g.size == (math.ceil(proj.width / cover.STEP), math.ceil(proj.height / cover.STEP))
        x, y = proj.to_tile(lat0, lon0)
        cx, cy = int(x / cover.STEP), int(y / cover.STEP)
        best = max(((g.getpixel((i, j)), i, j) for i in range(g.width) for j in range(g.height)))
        assert best[0] >= 150 and abs(best[1] - cx) <= 1 and abs(best[2] - cy) <= 1, (best, cx, cy)
        assert g.getpixel((cx + 8, cy)) <= 40 and g.getpixel((cx, cy - 8)) <= 40
    assert cover.embed(out, proj.width, proj.height)["w"] == math.ceil(proj.width / cover.STEP)
    assert len(asked) >= 4 and all("World_Imagery/MapServer/tile/17/" in url for url, _ in asked)
    assert {agent for _, agent in asked} == {"campus-map-tool"}, "says what it is, and nothing about who runs it"


def test_tracing_writes_nothing_if_a_picture_cannot_be_fetched(tmp_path, monkeypatch):
    import trace_cover
    first = []
    _tiles(monkeypatch, trace_cover, lambda lon, lat: PALE, fail=lambda tx, ty: first.append((tx, ty)) or len(first) == 3)
    out = tmp_path / "ground-cover.png"
    out.write_bytes(b"the grid from last time")
    monkeypatch.setattr(cover, "TRACED", out)
    monkeypatch.setattr(sys, "argv", ["trace_cover.py"])
    with pytest.raises(OSError):
        trace_cover.main()
    assert out.read_bytes() == b"the grid from last time"


def test_only_the_campus_scene_carries_a_cover(tmp_path, monkeypatch):
    import types

    import generate
    grid = tmp_path / "ground-cover.png"
    Image.new("L", (20, 15), 100).save(grid)
    monkeypatch.setattr(generate.cover, "TRACED", grid)
    campus = (generate.MAP_ID, "Campus", "", types.SimpleNamespace(width=40, height=30), [], [])
    town = ("a-town", "Town", "", types.SimpleNamespace(width=100, height=76), [], [])  # (another size: the grid is not for it)
    covers = generate.scene_covers([campus, town])
    assert list(covers) == [generate.MAP_ID] and covers[generate.MAP_ID]["w"] == 20


def test_deep_shadow_counts_as_ordinary_ground_not_as_bare_or_green():
    for grey in (0, 10, 30):  # no colour to go by
        assert cover.greenness(grey, grey, grey) == cover.UNKNOWN, grey


def test_softening_spreads_a_lone_speck_and_leaves_even_ground_alone():
    speck = Image.new("L", (9, 9), 0)
    speck.putpixel((4, 4), 255)
    soft = cover.soften(speck)
    assert soft.size == speck.size and soft.getpixel((4, 4)) < 150 and soft.getpixel((4, 5)) > 0 and soft.getpixel((0, 0)) == 0
    even = Image.new("L", (9, 9), 105)
    assert list(cover.soften(even).getdata()) == list(even.getdata())


def test_embed_packs_one_byte_a_cell_whatever_kind_of_picture_the_grid_was_saved_as(tmp_path):
    for mode in ["L", "RGB", "P"]:
        path = tmp_path / f"{mode}.png"
        Image.new("L", (6, 4), 77).convert(mode).save(path)
        packed = cover.embed(path, 12, 8)
        assert base64.b64decode(packed["d"]) == bytes([77]) * 24, mode


def test_each_scene_file_gets_its_own_cover_or_none(tmp_path, monkeypatch):
    import types

    import generate
    monkeypatch.setattr(generate, "SCENES", tmp_path)
    monkeypatch.setattr(generate.scene, "build", lambda lay, map_id, ground=None: {"id": map_id, **({"cover": ground} if ground else {})})
    covers = {generate.MAP_ID: {"w": 2, "h": 1, "d": "AAA="}}
    lay = types.SimpleNamespace(width=4, height=2)
    generate.write_scene(lay, generate.MAP_ID, covers)
    generate.write_scene(lay, "a-town", covers)
    assert json.loads((tmp_path / f"{generate.MAP_ID}.json").read_text())["cover"] == covers[generate.MAP_ID]
    assert "cover" not in json.loads((tmp_path / "a-town.json").read_text())
    assert (tmp_path / "a-town.json").read_text().endswith("}\n")
