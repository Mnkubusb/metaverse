import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap import roads  # noqa: E402
from campusmap.geo import Feature  # noqa: E402
from campusmap.raster import Grid  # noqa: E402


def road(points, width=3, osm_id=1):
    return Feature(kind="road", name=None, points=points, osm_id=osm_id, width=width)


def test_render_draws_asphalt_and_sidewalk_along_a_diagonal():
    im = roads.render([road([(2, 2), (18, 18)])], 20, 20)
    assert im.size == (640, 640)
    assert im.getpixel((10 * 32, 10 * 32))[:3] == roads.ASPHALT[:3]       # on the centre line
    assert im.getpixel((10 * 32 + 45, 10 * 32 - 45))[:3] == roads.SIDEWALK[:3]  # ~2 tiles off, perpendicular
    assert im.getpixel((2 * 32, 17 * 32))[3] == 0                        # far away: transparent


def test_slice_dedupes_identical_tiles_and_skips_empty_ones():
    im = roads.render([road([(0, 5.5), (20, 5.5)])], 20, 12)
    tiles, cells = roads.slice_tiles(im)
    assert len(cells) > 0 and all(0 <= x < 20 and 0 <= y < 12 for x, y in cells)
    assert len(tiles) < len(cells)  # straight road = few distinct tiles
    assert all(Image.open(__import__("io").BytesIO(png)).size == (32, 32) for png in tiles.values())
    assert all(cells[c][0] in tiles and cells[c][1:] == (1, 1) for c in cells)


def test_slice_in_blocks_covers_the_road_with_few_pictures():
    im = roads.render([road([(0, 5.5), (20, 5.5)])], 20, 12)
    single_tiles, single = roads.slice_tiles(im)
    tiles, cells = roads.slice_tiles(im, block=4)
    assert len(cells) < len(single) / 2
    # every road tile is inside exactly one block, and blocks are clipped at the edge
    covered = set()
    for (x, y), (key, w, h) in cells.items():
        assert key in tiles and x % 4 == 0 and y % 4 == 0 and x + w <= 20 and y + h <= 12
        assert Image.open(__import__("io").BytesIO(tiles[key])).size == (w * 32, h * 32)
        covered |= {(x + dx, y + dy) for dx in range(w) for dy in range(h)}
    assert set(single) <= covered


def test_slice_clears_tiles_it_is_told_not_to_keep():
    im = roads.render([road([(0, 5.5), (20, 5.5)])], 20, 12)
    _, all_cells = roads.slice_tiles(im)
    _, cells = roads.slice_tiles(im, keep=lambda x, y: x >= 10)
    assert cells and all(x >= 10 for x, _ in cells) and len(cells) < len(all_cells)


def test_classify_marks_walkable_road_and_sidewalk_cells():
    im = roads.render([road([(0, 5.5), (20, 5.5)])], 20, 12)
    grid = Grid(20, 12)
    roads.classify(im, grid)
    assert grid.get(10, 5) == "road" and grid.get(10, 4) == "road" and grid.get(10, 6) == "road"
    assert grid.get(10, 3) == "sidewalk" and grid.get(10, 7) == "sidewalk"
    assert grid.get(10, 1) == "grass"


def test_diagonal_road_cells_form_a_connected_walkable_path():
    im = roads.render([road([(2, 2), (18, 18)])], 20, 20)
    grid = Grid(20, 20)
    roads.classify(im, grid)
    cells = set(grid.find("road"))
    assert (2, 2) in cells and (18, 18) in cells
    # 4-connected walk from one end to the other
    seen, stack = {(2, 2)}, [(2, 2)]
    while stack:
        x, y = stack.pop()
        for n in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if n in cells and n not in seen:
                seen.add(n)
                stack.append(n)
    assert (18, 18) in seen


def test_texture_keeps_tile_keys_and_dedup():
    im = roads.render([road([(0, 5.5), (20, 5.5)])], 20, 12)
    art = roads.texture(im)
    assert art.tobytes() != im.tobytes()  # something was textured
    flat_tiles, flat_cells = roads.slice_tiles(im)
    tiles, cells = roads.slice_tiles(im, art)
    assert cells == flat_cells and tiles.keys() == flat_tiles.keys()
    assert any(tiles[k] != flat_tiles[k] for k in tiles)


def test_slice_in_blocks_with_cleared_tiles_as_the_generator_calls_it():
    im = roads.render([road([(0, 5.5), (20, 5.5)])], 20, 12)
    _, single = roads.slice_tiles(im, keep=lambda x, y: x < 6)
    tiles, cells = roads.slice_tiles(im, block=4, keep=lambda x, y: x < 6)
    assert cells and all(x < 6 for x, _ in cells)  # blocks starting at x=0 and x=4 only
    for (x, y), (key, w, h) in cells.items():
        img = Image.open(__import__("io").BytesIO(tiles[key]))
        # tiles of a block past x=6 are cleared: transparent in the picture
        for tx in range(w):
            if x + tx >= 6:
                assert all(img.getpixel((tx * 32 + i, j))[3] == 0 for i in range(0, 32, 8) for j in range(0, h * 32, 8))
    covered = {(x + dx, y + dy) for (x, y), (_, w, h) in cells.items() for dx in range(w) for dy in range(h)}
    assert set(single) <= covered
