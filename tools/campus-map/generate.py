#!/usr/bin/env python3
"""
Generates the GEC Bilaspur campus map from real OpenStreetMap geometry, with a
walk-in interior for every named building.

Inputs
  tools/campus-map/osm/gec-bilaspur.osm.json   fetched by fetch_osm.py (ODbL)
  tools/campus-map/osm/extra-buildings.json    satellite-traced outlines OSM lacks, fetch_buildings.py
  apps/web/public/campus/*.png                  sliced by fetch_sprites.py from tiles.toml
  tools/campus-map/interiors.py                 room art + templates (classroom, lab, hostel ...)

Outputs
  packages/db/prisma/maps/gec-bilaspur.json     map (+ areas) / elements / placements for the seed
  apps/web/public/campus/road-*.png             rendered road tiles, forest-*.png canopy blocks,
                                                sign-*.png name boards, interior sprites
  apps/web/public/campus/overview.png           the academic core of the outdoor render, for the landing page
  apps/web/public/campus/gec-bilaspur-thumb.png thumbnail shown in the space creator
  tools/campus-map/preview.jpg                  the whole outdoor render (at most 4096 px), for eyeballing
  tools/campus-map/preview-interiors.png        every room on one sheet
  apps/web/public/campus/scenes/<map id>.json   outlines + props for the 3D view (campusmap/scene.py)

Areas: the outdoors is area "main"; each building interior is its own area with its
own walkable grid. Doors are placements with a target (toArea/toX/toY): the two mats
in front of a building lead to its room, the room's exit mats lead back out.

Layer rules (mirrored by the web renderer and the ws server):
  floor       drawn first, never blocks movement
  wall        drawn after floor, blocks its whole footprint when static
  objects     y-sorted with players, blocks only its bottom row when static
  topObjects  drawn above players, never blocks

Run: uv run --with pillow python tools/campus-map/generate.py
Then: pnpm db:seed
"""
import json
import random
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from campusmap import areas, corrections, cover, emit, geo, layout, places, props, reach, scene, textures  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "apps/web/public/campus"
OSM = Path(__file__).resolve().parent / "osm/gec-bilaspur.osm.json"
EXTRA = Path(__file__).resolve().parent / "osm/extra-buildings.json"  # fetch_buildings.py
MAP_JSON = ROOT / "packages/db/prisma/maps/gec-bilaspur.json"
PREVIEW = Path(__file__).resolve().parent / "preview.jpg"
PLACES_PREVIEW = Path(__file__).resolve().parent / "places-preview"
SCENES = PUBLIC / "scenes"   # vector scenes for the 3D view

# The landing page shows the academic core, the area the first campus map covered: its walkers'
# routes and the 3D tour (components/campus) use tile coordinates of that old map, so the
# overview is cut from the full map at the old map's origin. Keep CORE_OFFSET in
# apps/web/components/campus/Campus3D.tsx equal to core_offset().
CORE_BBOX = (82.1280, 22.1340, 82.1330, 22.1385)


def core_offset():
    """Full-map tile coordinates of the core map's tile (0, 0), and the core map's size."""
    x, y = geo.Projector().to_tile(CORE_BBOX[3], CORE_BBOX[0])
    core = geo.Projector(CORE_BBOX)
    return round(x) - geo.MARGIN, round(y) - geo.MARGIN, core.width, core.height


MAP_ID = "gec-bilaspur-campus"
MAP_NAME = "GEC Bilaspur Campus"
THUMB = "/campus/gec-bilaspur-thumb.png"


def build_campus():
    proj = geo.Projector()
    osm = json.loads(OSM.read_text())
    if not any(e["type"] == "way" and e["id"] == geo.CAMPUS_WAY for e in osm["elements"]):
        # without the outline nothing is clipped: neighbouring institutions and housing come back
        sys.exit(f"{OSM}: campus outline (way {geo.CAMPUS_WAY}) missing; it may have been remapped on OSM")
    features = geo.load_features(osm, proj, json.loads(EXTRA.read_text()), geo.TRACED)
    tiles = lambda places: {name: proj.to_tile(*at) for name, at in places.items()}  # noqa: E731
    lay = layout.build(features, proj.width, proj.height, random.Random(42), gate=proj.to_tile(*corrections.GATE),
                       doors=tiles(corrections.DOORS), fronts=tiles(corrections.FRONTS), hedged=tiles(corrections.HEDGED),
                       inside=corrections.INSIDE)
    rooms = areas.RoomBuilder(lay)
    return MAP_ID, MAP_NAME, THUMB, lay, rooms, rooms.build()


