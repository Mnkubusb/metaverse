# 3D view assets

All CC0 1.0 (public domain); no attribution required, listed for provenance.

- `tex/*.jpg`: PBR texture sets from [ambientCG](https://ambientcg.com) (Grass004, Grass001, Asphalt012,
  PavingStones092, Concrete034, PaintedPlaster017, Plaster003, Bricks059, RoofingTiles013A, Ground037,
  Gravel022, Bark012, Wood051), resized to 1024 px colour / 512 px normal maps. `*-orm.jpg` packs each set's crack shading (red), roughness
  (green) and height (blue), made by `tools/world3d/bake-textures.mjs`. `asphalt.jpg` is
  Asphalt012 desaturated and flattened.
- `chars/*.glb`: rigged, animated characters by [Quaternius](https://quaternius.com), downloaded from
  poly.pizza (Casual Character, Hoodie Character, Animated Woman).
- `models/*.glb`: props from poly.pizza: cow, deer, boat, locomotive and carriage, market stands, rock, cars and
  SUV by [Quaternius](https://quaternius.com); fountain by Isa Lousberg.
- `avatars/*.png`: portraits of those characters in each avatar's colours, rendered with
  `lib/world3d/characters.ts` (five walking frames on the first row, standing on the second).

Building outlines, roads and props come from OpenStreetMap via `tools/campus-map` (see `public/campus/CREDITS.md`).
