"""Building interiors as extra *areas* of the campus map.

The room art and layouts live in tools/campus-map/interiors.py (hand-tuned classroom,
lab, hostel, canteen … templates). This module adapts them to the OSM layout: every
named building gets a room sized from its template, the two paver tiles in front of
its door become "door-in" mats leading to the room's spawn, and the room's exit mats
lead back to the tile below the mats. Buildings entered from another's corridor (layout's
`inside`) have their mats there instead.
"""
import importlib

from PIL import Image

from .corrections import FLOORS as STOREYS, INSIDE
from .layout import ElementDef, Placement, SIGN_H, SIGN_W, SPRITE_SIZES, slug

T = 32
MAIN = "main"
OFFICE = "Student Section"  # the first room off the Main Building's corridor (its board: G-09)

# template, room size and floor/wall per kind of building (same tables as the previous generator)
# room sizes in tiles; big enough to fill a laptop screen at 1:1 so rooms feel like real halls
SIZES = {"admin": (30, 17), "library": (30, 17), "auditorium": (32, 20), "dept": (32, 17), "lab": (28, 16),
         "workshop": (28, 16), "canteen": (26, 15), "dispensary": (22, 14), "hostel": (28, 16), "classroom": (32, 17),
         "cinema": (36, 24), "mall": (34, 18), "station": (32, 17), "temple": (24, 16)}
FLOORS = {"admin": "floor-carpet", "library": "floor-wood", "auditorium": "floor-carpet", "dept": "floor-tile",
          "lab": "floor-tile-blue", "workshop": "floor-concrete", "canteen": "floor-tile",
          "dispensary": "floor-tile-blue", "hostel": "floor-tile", "cinema": "floor-cinema", "mall": "floor-tile",
          "station": "floor-tile", "temple": "floor-tile"}
# what the first floor of each kind of building holds
UPSTAIRS = {"dept": "classroom", "admin": "library", "auditorium": "classroom", "lab": "lab", "hostel": "hostel",
            "library": "classroom", "workshop": "lab", "canteen": "canteen", "dispensary": "dispensary",
            "cinema": "cinema", "mall": "cinema", "station": "station", "temple": "temple"}
STAIR_W = 3  # extra columns on the right of a multi-storey building's rooms: the stairwell
UP_ROWS, DOWN_ROWS = (6, 7), (2, 3)
DOWN_ARRIVE = lambda w: (w, 4)  # noqa: E731  arriving upstairs: just below the stairs down
UP_ARRIVE = lambda w: (w, 5)    # noqa: E731  arriving downstairs: just above the stairs up
WALLS = {"library": "in-wall-back-blue", "dispensary": "in-wall-back-blue", "workshop": "in-wall-back-grey",
         "lab": "in-wall-back-blue", "cinema": "in-wall-back-grey", "temple": "in-wall-back-pink"}


def template_for(name):
    n = name.lower()
    if "hostel" in n:
        return "hostel"
    if "canteen" in n:
        return "canteen"
    if "workshop" in n:
        return "workshop"
    if "annexe" in n:
        return "lab"
    if "hall" in n:
        return "auditorium"
    if "main building" in n:
        return "admin"
    if "library" in n:
        return "library"
    return "dept"


def slug_of(name):
    import re
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


