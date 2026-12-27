"""OSM JSON -> tile-space features for the GEC Bilaspur campus."""
import math
from dataclasses import dataclass

from .corrections import (COURSES, COURTYARDS, DEFAULT_ROOF, EXTRA, EXTRA_ROOF, NOT_BUILDINGS, QUADS,
                          RING_DEPTH, ROOF, TRACED)  # noqa: F401 (TRACED: for generate.py)

BBOX = (82.1246, 22.1296, 82.1350, 22.1398)  # W, S, E, N: the whole campus boundary
CAMPUS_WAY = 1467767888  # OSM outline of "Government Engineering College Koni"
EXTRA_ID = 8_000_000  # ids of buildings from extra-buildings.json start here
TRACED_ID = 8_500_000  # ids of corrections.TRACED start here
METERS_PER_TILE = 3.0
MARGIN = 2  # grass tiles around the bbox
M_PER_DEG = 111320.0

# OSM names are long; signs are short.
ALIASES = {
    "GEC Bilaspur CS/IT/ET&T Building": "CS/IT Block",
    "Government Engineering College Bilaspur": "Main Building",
    "M. Visvesvaraya Hall": "Visvesvaraya Hall",
    "Electrical Eng. Department": "Electrical Dept",
    "Civil Eng. Department": "Civil Dept",
    "Electronics Eng. Dept.": "Electronics Dept",
    "CS/IT Temporary Building": "CS/IT Annexe",
    "Mechanical Eng. Dept": "Mechanical Dept",
    "Workshop Building GEC": "Workshop",
    "Mining Eng. Dept": "Mining Dept",
    "Canteen GEC Bilaspur": "Canteen",
    "Amarkantak Boys Hostel GEC": "Amarkantak Hostel",
    "Shaheed Veer Narayan Singh Boys Hostel": "SVNS Hostel",
    "Panchsheel Boys Hostel GEC": "Panchsheel Hostel",
    "Royal Shubhash Garden": "Shubhash Garden",
    "Badminton Court GEC": "Badminton Court",
    "College Outdoor Fitness Gym": "Outdoor Gym",
    "Civil Department Ground": "Civil Ground",
    "Electrical Quadrangle": "Electrical Quad",
}


def display_name(name):
    if name is None:
        return None
    return ALIASES.get(name, name)


class Projector:
    """Equirectangular projection; origin = bbox NW corner + MARGIN tiles.
    `angle` (degrees, counter-clockwise on screen) rotates the whole map about the bbox
    centre, e.g. 45 turns a NE-SW road into a vertical one; the map grows to fit."""

    def __init__(self, bbox=BBOX, angle=0.0):
        self.w, self.s, self.e, self.n = bbox
        self.cos = math.cos(math.radians((self.s + self.n) / 2))
        inner_w = (self.e - self.w) * M_PER_DEG * self.cos / METERS_PER_TILE
        inner_h = (self.n - self.s) * M_PER_DEG / METERS_PER_TILE
        self.angle = math.radians(angle)
        self.cx, self.cy = inner_w / 2, inner_h / 2
        corners = [self._rotate(x, y) for x in (0, inner_w) for y in (0, inner_h)]
        self.x0 = min(c[0] for c in corners)
        self.y0 = min(c[1] for c in corners)
        self.width = math.ceil(max(c[0] for c in corners) - self.x0) + 2 * MARGIN
        self.height = math.ceil(max(c[1] for c in corners) - self.y0) + 2 * MARGIN

    def _rotate(self, x, y):
        if not self.angle:
            return x, y
        dx, dy = x - self.cx, y - self.cy
        c, s = math.cos(self.angle), math.sin(self.angle)
        return self.cx + dx * c + dy * s, self.cy - dx * s + dy * c

    def to_tile(self, lat, lon):
        x = (lon - self.w) * M_PER_DEG * self.cos / METERS_PER_TILE
        y = (self.n - lat) * M_PER_DEG / METERS_PER_TILE
        rx, ry = self._rotate(x, y)
        return rx - self.x0 + MARGIN, ry - self.y0 + MARGIN


@dataclass
class Feature:
    kind: str                 # building | road | lawn | court | asphalt | paver
    name: str | None
    points: list              # [(x, y), ...] tile coords; polygons repeat first point last
    osm_id: int
    width: int = 0            # roads: tiles
    sub: str | None = None    # asphalt: parking | motorcycle_parking; building: shelter (roof on posts)
    yard: int = 0             # buildings: wing depth when the building rings a courtyard
    style: str | None = None  # buildings: roof style (corrections.ROOF)
    template: str | None = None  # buildings: interior template (areas.TEMPLATES); default from the name
    storeys: int = 0          # buildings: floors with interiors (0 = corrections.FLOORS / 1)
    true: bool = False        # roads: drawn close to their real course (raster.snap45)


