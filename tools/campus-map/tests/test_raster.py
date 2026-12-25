import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from campusmap.raster import Grid, bbox_of, fill_polygon, stroke_polyline  # noqa: E402


def test_grid_bounds():
    g = Grid(3, 2)
    assert g.get(2, 1) == "grass" and g.get(3, 0) is None and g.get(-1, 0) is None
    g.set(5, 5, "road")  # outside: ignored
    assert g.find("road") == []


def test_fill_square_exact_cells():
    g = Grid(10, 10)
    fill_polygon(g, [(2, 2), (6, 2), (6, 6), (2, 6), (2, 2)], "building:1")
    cells = set(g.find("building:1"))
    assert cells == {(x, y) for x in range(2, 6) for y in range(2, 6)}


def test_fill_concave_l_shape():
    g = Grid(10, 10)
    pts = [(0, 0), (4, 0), (4, 2), (2, 2), (2, 4), (0, 4), (0, 0)]
    fill_polygon(g, pts, "b")
    cells = set(g.find("b"))
    assert (3, 3) not in cells and (1, 3) in cells and (3, 1) in cells
    assert len(cells) == 12


def test_fill_clips_outside_grid():
    g = Grid(4, 4)
    fill_polygon(g, [(-3, -3), (2, -3), (2, 2), (-3, 2), (-3, -3)], "b")
    assert set(g.find("b")) == {(x, y) for x in range(0, 2) for y in range(0, 2)}


def test_stroke_horizontal_width_2():
    g = Grid(10, 10)
    stroke_polyline(g, [(0, 5), (10, 5)], 2, "road")
    cells = set(g.find("road"))
    assert cells == {(x, y) for x in range(10) for y in (4, 5)}


def test_stroke_width_3_is_centred():
    g = Grid(10, 10)
    stroke_polyline(g, [(0, 5.5), (10, 5.5)], 3, "road")
    ys = {y for _, y in g.find("road")}
    assert ys == {4, 5, 6}


def test_bbox_of():
    assert bbox_of([(1.2, 3.9), (4.7, 0.1)]) == (1, 0, 4, 3)


def test_orthogonalize_turns_diagonal_into_l_legs():
    from campusmap.raster import orthogonalize
    pts = orthogonalize([(0, 0), (10, 10)])
    assert pts == [(0, 0), (10, 0), (10, 10)]


def test_orthogonalize_vertical_first_when_steeper():
    from campusmap.raster import orthogonalize
    assert orthogonalize([(0, 0), (3, 10)]) == [(0, 0), (0, 10), (3, 10)]


def test_orthogonalize_simplifies_jitter_first():
    from campusmap.raster import orthogonalize
    # tiny wobble along a straight line collapses to a single leg
    assert orthogonalize([(0, 0), (5, 0.4), (10, 0)]) == [(0, 0), (10, 0)]


def test_orthogonalize_keeps_endpoints():
    from campusmap.raster import orthogonalize
    pts = orthogonalize([(1.2, 3.4), (7.7, 2.1), (9.9, 8.8)])
    assert pts[0] == (1.2, 3.4) and pts[-1] == (9.9, 8.8)
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        assert ax == bx or ay == by


def test_orthogonalize_bounds_deviation_on_long_diagonals():
    from campusmap.raster import _dist_to_segment, orthogonalize
    pts = orthogonalize([(0, 0), (48, 48)])
    assert len(pts) > 3
    for (x, y) in pts:
        assert _dist_to_segment(x, y, 0, 0, 48, 48) <= 12


def test_snap45_splits_into_diagonal_and_straight_legs_through_tile_centres():
    from campusmap.raster import snap45
    pts = snap45([(0.2, 0.1), (10.4, 7.3)])
    assert pts == [(0.5, 0.5), (7.5, 7.5), (10.5, 7.5)]


def test_snap45_keeps_pure_diagonals_and_straights():
    from campusmap.raster import snap45
    assert snap45([(0, 0), (5, 5)]) == [(0.5, 0.5), (5.5, 5.5)]
    assert snap45([(0, 3), (9, 3)]) == [(0.5, 3.5), (9.5, 3.5)]


def _off(p, line):
    from campusmap.raster import _dist_to_segment
    return min(_dist_to_segment(*p, *a, *b) for a, b in zip(line, line[1:]))


def test_snap45_true_stays_by_a_gently_sloping_road():
    from campusmap.raster import snap45
    road = [(0.5, 0.5), (90.5, 14.5)]
    assert max(_off(p, road) for p in snap45(road)) > 8          # one diagonal, then straight: far off
    fine = snap45(road, true=True)
    assert max(_off(p, road) for p in fine) < 1.6
    assert fine[0] == road[0] and fine[-1] == road[-1]
    for (ax, ay), (bx, by) in zip(fine, fine[1:]):               # still only 45 and 90 degree legs, on tile centres
        assert ax == bx or ay == by or abs(ax - bx) == abs(ay - by)
        assert ax % 1 == ay % 1 == 0.5 and (ax, ay) != (bx, by)


def test_snap45_true_keeps_small_bends_and_simple_roads():
    from campusmap.raster import snap45
    bend = [(0.5, 0.5), (1.5, 20.5), (6.5, 30.5)]
    assert max(_off(p, snap45(bend, true=True)) for p in bend) < 0.8
    assert snap45([(0, 0), (5, 5)], true=True) == [(0.5, 0.5), (5.5, 5.5)]
    assert snap45([(0, 3), (9, 3)], true=True) == [(0.5, 3.5), (9.5, 3.5)]
    assert snap45([(4, 4), (4.1, 4.2)], true=True)               # shorter than a tile: no crash