def build_place(plan):
    lay = layout.build(plan.features, plan.width, plan.height, random.Random(plan.seed), plan=plan)
    rooms = areas.RoomBuilder(lay)
    return plan.id, plan.name, f"/campus/{plan.id}-thumb.png", lay, rooms, rooms.build()


def write_sprites(lay, rooms):
    for key, img in rooms.images.items():
        img.save(PUBLIC / emit.sprite_file(lay.elements[key]), optimize=True)
    for key, text in lay.signs.items():
        e = lay.elements[key]
        emit.render_label(key, text, e.width, e.height).save(PUBLIC / emit.sprite_file(e), optimize=True)


def scene_covers(maps):
    """The ground cover each 3D scene carries (only the campus has one traced). Raises if the traced
    grid is missing or was made for a map of another size."""
    return {map_id: cover.embed(cover.TRACED, lay.width, lay.height) for map_id, _, _, lay, _, _ in maps if map_id == MAP_ID}


def write_scene(lay, map_id, covers):
    """The 3D view's scene file for a map, with its ground cover if it has one."""
    (SCENES / f"{map_id}.json").write_text(json.dumps(scene.build(lay, map_id, covers.get(map_id)), separators=(",", ":")) + "\n")


def main():
    maps = [build_campus()] + [build_place(p) for p in places.all_plans()]
    covers = scene_covers(maps)  # (before anything is written: a stale grid must not leave a new map beside an old scene)
    textures.paint_ground(PUBLIC)
    props.render_all(PUBLIC)
    emit.render_forest_blocks(PUBLIC, random.Random(3))

    for old in PUBLIC.glob("road-*.png"):
        old.unlink()
    for _, _, _, lay, rooms, _ in maps:
        for key, png in lay.road_tiles.items():
            (PUBLIC / f"road-{key}.png").write_bytes(png)
        write_sprites(lay, rooms)

    failed = False
    for map_id, name, thumb, lay, rooms, area_defs in maps:
        errors = emit.validate(lay, PUBLIC, area_defs)
        if errors:
            print(f"{map_id}:", "\n".join(errors), file=sys.stderr)
            failed = True
            continue
        preview = emit.render_preview(lay, PUBLIC)
        if map_id == MAP_ID:
            k = min(1, 4096 / max(preview.size))  # the whole campus at full size is ~140 megapixels
            small = preview.convert("RGB").resize((round(preview.width * k), round(preview.height * k)), Image.LANCZOS)
            small.save(PREVIEW, quality=85, optimize=True)
            ox, oy, cw, ch = core_offset()
            T = emit.T
            preview.crop((ox * T, oy * T, (ox + cw) * T, (oy + ch) * T)).convert("RGB").save(PUBLIC / "overview.png", optimize=True)
            emit.render_interiors_sheet(lay, PUBLIC, area_defs).save(PREVIEW.with_name("preview-interiors.png"), optimize=True)
            out = MAP_JSON
        else:
            preview.convert("RGB").save(PLACES_PREVIEW / f"{map_id}.png", optimize=True)
            if area_defs:
                emit.render_interiors_sheet(lay, PUBLIC, area_defs).save(PLACES_PREVIEW / f"{map_id}-interiors.png", optimize=True)
            out = MAP_JSON.parent / f"{map_id}.json"
        k = min(4, 720 / max(lay.width, lay.height))  # 4 px a tile, at most 720 px across
        preview.resize((round(lay.width * k), round(lay.height * k)), Image.LANCZOS).convert("RGB").save(PUBLIC / thumb.rsplit("/", 1)[-1], optimize=True)
        out.write_text(json.dumps(emit.to_json(lay, map_id, name, thumb, area_defs), indent=1) + "\n")
        SCENES.mkdir(exist_ok=True)
        write_scene(lay, map_id, covers)
        outdoors = sum(1 for p in lay.placements if p.area == "main")
        print(f"{map_id}: {lay.width}x{lay.height} tiles, {len(lay.elements)} elements, {len(lay.placements)} placements "
              f"({outdoors} outdoors), {reach.reachable_count(lay)} reachable tiles, spawn {lay.spawn}, "
              f"{len(area_defs)} interiors")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
