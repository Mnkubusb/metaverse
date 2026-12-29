"""What grows on the ground, read off a satellite picture: a coarse grid of how green each patch of
the map is, for the 3D view's ground (bare earth, dry grass or green). trace_cover.py makes
osm/ground-cover.png from Esri World Imagery; the generator packs that file into the scene."""
import base64
import math
from pathlib import Path

from PIL import Image, ImageFilter

from .geo import M_PER_DEG, MARGIN, METERS_PER_TILE

STEP = 2        # tiles to a cell
UNKNOWN = 105   # ground the picture doesn't show: dry, like most of the campus
TRACED = Path(__file__).resolve().parents[1] / "osm" / "ground-cover.png"


def mercator(lat):
    """Web Mercator's y for a latitude, 0 at the north edge of the world and 1 at the south."""
    s = math.sin(math.radians(lat))
    return 0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)


def unmercator(y):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y))))


def _step(lo, hi, v):
    t = min(1.0, max(0.0, (v - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def greenness(r, g, b):
    """0 = bare pale ground, about 105 = brown earth and dry grass, 255 = green leaves."""
    total = r + g + b
    if not total:
        return UNKNOWN
    # (thresholds set on the campus's own picture: woodland in leaf reads 0.09 and up, leafless
    # scrub under 0.03; trodden tracks and playing fields are a third as bright as white, or more)
    leaf = _step(0.015, 0.11, (2 * g - r - b) / total)  # how far green stands out
    bare = _step(0.30, 0.42, total / 765) * (1 - leaf)  # bright and not green: trodden or washed out
    return round(255 * leaf + (1 - leaf) * UNKNOWN * (1 - bare))


def from_image(img, bbox, proj, step=STEP):
    """The grid for a map, from a north-up Web Mercator picture covering `bbox` (W, S, E, N)."""
    if proj.angle:
        raise ValueError("the ground cover is traced for a map with north at the top")
    west, south, east, north = bbox
    top, bottom = mercator(north), mercator(south)
    rgb = img.convert("RGB")
    px = rgb.load()
    w, h = math.ceil(proj.width / step), math.ceil(proj.height / step)
    out = Image.new("L", (w, h))
    cells = out.load()
    K = 4  # samples a side in each cell
    for cy in range(h):
        for cx in range(w):
            total = n = 0
            for j in range(K):
                lat = proj.n - ((cy + (j + 0.5) / K) * step - MARGIN + proj.y0) * METERS_PER_TILE / M_PER_DEG
                v = (mercator(lat) - top) / (bottom - top) * rgb.height
                if not 0 <= v < rgb.height:
                    continue
                for i in range(K):
                    lon = proj.w + ((cx + (i + 0.5) / K) * step - MARGIN + proj.x0) * METERS_PER_TILE / (M_PER_DEG * proj.cos)
                    u = (lon - west) / (east - west) * rgb.width
                    if 0 <= u < rgb.width:
                        total += greenness(*px[int(u), int(v)])
                        n += 1
            cells[cx, cy] = round(total / n) if n else UNKNOWN
    return out


def soften(grid, radius=0.7):
    """Takes the single-cell speckle out (a lone tree in a field, a lone bright roof)."""
    return grid.filter(ImageFilter.GaussianBlur(radius))


def embed(path, width, height, step=STEP):
    """The traced grid as the scene carries it: its size and its cells, row by row, in base64."""
    with Image.open(path) as img:
        grid = img.convert("L")
    want = (math.ceil(width / step), math.ceil(height / step))
    if grid.size != want:
        raise ValueError(f"{path}: {grid.size[0]}x{grid.size[1]} cells, but this map needs {want[0]}x{want[1]}: run trace_cover.py again")
    return {"w": grid.width, "h": grid.height, "d": base64.b64encode(grid.tobytes()).decode()}
