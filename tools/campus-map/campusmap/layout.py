"""Turn classified features into a cell grid, then into element placements."""
import re
from dataclasses import dataclass, field

from .autotile import ring_variant
from . import roads
from .props import PROP_LAYERS, PROP_SIZES
from .raster import Grid, _dist_to_segment, _simplify, bbox_of, fill_polygon, stroke_polyline

# w, h in tiles for every sliced sprite (see tools/campus-map/tiles.toml)
SPRITE_SIZES = {
    **{k: (1, 1) for k in (
        "grass-a", "grass-b", "grass-c", "grass-d", "lawn", "flowerbed", "court", "paver", "asphalt",
        "road-h", "road-v", "road-x", "road-plain", "mark-p", "mark-bike",
        "roof-a", "roof-b", "roof-c", "roof-d", "roof-e",
        "wall-a", "wall-b", "wall-c", "wall-d",
        "wallbase-a", "wallbase-b", "wallbase-c", "wallbase-d",
        "window-a", "window-b", "window-c", "window-d",
        "bike", "bin", "cone", "sidewalk")},
    **{f"roof-{s}-{v}": (1, 1) for s in "abcde" for v in ("tl", "t", "tr", "l", "r", "bl", "b", "br")},
    "door": (2, 2), "tree-a": (1, 2), "tree-b": (1, 2), "lamp": (1, 2), "bench": (2, 1),
    "car-h-green": (2, 1), "car-h-gray": (2, 1), "car-h-orange": (2, 1),
    "car-v-green": (2, 2), "car-v-gray": (2, 2), "car-v-orange": (2, 2),
    "flag": (1, 2), "gate-pillar": (1, 2), "gate-arch": (5, 2),
    "forest-a": (3, 3), "forest-b": (3, 3), "forest-c": (3, 3),  # canopy blocks rendered by emit
    "forest-big-a": (6, 6), "forest-big-b": (6, 6), "forest-big-c": (6, 6),
    # hand-made boards kept from the previous map; the notices API finds them by element id
    "notice-board": (2, 2), "sign-welcome": (3, 2), "sign-hostels": (3, 2),
    # legacy hand-drawn props reused by the Bilaspur place maps
    "auto": (2, 1), "cow": (2, 1), "tea-stall": (3, 2), "scooter-blue": (1, 1), "scooter-red": (1, 1),
    "fountain": (3, 3), "hedge": (1, 1),
    **PROP_SIZES,
}

BLOCKING = {"water", "rail", "fence"}
FLOOR = {"grass-a", "grass-b", "grass-c", "grass-d", "lawn", "flowerbed", "court", "paver", "asphalt", "sidewalk",
         "road-h", "road-v", "road-x", "road-plain", "mark-p", "mark-bike"}
TOP = {"gate-arch"}
GATE_WALL = "wall-d"  # the boundary wall beside a gate
GATE_WALL_LEN = 5
NON_STATIC_OBJECTS = {"door"}

STYLES = ["a", "b", "c", "d"]
WALLS = {"e": "d"}  # roof styles without walls of their own
SIGN_W, SIGN_H = 3, 1
TREE_SPACING = 6
LAMP_SPACING = 12
FOREST_MARGIN = 3   # tiles of clear ground around roads, buildings, lawns
ROAD_BLOCK = 4      # roads are placed as 4x4-tile pictures: a whole campus in ~1.5k placements
DOOR_APPROACH = 3  # tiles in front of a door kept free of props
CAR_KEYS = ["car-h-green", "car-h-gray", "car-h-orange"]
CAR_V_KEYS = ["car-v-green", "car-v-gray", "car-v-orange"]


@dataclass
class Placement:
    key: str
    x: int
    y: int
    area: str = "main"          # "main" outdoors, or a building interior's area id
    to: tuple | None = None     # doors: (area id, x, y) the player is moved to


@dataclass
class ElementDef:
    key: str
    image_url: str
    width: int
    height: int
    static: bool
    layer: str