class RoomBuilder:
    """Adapts interiors.Room's callbacks (element / put / tiled) to a Layout."""

    def __init__(self, lay):
        self.lay = lay
        self.images = {}   # key -> PIL image of interior sprites, written by generate.py
        self.areas = []    # area defs, in the order rooms were built
        self.interiors = importlib.import_module("interiors")
        self.interiors.catalogue(self.element)

    def element(self, key, img, layer, static, image_url=None):
        w, h = img.width // T, img.height // T
        self.lay.elements[key] = ElementDef(key, image_url or f"/campus/{key}.png", w, h, static, layer)
        self.images[key] = img
        return key

    def tiled(self, key, w, h):
        """An element made by repeating `key`'s sprite w x h times (same layer and blocking)."""
        base = self.lay.elements[key]
        if (w, h) == (base.width, base.height):
            return key
        name = f"{key}-{w}x{h}"
        if name not in self.lay.elements:
            im = Image.new("RGBA", (w * T, h * T))
            for y in range(0, h, base.height):
                for x in range(0, w, base.width):
                    im.alpha_composite(self.images[key], (x * T, y * T))
            self.element(name, im, base.layer, base.static)
        return name

    def put(self, key, x, y, area, to=None):
        if key not in self.lay.elements:
            if key not in SPRITE_SIZES:
                raise KeyError(f"room template uses unknown element {key!r}")
            self.lay.element(key)
        self.lay.placements.append(Placement(key, x, y, area, to))

    def build(self):
        """One room per floor of every named building; door mats in front of the door both ways,
        and a stairwell on the right of each floor joining it to the next."""
        lay, at = self.lay, {name: (dx, dy) for name, dx, dy in self.lay.doors}
        corridor = {}  # host -> [(its door's x, building, area id, spawn)]
        for host in dict.fromkeys(lay.inside.values()):
            for i, name in enumerate(self._doors_of(host)):
                corridor.setdefault(host, []).append([self.interiors.corridor_door(i), name])
        for name in lay.named:
            meta_template, meta_storeys = lay.building_meta.get(name, (None, 0))
            template, _, upstairs = (meta_template or template_for(name)).partition(">")
            area_id = f"in-{slug_of(name)}"
            w, h = SIZES[template]
            storeys = meta_storeys or STOREYS.get(name, 1)
            stairs = STAIR_W if storeys > 1 else 0
            wall = WALLS.get(template, "in-wall-back")
            if name in corridor:
                office = self._room(f"{area_id}-office", OFFICE, w, w, h, FLOORS[template], wall, template, exit=True)
                office.exits(area_id, corridor[name][0][0], 3)
                self.areas.append(office.area_def())
                corridor[name][0] += [office.id, office.spawn]
                ground = self._corridor(area_id, name, len(corridor[name]))
            else:
                ground = self._room(area_id, name, w + stairs, w, h, FLOORS[template], wall, template, exit=True)
            if name in at:
                # the two paver tiles just below the 2x2 door lead inside; the exit leads to the tile below them
                dx, dy = at[name]
                for x in (dx, dx + 1):
                    self.put("door-in", x, dy + 2, MAIN, (area_id, *ground.spawn))
            front = lay.fronts.get(name)
            if name in lay.inside:
                host = lay.inside[name]
                door = next(d for d in corridor[host] if d[1] == name)
                door += [area_id, ground.spawn]
                ground.exits(f"in-{slug_of(host)}", door[0], 3)
            elif front:  # the real way in, through the west wall: people come out by it too
                # (the lower of its two tiles: that half of the front is the open doorway)
                self.put("door-in", front[0], front[1] + 1, MAIN, (area_id, *ground.spawn))
                ground.exits(MAIN, front[0] - 1, front[1] + 1)
            else:
                ground.exits(MAIN, dx, dy + 3)
            self.areas.append(ground.area_def())
            below, below_w = ground, ground.stair_x
            for level in range(1, storeys):
                upper_id = f"{area_id}-{level}f"
                label = {1: "First floor", 2: "Second floor", 3: "Third floor"}.get(level, f"Floor {level}")
                up_template = upstairs or UPSTAIRS[template]
                uw, uh = SIZES.get(up_template, (w, h)) if upstairs else (w, h)
                upper = self._room(upper_id, f"{name} · {label}", uw + STAIR_W, uw, uh,
                                   FLOORS.get(up_template, FLOORS[template]), WALLS.get(up_template, wall), up_template, exit=False)
                upper.spawn = DOWN_ARRIVE(uw)
                # stairwell on the right of every floor (by the entrance of a hall): the way up at rows 6-7, the way down at rows 2-3
                for k in (0, 1):
                    for y in UP_ROWS:
                        below.put("stairs-up", below_w + k, y, (upper_id, *DOWN_ARRIVE(uw)))
                    for y in DOWN_ROWS:
                        upper.put("stairs-down", uw + k, y, (below.id, *UP_ARRIVE(below_w)))
                self.areas.append(upper.area_def())
                below, below_w = upper, uw
        for host, doors in corridor.items():
            for x, name, area_id, spawn in doors:
                self._corridor_door(f"in-{slug_of(host)}", x, name, (area_id, *spawn))
        return self.areas

    def _doors_of(self, host):
        """What the doors of a host's corridor lead to: its own office first, then the others in their order."""
        order = INSIDE.get(host, [])
        inside = [n for n, h in self.lay.inside.items() if h == host]
        return [OFFICE] + sorted(inside, key=lambda n: order.index(n) if n in order else len(order))

    def _corridor(self, area_id, name, doors):
        """The entrance hall and the corridor with a door for everything entered from it."""
        w, h = self.interiors.corridor_size(doors)
        room = self.interiors.Room(area_id, name, w, h, "floor-stone", "in-wall-back-white", self.put, self.tiled,
                                   exit_x=self.interiors.HALL // 2 - 1, windows=False)
        room.stair_x = 1  # by the entrance
        self.interiors.corridor(room, doors, self.tiled)
        return room

    def _corridor_door(self, area_id, x, name, to):
        self.put("room-door", x, 0, area_id)
        key = f"sign:{slug(name)}"
        if key not in self.lay.elements:
            self.lay.element(key, SIGN_W, SIGN_H, f"/campus/sign-{slug(name)}.png")
            self.lay.signs[key] = name
        self.put(key, x - (SIGN_W - 2) // 2, 0, area_id)
        for k in (0, 1):
            self.put("door-in", x + k, 2, area_id, to)

    def _room(self, area_id, name, full_w, w, h, floor, wall, template, exit):
        """A room full_w wide whose template only furnishes the left w columns (the rest is stairwell)."""
        room = self.interiors.Room(area_id, name, full_w, h, floor, wall, self.put, self.tiled, exit=exit)
        room.w = w
        self.interiors.TEMPLATES[template](room)
        room.w, room.stair_x = full_w, w
        return room
