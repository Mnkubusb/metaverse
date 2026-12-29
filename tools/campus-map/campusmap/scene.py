"""Vector description of a map's outdoors for the 3D renderer (apps/web/lib/world3d).

The tile JSON drives collision and the 2D view; this keeps the shapes the tiles were rasterized
from, so the 3D view can draw true building outlines, road ribbons and individual props.

  features  buildings (with courtyard holes and storeys), roads, lawns, paving, water ...
            points are tile coordinates (floats); polygons repeat the first point last
  props     every outdoor placement that is not ground or building skin: trees, lamps, benches,
            cars, doors, signs (with their text) ...
"""
import math

from .corrections import FLOORS, GARDEN_BOARDS, GATE_BOARD, LOOK, SHOWS
from .layout import building_cells
from .raster import _simplify, snap45

SKIN = ("wall-", "wallbase-", "window-", "roof-", "block-")


def _area(points):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(points, points[1:])) / 2


def inset(points, d):
    """Polygon moved inwards by d (mitred corners), or None when d leaves nothing inside.

    `points` repeats its first point last.
    """
    ring = points[:-1]
    n = len(ring)
    sign = 1 if _area(points) > 0 else -1
    out = []
    for i in range(n):
        (ax, ay), (bx, by), (cx, cy) = ring[i - 1], ring[i], ring[(i + 1) % n]
        e1 = (bx - ax, by - ay)
        e2 = (cx - bx, cy - by)
        l1, l2 = math.hypot(*e1) or 1, math.hypot(*e2) or 1
        # inward normals of the two edges at this corner
        n1 = (-e1[1] / l1 * sign, e1[0] / l1 * sign)
        n2 = (-e2[1] / l2 * sign, e2[0] / l2 * sign)
        mx, my = n1[0] + n2[0], n1[1] + n2[1]
        k = d / max(0.35, (mx * n1[0] + my * n1[1]))
        out.append((bx + mx * k, by + my * k))
    out.append(out[0])
    # inset past the middle the ring turns inside out: its edges run backwards (or shrink to nothing).
    # A few short edges at sharp concave corners can flip and still leave a fine courtyard, so this
    # goes by most of the outline.
    forward = backward = 0.0
    for (ax, ay), (bx, by), (px, py), (qx, qy) in zip(points, points[1:], out, out[1:]):
        length = math.hypot(bx - ax, by - ay)
        if (bx - ax) * (qx - px) + (by - ay) * (qy - py) > 1e-9:
            forward += length
        else:
            backward += length
    # past the middle on the narrow side only, the ring flips over instead
    flipped = _area(out) * sign <= 0
    return out if forward > backward and not flipped else None


def _pts(points):
    return [[round(x, 2), round(y, 2)] for x, y in points]


def _floors(f, lay):
    if f.name and f.name in lay.building_meta:
        return lay.building_meta[f.name][1]
    if f.name:
        return f.storeys or FLOORS.get(f.name, 1)
    return f.storeys or 1 + (f.osm_id * 2654435761 >> 7) % 2  # unnamed: one or two, stable per building


def build(lay, map_id, cover=None):
    feats = []
    holes = {}
    for f in lay.features:
        if f.kind == "courtyard":
            holes.setdefault(f.name, []).append(_pts(f.points))
    for f in lay.features:
        if f.kind == "courtyard":
            continue
        d = {"k": f.kind}
        points = f.points
        if f.kind == "building":
            if not points:  # packed houses only exist as grid cells
                cells = building_cells(lay.grid, f.osm_id)
                if not cells:
                    continue
                xs, ys = [c[0] for c in cells], [c[1] for c in cells]
                x0, y0, x1, y1 = min(xs) + 0.12, min(ys) + 0.12, max(xs) + 0.88, max(ys) + 0.88
                points = [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
                d["house"] = True
            d["floors"] = max(_floors(f, lay), SHOWS.get(f.name, 0))
            d["style"] = f.style or "d"
            h = list(holes.get(f.name, [])) if f.name else []
            if f.yard:
                yard = inset(points, f.yard)
                if yard:
                    h.append(_pts(yard))
            if h:
                d["holes"] = h
        if f.name:
            d["n"] = f.name
        if f.kind == "building" and f.name in LOOK:
            d["look"] = LOOK[f.name]
        if f.kind == "building" and f.name in lay.fronts:
            d["front"] = list(lay.fronts[f.name])
        if f.kind == "lawn" and f.name in lay.hedged:
            d["gate"] = [round(v, 2) for v in lay.hedged[f.name]]
            if f.name in GARDEN_BOARDS:
                d["t"] = GARDEN_BOARDS[f.name]
            d["hedge"] = _pts(lay.hedges[f.name][0])
        if f.width:
            d["w"] = f.width
        if f.sub:
            d["sub"] = f.sub
        if f.kind == "road":
            # a true course is drawn as it is (the tiles jog along within a tile of it); else the
            # same 45/90 degree legs the tiles were cut from
            points = _simplify(points, 0.1) if f.true else snap45(points)
        d["p"] = _pts(points)
        feats.append(d)

    props = []
    shut = {*lay.inside, *lay.inside.values()}
    planted = set().union(*(tiles for _, tiles in lay.hedges.values()))  # drawn along their outline
    for p in lay.placements:
        if p.area != "main":
            continue
        e = lay.elements[p.key]
        if e.layer == "floor" or p.key.startswith(SKIN) or p.key.startswith("road:"):
            continue
        d = {"k": p.key, "x": p.x, "y": p.y, "w": e.width, "h": e.height, "img": e.image_url}
        if p.key in lay.signs and p.key.startswith("sign:") and lay.signs[p.key] in shut:
            continue  # a name on the plan only: there is no door for a board to hang over
        if p.key in lay.signs:
            d["t"] = lay.signs[p.key]
        if p.key == "hedge" and (p.x, p.y) in planted:
            d["row"] = True
        if p.key == "gate-arch" and lay.gate:
            d["t"], d["gate"] = GATE_BOARD, lay.gate
        props.append(d)

    return {
        "id": map_id, "width": lay.width, "height": lay.height,
        "spawn": list(lay.spawn),
        "features": feats,
        "props": props,
        "doors": [{"n": n, "x": x, "y": y} for (n, x, y) in lay.doors],
        # how many outdoor placements the map has: a space whose own elements differ (edited, or
        # made from an older version of the map) no longer matches this scene
        "placements": sum(1 for p in lay.placements if p.area == "main"),
        # how green the ground is, cell by cell (cover.py); places without one are grass all over
        **({"cover": cover} if cover else {}),
    }