@dataclass
class Layout:
    width: int
    height: int
    elements: dict = field(default_factory=dict)
    placements: list = field(default_factory=list)
    spawn: tuple = (0, 0)
    doors: list = field(default_factory=list)
    # name -> (x, y): a way in through a west wall; (x, y) and (x, y + 1) are the tiles outside it
    fronts: dict = field(default_factory=dict)
    inside: dict = field(default_factory=dict)  # building -> the one whose corridor it is entered from
    named: list = field(default_factory=list)   # every named building placed, in order: each has rooms
    hedged: dict = field(default_factory=dict)  # garden name -> (x, y) of its gate
    hedges: dict = field(default_factory=dict)  # garden name -> (outline of the hedged ground, the hedge tiles along it)
    gate: dict | None = None  # the college gate: middles of its pillars x0, x1, their z, wall tiles left and right
    signs: dict = field(default_factory=dict)
    footprints: dict = field(default_factory=dict)  # building name -> (w, h) of its bbox, for interiors
    building_meta: dict = field(default_factory=dict)  # building name -> (template, storeys) when set by a place plan
    road_tiles: dict = field(default_factory=dict)  # pixel-hash -> PNG bytes of the rendered road tiles
    features: list = field(default_factory=list)   # everything the layout was built from (scene.py)
    grid: object = None

    def element(self, key, w=None, h=None, image_url=None):
        if key not in self.elements:
            w, h = (w, h) if w else SPRITE_SIZES[key]
            layer = "floor" if key in FLOOR or key.startswith("road:") else \
                "topObjects" if key in TOP or key.startswith("gate-arch") else \
                "wall" if key.startswith(("wall-", "wallbase-", "window-", "roof-", "forest-", "block-")) else \
                PROP_LAYERS.get(key, "objects")
            static = key not in NON_STATIC_OBJECTS and layer not in ("floor", "topObjects")
            self.elements[key] = ElementDef(key, image_url or f"/campus/{key}.png", w, h, static, layer)
        return self.elements[key]

    def put(self, key, x, y, **kw):
        self.element(key, **kw)
        self.placements.append(Placement(key, x, y))


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


# ----------------------------------------------------------------------------- grid painting

def paint(features, width, height):
    """Rasterize features into a Grid. Later kinds win: ground < road < building."""
    grid = Grid(width, height)
    order = {"lawn": 0, "court": 0, "paver": 0, "asphalt": 0, "road": 1, "building": 2, "courtyard": 3,
             **{k: 1 for k in roads.TERRAIN_KINDS}}
    grid.road_image = roads.render(features, width, height)
    for f in sorted(features, key=lambda f: order[f.kind]):
        if f.kind in ("road", "courtyard") or f.kind in roads.TERRAIN_KINDS:
            continue  # painted at pixel level (roads.render) so diagonals stay diagonal; courtyards: last
        elif f.kind == "building":
            fill_polygon(grid, f.points, f"building:{f.osm_id}")
        else:
            fill_polygon(grid, f.points, f.kind)
    roads.classify(grid.road_image, grid)
    roads.classify_terrain(grid.road_image, grid)
    grid.road_art = roads.texture(grid.road_image)  # flat image kept: classify and tile keys use it
    # buildings win over roads where OSM data overlaps
    for f in features:
        if f.kind == "building":
            fill_polygon(grid, f.points, f"building:{f.osm_id}")
    carve_courtyards(grid, features)
    return grid


def carve_courtyards(grid, features):
    """Open courtyards inside buildings (corrections.COURTYARDS and RING_DEPTH) back to grass."""
    for f in features:
        if f.kind == "courtyard":
            probe = Grid(grid.width, grid.height, fill="")
            fill_polygon(probe, f.points, "yard")
            for (x, y) in probe.find("yard"):
                if (grid.get(x, y) or "").startswith("building:"):
                    grid.set(x, y, "grass")
        elif f.kind == "building" and f.yard:
            tag = f"building:{f.osm_id}"
            cells = set(grid.find(tag))
            d = f.yard
            for (x, y) in cells:
                if all((x + dx, y + dy) in cells for dx in range(-d, d + 1) for dy in range(-d, d + 1)):
                    grid.set(x, y, "grass")


def building_cells(grid, osm_id):
    return grid.find(f"building:{osm_id}")


# ----------------------------------------------------------------------------- buildings

def nearest_road_side(grid, cells):
    """Which side (N/E/S/W) of the footprint has the closest road cell."""
    xs = [c[0] for c in cells]
    ys = [c[1] for c in cells]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    best, best_d = "S", None
    for (x, y) in grid.find("road"):
        d = (x - cx) ** 2 + (y - cy) ** 2
        if best_d is None or d < best_d:
            best_d = d
            dx, dy = x - cx, y - cy
            best = ("E" if dx > 0 else "W") if abs(dx) > abs(dy) else ("S" if dy > 0 else "N")
    return best


def open_cells(grid):
    """Cells reachable from any road without crossing a building (grid-level flood)."""
    seen = set(grid.find("road"))
    stack = list(seen)
    while stack:
        x, y = stack.pop()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            c = grid.get(nx, ny)
            if c is None or c.startswith("building:") or (nx, ny) in seen:
                continue
            seen.add((nx, ny))
            stack.append((nx, ny))
    return seen


