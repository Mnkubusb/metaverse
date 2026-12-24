// Packs the ambientCG (CC0) sets behind apps/web/public/world3d/tex into one extra picture each,
// <name>-orm.jpg: red = shading in the cracks (ambient occlusion), green = roughness, blue = height.
//
//   node tools/world3d/bake-textures.mjs <folder with the unzipped 1K-JPG sets>
//
// Roughness is re-centred on 0.7 (ORM_MEAN in materials.ts) with an even spread, so that each
// material's own roughness number stays its average. Sets without an occlusion map get one worked
// out from their height: a point lower than its surroundings is in shade.
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const store = path.join(root, "node_modules/.pnpm"), at = readdirSync(store).find((d) => d.startsWith("sharp@"));
const sharp = createRequire(path.join(store, at, "node_modules/sharp/package.json"))("sharp");
const src = process.argv[2], out = path.join(root, "apps/web/public/world3d/tex"), N = 512, MEAN = 0.7, SPREAD = 0.09;
const SETS = {
  grass: "Grass004", lawn: "Grass001", asphalt: "Asphalt012", paving: "PavingStones092", concrete: "Concrete034", plaster: "PaintedPlaster017", plaster2: "Plaster003",
  brick: "Bricks059", rooftiles: "RoofingTiles013A", dirt: "Ground037", gravel: "Gravel022", bark: "Bark012", wood: "Wood051",
};

const grey = async (file) => { // one channel, 0..1
  const { data, info } = await sharp(file).removeAlpha().toColourspace("srgb").resize(N, N, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  return Float32Array.from({ length: N * N }, (_, i) => data[i * info.channels] / 255);
};
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const spread = (a, m) => Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
/** Box blur that wraps round the edges, as the textures do. */
function blur(a, r) {
  for (const [step, line] of [[1, N], [N, 1]]) {
    const b = new Float32Array(a.length);
    for (let l = 0; l < N; l++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += a[l * line + ((k + N) % N) * step];
      for (let k = 0; k < N; k++) { b[l * line + k * step] = sum / (2 * r + 1); sum += a[l * line + ((k + r + 1) % N) * step] - a[l * line + ((k - r + N) % N) * step]; }
    }
    a = b;
  }
  return a;
}

for (const [name, id] of Object.entries(SETS)) {
  const file = (kind) => path.join(src, `${id}_1K-JPG_${kind}.jpg`), has = new Set(readdirSync(src));
  const height = await grey(file("Displacement")), rough = await grey(file("Roughness"));
  let ao;
  if (has.has(`${id}_1K-JPG_AmbientOcclusion.jpg`)) ao = await grey(file("AmbientOcclusion"));
  else {
    const near = blur(height, 4), wide = blur(height, 18), s = spread(height, mean(height)) || 1;
    ao = height.map((h, i) => Math.min(1, 1 - Math.max(0, near[i] - h) / s * 0.10 - Math.max(0, wide[i] - h) / s * 0.05));
  }
  const m = mean(rough), gain = Math.min(3, Math.max(0.8, SPREAD / (spread(rough, m) || 1)));
  const px = Buffer.alloc(N * N * 3);
  let g = rough.map((r) => Math.min(1, Math.max(0.25, MEAN + (r - m) * gain)));
  const off = MEAN - mean(g); // (what clamping moved)
  for (let i = 0; i < N * N; i++) px.set([Math.max(0.15, ao[i]) * 255, Math.min(1, g[i] + off) * 255, height[i] * 255].map(Math.round), i * 3);
  const to = path.join(out, `${name}-orm.jpg`);
  await sharp(px, { raw: { width: N, height: N, channels: 3 } }).jpeg({ quality: 82, chromaSubsampling: "4:4:4", mozjpeg: true }).toFile(to);
  const st = await sharp(to).stats();
  console.log(name.padEnd(10), "ao", (st.channels[0].mean / 255).toFixed(2), "rough", (st.channels[1].mean / 255).toFixed(3), "±", (st.channels[1].stdev / 255).toFixed(2), "gain", gain.toFixed(1));
}