ROAD_WIDTH = {"service": 2, "residential": 3, "unclassified": 3, "tertiary": 3, "primary": 4}
THROUGH_ROADS = {"tertiary", "primary"}  # public roads along the campus: drawn even outside it


def classify(tags):
    """Return (kind, width, sub) or None for ways we don't draw."""
    if "building" in tags:
        return "building", 0, None
    hw = tags.get("highway")
    if hw in ROAD_WIDTH:
        return "road", ROAD_WIDTH[hw], None
    leisure = tags.get("leisure")
    if leisure == "garden":
        return "lawn", 0, None
    if leisure == "pitch":
        return "court", 0, None
    amenity = tags.get("amenity")
    if amenity in ("parking", "motorcycle_parking"):
        return "asphalt", 0, amenity
    if amenity == "college" and tags.get("name"):
        if display_name(tags["name"]) in QUADS:
            return "lawn", 0, None
        return "paver", 0, None
    return None


def inside(poly, lon, lat):
    """Ray-casting point-in-polygon test on (lon, lat) pairs."""
    hit = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > lat) != (y2 > lat) and lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit


def load_features(osm_json, proj, extra=None, traced=()):
    """Features from the OSM JSON, plus the machine-traced buildings in `extra` (the parsed
    extra-buildings.json) and the hand-traced outlines `traced` (corrections.TRACED). When the data holds the campus outline (CAMPUS_WAY), buildings and
    campus roads outside it are dropped: neighbouring institutions and housing aren't ours."""
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in osm_json["elements"] if e["type"] == "node"}
    campus = next(([(nodes[n][1], nodes[n][0]) for n in e["nodes"] if n in nodes]
                   for e in osm_json["elements"] if e["type"] == "way" and e["id"] == CAMPUS_WAY), None)

    def on_campus(lls, every=False):
        if not campus:
            return True
        test = (inside(campus, lon, lat) for lat, lon in lls)
        return all(test) if every else any(test)

    feats = []
    for e in osm_json["elements"]:
        if e["type"] != "way":
            continue
        tags = e.get("tags", {})
        c = classify(tags)
        if c is None:
            continue
        kind, width, sub = c
        lls = [nodes[n] for n in e["nodes"] if n in nodes]
        if kind == "road" and tags.get("highway") not in THROUGH_ROADS and not on_campus(lls):
            continue
        if kind != "road" and lls and not on_campus([(sum(p[0] for p in lls) / len(lls), sum(p[1] for p in lls) / len(lls))]):
            continue
        if e["id"] in COURSES:
            first, last, via = COURSES[e["id"]]
            lls = lls[:first + 1] + via + lls[last:]
        pts = [proj.to_tile(*ll) for ll in lls]
        if len(pts) < (2 if kind == "road" else 4):
            continue
        name = display_name(tags.get("name"))
        f = Feature(kind=kind, name=name, points=pts, osm_id=e["id"], width=width, sub=sub, true=kind == "road")
        if kind == "building":
            f.style = ROOF.get(name, DEFAULT_ROOF)
            f.yard = RING_DEPTH.get(name, 0)
            for k, (n, w, s_, e_) in enumerate(COURTYARDS.get(name, [])):
                ring = [proj.to_tile(lat, lon) for lat, lon in ((n, w), (n, e_), (s_, e_), (s_, w), (n, w))]
                feats.append(Feature(kind="courtyard", name=name, points=ring, osm_id=e["id"] * 10 + k))
        feats.append(f)
    feats += extra_buildings(extra, proj, on_campus)
    for i, t in enumerate(traced):
        ring = [*t["ring"], t["ring"][0]]
        if on_campus(t["ring"]):
            kind = t.get("kind", "building")
            feats.append(Feature(kind=kind, name=None, points=[proj.to_tile(*ll) for ll in ring], osm_id=TRACED_ID + i,
                                 sub=t.get("sub"), style=t.get("style"), storeys=1 if kind == "building" else 0))
    return feats


def extra_buildings(extra, proj, on_campus=lambda lls: True):
    """Buildings from extra-buildings.json. corrections.EXTRA names some of them; several
    outlines with the same name are one building (they share an id, so they fill as one)."""
    if not extra:
        return []
    feats, ids = [], {}
    for i, b in enumerate(extra["buildings"]):
        lls = [(lat, lon) for lon, lat in b["ring"]]
        if b["id"] in NOT_BUILDINGS:
            continue
        if not on_campus([(sum(p[0] for p in lls) / len(lls), sum(p[1] for p in lls) / len(lls))]):
            continue
        name = EXTRA.get(b["id"])
        fid = ids.setdefault(name, EXTRA_ID + i) if name else EXTRA_ID + i
        feats.append(Feature(kind="building", name=name, points=[proj.to_tile(*ll) for ll in lls], osm_id=fid,
                             style=ROOF.get(name, EXTRA_ROOF), storeys=0 if name else 1))
    return feats