def door_position(cells, open_set=None, at=None):
    """Door is always on the bottom edge (top-down art), centred on the widest bottom run
    whose approach cell (directly below) is open ground; any bottom run if none is. `at`: the
    real door's place, for one that is as near to it as the wall allows."""
    cellset = set(cells)
    bottom = [(x, y) for (x, y) in cells if (x, y + 1) not in cellset]
    if open_set is not None:
        reachable = [(x, y) for (x, y) in bottom if (x, y + 1) in open_set]
        if reachable:
            bottom = reachable
    # longest horizontal run of bottom cells sharing the same y
    runs = []
    for x, y in sorted(bottom):
        if runs and runs[-1][1] == y and runs[-1][2] == x - 1:
            runs[-1][2] = x
        else:
            runs.append([x, y, x])
    if at:
        wide = [r for r in runs if r[2] > r[0]] or runs
        x0, y, x1 = min(wide, key=lambda r: (max(r[0] - at[0], at[0] - r[2] - 1, 0) + abs(r[1] + 1 - at[1]), r[0]))
        return max(x0, min(round(at[0]) - 1, x1 - 1)), y - 1
    x0, y, x1 = max(runs, key=lambda r: r[2] - r[0])
    dx = x0 + (x1 - x0 + 1 - 2) // 2
    return dx, y - 1  # 2x2 door; its bottom row is the ring's bottom row


def front_door(grid, cells, at):
    """The tile outside a west wall beside `at` (and the one below it) for a way in there, or None
    where there is no straight wall with room before it."""
    x, y = int(at[0]), int(at[1])
    y -= at[1] - y < 0.5  # the pair of rows whose middle is nearest
    cellset = set(cells)
    walls = [min((cx for cx, cy in cellset if cy == row and abs(cx - x) <= 4), default=None) for row in (y, y + 1)]
    if walls[0] is None or walls[0] != walls[1]:
        return None
    out = walls[0] - 1
    for tx in (out, out - 1):
        for row in (y, y + 1):
            if grid.get(tx, row) in (None, *BLOCKING) or grid.get(tx, row).startswith("building:"):
                return None
    return out, y


def entered_inside(grid, buildings, fronts, inside):
    """building -> host for `inside` {host: [building, ...]}, of those on the map. A host needs a
    front (`fronts`) that works, or everything keeps its outside doors."""
    ids = {f.name: f.osm_id for f in buildings if f.name and building_cells(grid, f.osm_id)}  # (one can be too small for a tile)
    return {name: host for host, names in inside.items()
            if host in ids and host in fronts and front_door(grid, building_cells(grid, ids[host]), fronts[host])
            for name in names if name in ids}


