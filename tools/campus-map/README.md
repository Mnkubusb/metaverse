# Campus map generator

Builds the seeded "GEC Bilaspur Campus" map from OpenStreetMap geometry and
downloaded sprite packs.

## Regenerate

```bash
uv run --with pillow python tools/campus-map/fetch_sprites.py   # once; downloads packs into packs/ (gitignored)
uv run --with pillow python tools/campus-map/generate.py        # writes JSON, overview.png, thumb, signs
npx pnpm db:seed
```

## Refresh the campus data

```bash
python3 tools/campus-map/fetch_osm.py   # overwrites osm/gec-bilaspur.osm.json
```

Improve the campus on https://www.openstreetmap.org first (building outlines,
`name=` tags, `highway=service` roads) — the generator only draws what OSM has.

```bash
uv run --with pillow python tools/campus-map/trace_cover.py   # overwrites osm/ground-cover.png, then run generate.py
```

The 3D view's ground (bare earth, dry grass or green) follows `osm/ground-cover.png`, a coarse grid
read off Esri World Imagery (`campusmap/cover.py`). It only changes the 3D scene file, never the map.
Run it again if the map's bounding box changes: the generator refuses a grid of the wrong size.

## Correct it by hand

`campusmap/corrections.py`, checked against satellite imagery: `TRACED` (sheds and paving no
dataset has), `NOT_BUILDINGS` (machine-traced outlines that are really trees or bare ground),
`COURSES` (roads OSM draws too straight), roof colours, courtyards and floors.

From pictures of the college: `GATE` and `GATE_BOARD` (the college gate), `DOORS` and `FRONTS` (ways in
that aren't in the middle of the longest south wall), `HEDGED` (fenced gardens and their gate), `LOOK`
(a building's own front in 3D, drawn by `apps/web/lib/world3d/looks.ts`, `facade.ts` and `fronts.ts`)
and `SHOWS` (storeys seen from outside where only the ground floor has rooms).

`INSIDE` lists the buildings that have no door of their own outside: they are entered from the
corridor of the building they belong to (the Main Building). That building's area becomes the hall
and corridor (`campusmap/areas.py`, `corridor` in `interiors.py`), and its office a room off it. If
its own front has no working way in, every building keeps its outside door.

## Change what is drawn

- Sign text: `campusmap/geo.py` → `ALIASES` (OSM name → short label).
- Which tile a sprite uses: `tiles.toml` (sheet column/row), then re-run `fetch_sprites.py`.
- Building wall styles, prop density, door approach, gate: `campusmap/layout.py`.
- Scale (metres per tile), bbox, margin: `campusmap/geo.py`.

## Tests

```bash
uv run --with pillow --with pytest pytest tools/campus-map/tests -q
```

## Licences

Map data © OpenStreetMap contributors (ODbL). Sprites: see
`apps/web/public/campus/CREDITS.md`.

## Interiors and portals

`generate.py` also emits one generated interior map per named building
(`interiors` in the JSON, built by `campusmap/interiors.py` from the `/Office` art)
and the door portals both ways (`portals`). The seed upserts them as maps +
`MapPortal` rows; creating a space from the campus map (`@repo/db/spaces`) creates
one child space per interior and the `SpacePortal` rows. Walking onto a door tile
makes the ws server send `portal`, and the client opens the target space with
`?via=<portalId>` so it spawns at that door's exit. To hand-design an interior,
replace its entry in `interiors.py` (or edit the map in the admin editor after
seeding — portals are matched by map id, not by content).
