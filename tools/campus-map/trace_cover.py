"""Reads how green the campus ground is off Esri World Imagery and writes osm/ground-cover.png
(campusmap/cover.py), which generate.py packs into the 3D scene. Only that coarse grid is kept:
none of the imagery itself goes into the repo or the app.

  python tools/campus-map/trace_cover.py [zoom]      (then run generate.py)
"""
import io
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from campusmap import cover, geo  # noqa: E402

TILES = "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"


def fetch(bbox, zoom):
    """A north-up picture of the bbox and the (W, S, E, N) it really covers (whole tiles)."""
    west, south, east, north = bbox
    n = 2 ** zoom
    x0, x1 = int((west + 180) / 360 * n), int((east + 180) / 360 * n)
    y0, y1 = int(cover.mercator(north) * n), int(cover.mercator(south) * n)

    def get(t):
        req = urllib.request.Request(TILES.format(z=zoom, x=t[0], y=t[1]), headers={"User-Agent": "campus-map-tool"})
        return t, Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read())).convert("RGB")

    img = Image.new("RGB", ((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256))
    with ThreadPoolExecutor(6) as pool:
        for (x, y), tile in pool.map(get, [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]):
            img.paste(tile, ((x - x0) * 256, (y - y0) * 256))
    covered = (x0 / n * 360 - 180, cover.unmercator((y1 + 1) / n), (x1 + 1) / n * 360 - 180, cover.unmercator(y0 / n))
    return img, covered


def main():
    zoom = int(sys.argv[1]) if len(sys.argv) > 1 else 17
    img, covered = fetch(geo.BBOX, zoom)
    grid = cover.soften(cover.from_image(img, covered, geo.Projector()))
    grid.save(cover.TRACED, optimize=True)
    print(f"{cover.TRACED}: {grid.width}x{grid.height} cells from a {img.width}x{img.height} px picture at zoom {zoom}")
    return img


if __name__ == "__main__":
    main()