def place_building(lay, grid, feat, style, rng, open_set=None, at=None, front=None):
    """`lay.inside` says which buildings have no door in their south wall."""
    cells = building_cells(grid, feat.osm_id)
    if not cells:
        return
    cellset = set(cells)
    same = lambda x, y: (x, y) in cellset  # noqa: E731
    door = door_position(cells, open_set, at) if feat.name else None
    shut = feat.name and (feat.name in lay.inside or feat.name in lay.inside.values())
    door_cells = set()
    if door and not shut:
        dx, dy = door
        door_cells = {(dx, dy + 1), (dx + 1, dy + 1)}
    inner = {(x, y) for (x, y) in cells if ring_variant(same, x, y) == "inner"}
    same_inner = lambda x, y: (x, y) in inner  # noqa: E731
    roof_piece = {"corner-tl": "tl", "top": "t", "corner-tr": "tr", "left": "l", "right": "r",
                  "corner-bl": "bl", "bottom": "b", "corner-br": "br"}
    if feat.sub == "shelter" or (style == "e" and not door):  # from above there is only its roof
        for (x, y) in sorted(cells):
            v = ring_variant(same, x, y)
            lay.put(f"roof-{style}" if v == "inner" else f"roof-{style}-{roof_piece[v]}", x, y)
        return
    walls = WALLS.get(style, style)
    for (x, y) in sorted(cells):
        v = ring_variant(same, x, y)
        if v == "inner":
            rv = ring_variant(same_inner, x, y)
            lay.put(f"roof-{style}" if rv == "inner" else f"roof-{style}-{roof_piece[rv]}", x, y)
        elif v in ("bottom", "corner-bl", "corner-br"):
            if (x, y) in door_cells:
                continue
            key = f"window-{walls}" if (x % 3 == 1 and v == "bottom") else f"wallbase-{walls}"
            lay.put(key, x, y)
        else:
            lay.put(f"wall-{walls}", x, y)
    if door:
        dx, dy = door
        lay.named.append(feat.name)
        if not shut:
            lay.put("door", dx, dy)
            lay.doors.append((feat.name, dx, dy))
        way = front and front_door(grid, cells, front)
        if way:
            lay.fronts[feat.name] = way
            for y in (way[1], way[1] + 1):
                if grid.get(way[0], y) == "grass":
                    grid.set(way[0], y, "paver")
        xs = [c[0] for c in cells]
        ys = [c[1] for c in cells]
        lay.footprints[feat.name] = (max(xs) - min(xs) + 1, max(ys) - min(ys) + 1)
        key = f"sign:{slug(feat.name)}"
        lay.signs[key] = feat.name
        lay.put(key, dx - (SIGN_W - 2) // 2, dy - 1, w=SIGN_W, h=SIGN_H, image_url=f"/campus/sign-{slug(feat.name)}.png")
        if shut:
            return
        # approach: paver strip from the door down to the nearest road row (or 3 tiles)
        for y in range(dy + 2, min(dy + 2 + DOOR_APPROACH, grid.height)):
            for x in (dx, dx + 1):
                if grid.get(x, y) == "grass":
                    grid.set(x, y, "paver")
        side = nearest_road_side(grid, cells)
        if side == "N":
            # road is behind: pave a path around the building's nearest vertical edge
            xs = [c[0] for c in cells]
            ex = min(xs) - 1 if dx - min(xs) < max(xs) - dx else max(xs) + 1
            for y in range(min(c[1] for c in cells) - 1, dy + 2 + DOOR_APPROACH):
                if grid.get(ex, y) == "grass":
                    grid.set(ex, y, "paver")


# ----------------------------------------------------------------------------- ground + props

def approach_cells(lay):
    cells = set()
    for (_, dx, dy) in lay.doors:
        for x in (dx, dx + 1):
            for y in range(dy + 2, dy + 2 + DOOR_APPROACH):
                cells.add((x, y))
    for (fx, fy) in lay.fronts.values():
        cells |= {(x, y) for x in range(fx - DOOR_APPROACH + 1, fx + 1) for y in (fy, fy + 1)}
    return cells


def hedge_gardens(lay, grid, features, occupied, hedged):
    """A hedge along the edge of each lawn named in `hedged` {name: (x, y) of its gate}, two tiles
    open at the gate and nothing planted inside or outside that."""
    for f in features:
        if f.kind != "lawn" or f.name not in hedged:
            continue
        gx, gy = hedged[f.name]
        probe = Grid(grid.width, grid.height, fill="")
        fill_polygon(probe, f.points, "lawn")
        lawn = {c for c in probe.find("lawn") if grid.get(*c) == "lawn"}
        edge = sorted(c for c in lawn if any((c[0] + dx, c[1] + dy) not in lawn and grid.get(c[0] + dx, c[1] + dy) != "paver"
                                             for dx in (-1, 0, 1) for dy in (-1, 0, 1)))
        if len(edge) < 3:
            continue
        far = lambda c: (c[0] + 0.5 - gx) ** 2 + (c[1] + 0.5 - gy) ** 2  # noqa: E731
        gap = min(((a, b) for a in edge for b in edge if a < b and abs(a[0] - b[0]) + abs(a[1] - b[1]) == 1
                   and _through(a, b, edge)), key=lambda ab: far(ab[0]) + far(ab[1]), default=())
        lay.hedged[f.name] = (gx, gy)
        ring = outline(lawn)
        # (ground cut in two has one part outside that ring: its tiles are drawn one by one)
        sides = list(zip(ring, ring[1:] + ring[:1]))
        lay.hedges[f.name] = (ring, {(x, y) for x, y in edge if any(_dist_to_segment(x + 0.5, y + 0.5, *a, *b) <= 1.3 for a, b in sides)})
        for x, y in edge:
            occupied.add((x, y))
            if (x, y) not in gap:
                lay.put("hedge", x, y)
        occupied.update((x + dx, y + dy) for x, y in gap for dx in (-1, 0, 1) for dy in (-1, 0, 1))
        # trees all over it, never two side by side so that one can walk between them
        for x, y in sorted(lawn):
            if (x + 2 * (y // 2)) % 4 == 0 and y % 2 == 0 and not {(x, y), (x, y - 1)} & occupied and (x, y - 1) in lawn:
                if (x * 7 + y * 13) % 9:  # a gap here and there
                    lay.put("tree-a" if (x * 5 + y * 3) % 7 < 3 else "tree-b", x, y - 1)
                    occupied.update({(x, y), (x, y - 1)})


def outline(cells, tol=0.75):
    """The outer edge of a set of cells as a ring of few straight sides, within `tol` tiles of theirs."""
    after = {}
    for x, y in cells:  # each side with nothing beyond it, the cells on its right
        for dx, dy, a, b in ((0, -1, (x, y), (x + 1, y)), (1, 0, (x + 1, y), (x + 1, y + 1)),
                             (0, 1, (x + 1, y + 1), (x, y + 1)), (-1, 0, (x, y + 1), (x, y))):
            if (x + dx, y + dy) not in cells:
                after.setdefault(a, []).append(b)
    rings = []
    while after:
        start = min(after)
        ring, at = [], start
        while at in after:
            ring.append(at)
            ways = after[at]
            nxt = ways.pop()
            if not ways:
                del after[at]
            at = nxt
        rings.append(ring)
    area = lambda r: abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1])))  # noqa: E731
    ring = max(rings, key=area)
    # two corners far apart, and as few points as will do between them
    i = min(range(len(ring)), key=lambda k: sum(ring[k]))
    ring = ring[i:] + ring[:i]
    j = max(range(len(ring)), key=lambda k: (ring[k][0] - ring[0][0]) ** 2 + (ring[k][1] - ring[0][1]) ** 2)
    return _simplify(ring[:j + 1], tol)[:-1] + _simplify(ring[j:] + ring[:1], tol)[:-1]


