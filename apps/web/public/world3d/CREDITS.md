# 3D view assets

Every file in this folder is CC0 1.0 (public domain); no attribution required, listed for provenance.

- `tex/*.jpg`: PBR texture sets, resized to 1024 px colour / 512 px normal maps. `*-orm.jpg` packs each set's
  crack shading (red), roughness (green) and height (blue), made by `tools/world3d/bake-textures.mjs`.
  - from [ambientCG](https://ambientcg.com): Grass001 (`lawn`), PavingStones092, Concrete034, PaintedPlaster017
    (`plaster`), Plaster003 (`plaster2`), RoofingTiles013A, Ground037 (`dirt`), Gravel022, Bark012, Wood051.
  - from [Poly Haven](https://polyhaven.com): dirt_aerial_03 (`earth`), withered_grass (`drygrass`), leafy_grass
    (`meadow`), painted_plaster_wall (`paint`), dirty_concrete (`roofslab`), asphalt_04 (`tarmac`).
- `tex/leaf.png`: fronds from Poly Haven's jacaranda_tree leaf scans, arranged into a spray by the same script.
- `chars/*.glb`: rigged, animated characters by [Quaternius](https://quaternius.com), downloaded from
  poly.pizza (Casual Character, Hoodie Character, Animated Woman).
- `models/*.glb`: props from poly.pizza: cow, deer, boat, locomotive and carriage, market stands, rock, cars and
  SUV by [Quaternius](https://quaternius.com); fountain by Isa Lousberg.
- `avatars/*.png`: portraits of those characters in each avatar's colours, rendered with
  `lib/world3d/characters.ts` (five walking frames on the first row, standing on the second).

Not in this folder, and not CC0: building outlines, roads and props come from OpenStreetMap via `tools/campus-map`
(see `public/campus/CREDITS.md`). The campus's ground cover (where it is bare, dry or green) is a coarse
grid read off Esri World Imagery by `tools/campus-map/trace_cover.py`; none of the imagery itself is in the app.
