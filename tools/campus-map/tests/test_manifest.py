import sys
import tomllib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch_sprites  # noqa: E402

HERE = Path(__file__).resolve().parents[1]

REQUIRED = {
    "grass-a", "grass-b", "grass-c", "grass-d", "lawn", "flowerbed", "court", "paver", "asphalt",
    "mark-p", "mark-bike",
    "roof-a", "roof-b", "roof-c", "roof-d",
    "wall-a", "wall-b", "wall-c", "wall-d",
    "wallbase-a", "wallbase-b", "wallbase-c", "wallbase-d",
    "window-a", "window-b", "window-c", "window-d",
    "door", "tree-a", "tree-b", "lamp", "bench",
    "car-h-green", "car-h-gray", "car-h-orange", "car-v-green", "car-v-gray", "car-v-orange",
    "bike", "bin", "cone", "flag", "gate-pillar",
}


def test_manifest_has_every_sprite_the_layout_needs():
    m = tomllib.loads((HERE / "tiles.toml").read_text())
    assert REQUIRED <= set(m), REQUIRED - set(m)


def test_manifest_entries_land_on_32px_grid():
    m = tomllib.loads((HERE / "tiles.toml").read_text())
    for name, spec in m.items():
        assert spec["pack"] in fetch_sprites.PACKS, name
        assert spec["tile"] * spec.get("scale", 1) == 32, name


def test_sprite_sizes_match_manifest():
    sys.path.insert(0, str(HERE))
    from campusmap.layout import SPRITE_SIZES
    m = tomllib.loads((HERE / "tiles.toml").read_text())
    for name, (w, h) in SPRITE_SIZES.items():
        if name in m:
            assert (m[name].get("w", 1), m[name].get("h", 1)) == (w, h), name


def test_generated_map_fits_payload_budget():
    import json
    data = json.loads((HERE.parents[1] / "packages/db/prisma/maps/gec-bilaspur.json").read_text())
    assert len(data["placements"]) < 15000
    assert not any(p["elementId"] in ("campus-grass", "campus-grass-tuft") for p in data["placements"])


def test_landing_page_core_offset_matches_the_web_constant():
    import re
    import generate
    ox, oy, w, h = generate.core_offset()
    src = (HERE.parents[1] / "apps/web/components/campus/Campus3D.tsx").read_text()
    assert re.search(r"CORE_OFFSET: \[number, number\] = \[(\d+), (\d+)\]", src).groups() == (str(ox), str(oy))
    cm = (HERE.parents[1] / "apps/web/components/campus/CampusMap.tsx").read_text()
    assert f"const MAP_W = {w};" in cm and f"const MAP_H = {h};" in cm


def test_landing_page_walkers_stay_off_blocked_tiles():
    """CampusMap's walkers (core tiles, shifted by CORE_OFFSET onto the full map) must walk on
    open ground: never through a wall, a building or a forest block (same rules as the ws server)."""
    import json
    import re
    import generate
    ox, oy, _, _ = generate.core_offset()
    data = json.loads((HERE.parents[1] / "packages/db/prisma/maps/gec-bilaspur.json").read_text())
    els = {e["id"]: e for e in data["elements"]}
    blocked = set()
    for p in data["placements"]:
        e = els[p["elementId"]]
        if p.get("area", "main") != "main" or not e["static"] or e["layer"] not in ("wall", "objects"):
            continue
        rows = range(e["height"]) if e["layer"] == "wall" else [e["height"] - 1]
        blocked |= {(p["x"] + dx, p["y"] + dy) for dx in range(e["width"]) for dy in rows}
    src = (HERE.parents[1] / "apps/web/components/campus/CampusMap.tsx").read_text()
    routes = re.findall(r"route: (\[\[.*?\]\])", src)
    assert len(routes) >= 5
    for r in routes:
        pts = json.loads(r)
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            n = int(max(abs(bx - ax), abs(by - ay)) * 10) + 1
            for i in range(n + 1):
                x, y = ax + (bx - ax) * i / n, ay + (by - ay) * i / n
                tile = (int(x + ox), int(y + oy))
                assert tile not in blocked, f"walker route {r} crosses a blocked tile at core ({x:.1f}, {y:.1f})"


def test_every_picture_the_maps_use_exists():
    import json
    maps = [json.loads(p.read_text()) for p in (HERE.parents[1] / "packages/db/prisma/maps").glob("*.json")]
    assert len(maps) == 6
    missing = {e["imageUrl"] for data in maps for e in data["elements"] if e["imageUrl"].startswith("/campus/")
               and not (HERE.parents[1] / "apps/web/public" / e["imageUrl"][1:]).exists()}
    assert not missing


def test_blue_roof_pieces_are_drawn(tmp_path):
    from PIL import Image
    from campusmap import props
    props.render_all(tmp_path)
    for piece in ("", "-tl", "-t", "-tr", "-l", "-r", "-bl", "-b", "-br"):
        im = Image.open(tmp_path / f"roof-e{piece}.png").convert("RGBA")
        assert im.size == (32, 32) and im.getextrema()[3] == (255, 255)  # opaque
        r, g, b, _ = im.resize((1, 1)).getpixel((0, 0))
        assert b > r + 25 and b > g