def _through(a, b, edge):
    """Whether taking a and b out of the hedge leaves a way through: both in one straight piece of it."""
    d = (b[0] - a[0], b[1] - a[1])
    return (a[0] - d[0], a[1] - d[1]) in edge and (b[0] + d[0], b[1] + d[1]) in edge


def free(grid, lay, x, y, w, h, keep_clear, ground=("grass", "lawn")):
    """True when a w x h prop anchored at (x, y) sits fully on `ground` cells and off approaches."""
    for dx in range(w):
        for dy in range(h):
            c = grid.get(x + dx, y + dy)
            if c not in ground or (x + dx, y + dy) in keep_clear:
                return False
    return True


def place_ground(lay, grid, rng):
    on_ground = lambda x, y: grid.get(x, y) in ("road", "sidewalk", "grass", *roads.TERRAIN_KINDS)  # noqa: E731
    tiles, cells = roads.slice_tiles(grid.road_image, getattr(grid, "road_art", None), ROAD_BLOCK, on_ground)
    lay.road_tiles = tiles
    for y in range(grid.height):
        for x in range(grid.width):
            c = grid.cells[y][x]
            if c == "lawn":
                lay.put("flowerbed" if rng.random() < 0.08 else "lawn", x, y)
            elif c in ("court", "paver", "asphalt"):
                lay.put(c, x, y)
            # grass: the renderer paints the base itself (spaceGrid.tsx GROUND_TILES)
            # building cells get no floor: the wall/roof covers them
    for (x, y), (key, w, h) in sorted(cells.items()):
        lay.put(f"road:{key}", x, y, w=w, h=h, image_url=f"/campus/road-{key}.png")
    # water, tracks and fences block: invisible wall strips over them, one per horizontal run
    for y in range(grid.height):
        x = 0
        while x < grid.width:
            if grid.get(x, y) in BLOCKING:
                x0 = x
                while x < grid.width and grid.get(x, y) in BLOCKING:
                    x += 1
                lay.put(f"block-{x - x0}x1", x0, y, w=x - x0, h=1, image_url="/campus/block.png")
            else:
                x += 1


def place_props(lay, grid, features, rng, occupied=None, forest=True):
    keep_clear = approach_cells(lay)
    occupied = set() if occupied is None else occupied

    def take(key, x, y):
        w, h = SPRITE_SIZES[key]
        for dx in range(w):
            for dy in range(h):
                occupied.add((x + dx, y + dy))
        lay.put(key, x, y)

    def can(key, x, y, ground=("grass", "lawn")):
        w, h = SPRITE_SIZES[key]
        return free(grid, lay, x, y, w, h, keep_clear | occupied, ground)

    # trees + lamps along road edges
    roads = set(grid.find("road"))
    for (x, y) in sorted(roads):
        if (x, y - 1) not in roads and (x + y) % TREE_SPACING == 0:
            key = "tree-a" if rng.random() < 0.5 else "tree-b"
            if can(key, x, y - 4):
                take(key, x, y - 4)
        if (x, y + 1) not in roads and (x + y) % TREE_SPACING == 3:
            key = "tree-a" if rng.random() < 0.5 else "tree-b"
            if can(key, x, y + 2):
                take(key, x, y + 2)
        if (x, y - 1) not in roads and (x + y) % LAMP_SPACING == 3 and can("lamp", x, y - 4):
            take("lamp", x, y - 4)

    # benches in lawns
    for (x, y) in sorted(grid.find("lawn")):
        if (x * 7 + y * 3) % 23 == 0 and can("bench", x, y):
            take("bench", x, y)

    # cars / bikes in parking, a tile clear of roads and buildings (the 3D view draws those along
    # their real lines, up to a tile from the cells)
    def clear(x, y, w):
        return not any((grid.get(cx, cy) or "").startswith(("building", "road", "sidewalk"))
                       for cx in range(x - 1, x + w + 1) for cy in (y - 1, y, y + 1))

    for f in features:
        if f.kind != "asphalt":
            continue
        x0, y0, x1, y1 = bbox_of(f.points)
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                if grid.get(x, y) != "asphalt":
                    continue
                if f.sub == "parking":
                    if (x - x0) % 3 == 0 and (y - y0) % 2 == 0 and rng.random() < 0.7:
                        key = rng.choice(CAR_KEYS)
                        if all(grid.get(x + dx, y) == "asphalt" and (x + dx, y) not in occupied for dx in (0, 1)) and clear(x, y, 2):
                            take(key, x, y)
                elif f.sub == "motorcycle_parking":
                    if (x - x0) % 2 == 0 and (y - y0) % 2 == 0 and rng.random() < 0.6 and (x, y) not in occupied and clear(x, y, 1):
                        take("bike", x, y)
        mark = "mark-p" if f.sub == "parking" else "mark-bike"
        if grid.get(x0, y0) == "asphalt":
            lay.placements = [p for p in lay.placements if not (p.key == "asphalt" and (p.x, p.y) == (x0, y0))]
            lay.put(mark, x0, y0)

    # forest: every grass cell at least FOREST_MARGIN tiles from anything else gets dense trees
    if not forest:
        return place_door_props(lay, grid, can, take)
    open_cells = {(x, y) for y in range(grid.height) for x in range(grid.width) if grid.cells[y][x] != "grass"}
    near = set(open_cells)
    frontier = set(open_cells)
    for _ in range(FOREST_MARGIN):
        frontier = {(x + dx, y + dy) for (x, y) in frontier for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                    if grid.inside(x + dx, y + dy)} - near
        near |= frontier
    forest = {(x, y) for y in range(grid.height) for x in range(grid.width)
              if grid.cells[y][x] == "grass" and (x, y) not in near}
    # dense canopy blocks wherever a whole 6x6, then 3x3, is forest; single trees on the fringes
    for y in range(0, grid.height - 5, 6):
        for x in range(0, grid.width - 5, 6):
            cells = [(x + dx, y + dy) for dx in range(6) for dy in range(6)]
            if all(c in forest and c not in occupied for c in cells):
                take(rng.choice(["forest-big-a", "forest-big-b", "forest-big-c"]), x, y)
    for y in range(0, grid.height - 2, 3):
        for x in range(0, grid.width - 2, 3):
            cells = [(x + dx, y + dy) for dx in range(3) for dy in range(3)]
            if all(c in forest and c not in occupied for c in cells):
                take(rng.choice(["forest-a", "forest-b", "forest-c"]), x, y)
    for (tx, ty) in sorted(forest):
        if (tx, ty) in occupied or (tx + ty) % 2:
            continue
        key = "tree-a" if rng.random() < 0.5 else "tree-b"
        if can(key, tx, ty - 1):
            take(key, tx, ty - 1)

    place_door_props(lay, grid, can, take)


def open_pockets(lay, least=40):
    """Clearings of at least `least` tiles that single trees shut off get a way in: one tree goes.
    Repeated, because a clearing may open only onto another one."""
    while _open_pockets_once(lay, least):
        pass


def _open_pockets_once(lay, least):
    from .reach import _flood, blocked_tiles
    trees = {(p.x, p.y + lay.elements[p.key].height - 1): p for p in lay.placements
             if p.area == "main" and p.key in ("tree-a", "tree-b")}
    blocked, main = blocked_tiles(lay), _flood(lay)
    if not main:
        return False
    opened = False
    steps, seen = ((1, 0), (-1, 0), (0, 1), (0, -1)), set(main)
    for start in ((x, y) for y in range(lay.height) for x in range(lay.width)):
        if start in seen or start in blocked:
            continue
        pocket, stack = {start}, [start]
        while stack:
            x, y = stack.pop()
            for n in ((x + dx, y + dy) for dx, dy in steps):
                if 0 <= n[0] < lay.width and 0 <= n[1] < lay.height and n not in blocked and n not in pocket:
                    pocket.add(n)
                    stack.append(n)
        seen |= pocket
        gates = sorted((x + dx, y + dy) for x, y in pocket for dx, dy in steps
                       if (x + dx, y + dy) in trees and (x + 2 * dx, y + 2 * dy) in main)
        if len(pocket) >= least and gates:
            gate = trees[gates[len(gates) // 2]]
            lay.placements = [p for p in lay.placements if p is not gate]
            opened = True
    return opened


def place_door_props(lay, grid, can, take):
    # bins next to doors
    for (_, dx, dy) in lay.doors:
        if can("bin", dx + 2, dy + 1):
            take("bin", dx + 2, dy + 1)

    # one "Hostels" sign by the first hostel's door (the notices API expects this board)
    for (name, dx, dy) in lay.doors:
        if "hostel" in name.lower():
            spots = [(dx + o, dy + r) for r in (0, 1) for o in (-4, 3, -6, 5, -8, 7)]
            for x, y in spots:
                if can("sign-hostels", x, y, ground=("grass", "lawn", "sidewalk")):  # signs stand on pavements too
                    take("sign-hostels", x, y)
                    break
            break


# ----------------------------------------------------------------------------- gate + spawn

def main_gate(lay, grid, gate=None):
    """The college gate where `gate` (x, y) says, and the spawn by the main entrance. Without that
    the gate stands on the road in front of the Main Building (the real entrance
    plaza); without one it falls back to the southernmost road run nearest the centre.
    Pillars, flag, arch, and the spawn on that road."""
    roads = grid.find("road")
    main = next(((dx, dy) for name, dx, dy in lay.doors if name == "Main Building"), None)
    front = lay.fronts.get("Main Building")
    if front and not main:
        main = front[0] - 1, front[1] - 2  # so that it is the ground before the front that counts
    if gate:
        tx, ty = gate
        near = min(roads, key=lambda c: (c[0] + 0.5 - tx) ** 2 + (c[1] + 0.5 - ty) ** 2)
        y, centre_x = near[1], near[0]
        xs = sorted({x for x, cy in roads if cy in (y, y - 1)})  # clear of a slanting road's row above, too
    elif main:
        tx, ty = main[0] + 1, main[1] + 3
        near = min(roads, key=lambda c: (c[0] - tx) ** 2 + (c[1] - ty) ** 2)
        y = near[1]
        xs = sorted(x for x, cy in roads if cy == y)
        centre_x = near[0]
    else:
        y = max(cy for _, cy in roads)
        xs = sorted(x for x, cy in roads if cy == y)
        centre_x = grid.width / 2
    runs = []
    for x in xs:
        if runs and runs[-1][1] == x - 1:
            runs[-1][1] = x
        else:
            runs.append([x, x])
    x0, x1 = min(runs, key=lambda r: abs((r[0] + r[1]) / 2 - centre_x))
    # pillars flank the whole run; the arch is at most 7 wide, centred on the target
    w = min(x1 - x0 + 3, 7)
    ax = max(x0 - 1, min(int(centre_x) - w // 2, x1 + 2 - w))

    def put_if_inside(key, x, py, **kw):
        """Place a gate prop when it fits on the map and does not stand on the road."""
        kw_w, kw_h = (kw["w"], kw["h"]) if "w" in kw else SPRITE_SIZES[key]
        if not (0 <= x and x + kw_w <= grid.width and 0 <= py and py + kw_h <= grid.height):
            return
        if key not in TOP and any(grid.get(x + dx, py + kw_h - 1) not in ("grass", "sidewalk") for dx in range(kw_w)):
            return
        lay.put(key, x, py, **kw)

    put_if_inside("gate-pillar", x0 - 1, y - 2)
    put_if_inside("gate-pillar", x1 + 1, y - 2)
    inside = 2 if gate else 0  # the boundary wall runs beside the real gate; these stand behind it
    put_if_inside("flag", x0 - 2, y - 2 - inside)
    put_if_inside("sign-welcome", x0 - 6, y - 2 - inside)
    if not gate:
        put_if_inside("notice-board", x1 + 3, y - 2)
    put_if_inside("gate-arch", ax, y - 4, w=w, h=2, image_url="/campus/gate-arch.png")
    if "gate-arch" in lay.elements:
        lay.signs["gate-arch"] = "GEC BILASPUR"
        # vehicles parked earlier make way for its pillars
        foot = y - 3
        lay.placements = [p for p in lay.placements if not (
            (p.key.startswith("car-") or p.key == "bike") and p.area == "main"
            and abs(p.y + lay.elements[p.key].height - 1 - foot) <= 1
            and p.x <= ax + w and p.x + lay.elements[p.key].width >= ax)]
    if gate:
        # its open leaves stand along the road behind the pillars
        for x in (x0 - 1, x1 + 1):
            if grid.inside(x, y - 3) and not {(x, y - 2), (x, y - 3)} & _standing(lay, ("gate-",)):
                lay.put("block-1x2", x, y - 3, w=1, h=2, image_url="/campus/block.png")
        lay.gate = {"x0": x0 - 0.5, "x1": x1 + 1.5, "z": y - 0.5, "left": _gate_wall(lay, grid, x0 - 2, y - 1, -1),
                    "right": _gate_wall(lay, grid, x1 + 2, y - 1, 1)}
        if front:
            tx, ty = front[0] - 3, front[1] + 5
        elif main:
            tx, ty = main[0] + 1, main[1] + 6
        blocked = _standing(lay)
        lay.spawn = min((c for c in roads if c not in blocked), key=lambda c: (c[0] - tx) ** 2 + (c[1] - ty) ** 2)
        _notice_board(lay, grid)
    else:
        lay.spawn = ((x0 + x1) // 2, y - 1)


def _standing(lay, but=()):
    """Tiles anything but the ground covers (and but what starts with a name in `but`)."""
    return {(p.x + dx, p.y + dy) for p in lay.placements if p.area == "main" and lay.elements[p.key].layer != "floor" and not p.key.startswith(tuple(but))
            for dx in range(lay.elements[p.key].width) for dy in range(lay.elements[p.key].height)}


def _gate_wall(lay, grid, x, y, step):
    """Boundary wall from the pillar outwards while there is free ground for it; how many tiles."""
    taken, n, ground = _standing(lay) | approach_cells(lay), 0, ("grass", "sidewalk")
    while n < GATE_WALL_LEN and grid.get(x, y) in ground and (x, y) not in taken:
        if grid.get(x, y) == "grass":
            ground = ("grass",)  # past this road's own pavement: it stops short of another's
        lay.put(GATE_WALL, x, y)
        x, n = x + step, n + 1
    return n


def _notice_board(lay, grid):
    """The notice board, on the free ground nearest to where people arrive."""
    taken = _standing(lay) | approach_cells(lay)
    w, h = SPRITE_SIZES["notice-board"]
    sx, sy = lay.spawn
    spots = [(x, y) for y in range(max(0, sy - 8), min(grid.height - h, sy + 6) + 1)
             for x in range(max(0, sx - 9), min(grid.width - w, sx + 9) + 1)
             if all((x + dx, y + dy) not in taken and grid.get(x + dx, y + dy) in ("grass", "sidewalk")
                    for dx in range(w) for dy in range(h))]
    if spots:
        lay.put("notice-board", *min(spots, key=lambda c: ((c[0] - sx) ** 2 + (c[1] - sy) ** 2, c)))


def spawn_fallback(lay, grid):
    roads = grid.find("road")
    if roads:
        return roads[len(roads) // 2]
    return (grid.width // 2, grid.height // 2)


# ----------------------------------------------------------------------------- entry point

def fill_houses(grid, rng, margin=2, first_id=9_000_000, reserved=()):
    """City blocks: pack small houses (3-4 wide, 3 tall, one-tile lanes) into the open grass
    that is at least `margin` tiles from anything else. Returns their building features."""
    from .geo import Feature
    busy = {(x, y) for y in range(grid.height) for x in range(grid.width) if grid.cells[y][x] != "grass"} | set(reserved)
    near = set(busy)
    for _ in range(margin):
        near |= {(x + dx, y + dy) for (x, y) in near for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))}
    feats = []
    y = 1
    while y + 3 < grid.height - 1:
        x = 1 + rng.randint(0, 2)
        while x + 3 < grid.width - 1:
            w = rng.choice((3, 3, 4, 5))
            cells = [(x + dx, y + dy) for dx in range(w) for dy in range(3)]
            if all(c not in near and grid.inside(*c) for c in cells) and rng.random() < 0.85:
                fid = first_id + len(feats)
                for c in cells:
                    grid.set(*c, f"building:{fid}")
                feats.append(Feature(kind="building", name=None, points=[], osm_id=fid,
                                     style=rng.choice("abcd")))
                x += w + 1
            else:
                x += 1
        y += 4
    return feats


def place_plan_props(lay, grid, plan, occupied):
    for key, x, y in plan.props:
        w, h = SPRITE_SIZES[key]
        for dx in range(w):
            for dy in range(h):
                occupied.add((x + dx, y + dy))
        lay.put(key, x, y)
    if plan.gate:
        key, x, y, w, text = plan.gate
        lay.put(key, x, y, w=w, h=2, image_url=f"/campus/{key}.png")
        lay.signs[key] = text
    for key, text, x, y, w in plan.signs:
        lay.put(key, x, y, w=w, h=1, image_url=f"/campus/{key.replace(':', '-')}.png")
        lay.signs[key] = text


def build(features, width, height, rng, plan=None, gate=None, doors=None, fronts=None, hedged=None, inside=None):
    """The layout of a map. gate, doors, fronts and hedged are corrections.GATE, DOORS, FRONTS and HEDGED
    in tiles; inside is corrections.INSIDE."""
    lay = Layout(width, height)
    grid = paint(features, width, height)
    buildings = [f for f in features if f.kind == "building"]
    if plan and plan.filler == "houses":
        reserved = set()
        for key, x, y in plan.props + [(s[0], s[2], s[3]) for s in plan.signs]:
            w, h = SPRITE_SIZES.get(key, (4, 1))
            reserved |= {(x + dx, y + dy) for dx in range(-1, w + 1) for dy in range(-1, h + 1)}
        reserved |= {(plan.spawn[0] + dx, plan.spawn[1] + dy) for dx in range(-2, 3) for dy in range(-2, 3)}
        buildings += fill_houses(grid, rng, reserved=reserved)
    lay.grid = grid
    lay.features = [f for f in features if f.kind != "building"] + buildings
    open_set = open_cells(grid) if grid.find("road") else None
    lay.inside = entered_inside(grid, buildings, fronts or {}, inside or {})
    placed = set()  # outlines sharing an id were painted as one building: place it once
    for i, f in enumerate(sorted(buildings, key=lambda f: f.osm_id)):
        if f.osm_id in placed:
            continue
        placed.add(f.osm_id)
        place_building(lay, grid, f, f.style or STYLES[i % len(STYLES)], rng, open_set,
                       (doors or {}).get(f.name), (fronts or {}).get(f.name))
        if f.name and (f.template or f.storeys):
            lay.building_meta[f.name] = (f.template, f.storeys or 1)
    place_ground(lay, grid, rng)
    occupied = set()
    hedge_gardens(lay, grid, features, occupied, hedged or {})
    if plan:
        place_plan_props(lay, grid, plan, occupied)
    place_props(lay, grid, features, rng, occupied, forest=not plan or plan.filler == "forest")
    if plan:
        lay.spawn = plan.spawn
    elif grid.find("road"):
        main_gate(lay, grid, gate)
        open_pockets(lay)
    else:
        lay.spawn = spawn_fallback(lay, grid)
    return lay
