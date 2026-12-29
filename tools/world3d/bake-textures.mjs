// Makes the pictures behind apps/web/public/world3d/tex from downloaded CC0 texture sets.
//
//   node tools/world3d/bake-textures.mjs --ambientcg <folder with the unzipped 1K-JPG sets>
//   node tools/world3d/bake-textures.mjs --polyhaven <folder with <id>__<map>.jpg files at 1k>
//
// Every set gets <name>-orm.jpg: red = shading in the cracks (ambient occlusion), green = roughness,
// blue = height. Roughness is re-centred on 0.7 (ORM_MEAN in materials.ts) with an even spread, so
// that each material's own roughness number stays its average. Sets without an occlusion map get
// one worked out from their height: a point lower than its surroundings is in shade.
// Poly Haven sets (maps Diffuse, nor_gl, AO, Rough, Displacement) also get their colour picture
// (<name>.jpg, 1024 px) and relief (<name>-n.jpg, 512 px) from here, and the jacaranda's leaves
// (leaves_diff, leaves_alpha) become leaf.png: a spray of fronds on a clear card, for the trees.
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const store = path.join(root, "node_modules/.pnpm"), at = readdirSync(store).find((d) => d.startsWith("sharp@"));
const sharp = createRequire(path.join(store, at, "node_modules/sharp/package.json"))("sharp");
const [flag, src] = process.argv.slice(2), out = path.join(root, "apps/web/public/world3d/tex"), N = 512, MEAN = 0.7, SPREAD = 0.09;
const AMBIENTCG = {
  lawn: "Grass001", paving: "PavingStones092", concrete: "Concrete034", plaster: "PaintedPlaster017", plaster2: "Plaster003",
  rooftiles: "RoofingTiles013A", dirt: "Ground037", gravel: "Gravel022", bark: "Bark012", wood: "Wood051",
};
const POLYHAVEN = {
  earth: "dirt_aerial_03", drygrass: "withered_grass", meadow: "leafy_grass", paint: "painted_plaster_wall",
  roofslab: "dirty_concrete", tarmac: "asphalt_04",
};
const LEAVES = "jacaranda_tree";
if (!src || !["--ambientcg", "--polyhaven"].includes(flag)) { console.error("usage: bake-textures.mjs --ambientcg <folder> | --polyhaven <folder>"); process.exit(1); }
const poly = flag === "--polyhaven", SETS = poly ? POLYHAVEN : AMBIENTCG, has = new Set(readdirSync(src));
const KINDS = poly ? { Displacement: "Displacement", Roughness: "Rough", AmbientOcclusion: "AO" } : null;
const named = (id, kind) => poly ? `${id}__${KINDS[kind] ?? kind}.jpg` : `${id}_1K-JPG_${kind}.jpg`;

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
  const file = (kind) => path.join(src, named(id, kind));
  const height = await grey(file("Displacement")), rough = await grey(file("Roughness"));
  if (poly) {
    await sharp(file("Diffuse")).resize(1024, 1024, { fit: "fill" }).jpeg({ quality: 78, mozjpeg: true }).toFile(path.join(out, `${name}.jpg`));
    await sharp(file("nor_gl")).resize(N, N, { fit: "fill" }).jpeg({ quality: 82, chromaSubsampling: "4:4:4", mozjpeg: true }).toFile(path.join(out, `${name}-n.jpg`));
  }
  let ao;
  if (has.has(named(id, "AmbientOcclusion"))) ao = await grey(file("AmbientOcclusion"));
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

// ------------------------------------------------------------------ the trees' leaves
if (poly && has.has(`${LEAVES}__leaves_diff.jpg`)) {
  const S = 512, colour = path.join(src, `${LEAVES}__leaves_diff.jpg`), alpha = path.join(src, `${LEAVES}__leaves_alpha.jpg`);
  // the atlas's three fronds, each with its stalk's end: [left, top, width, height, stalk x, stalk y] in 1024ths
  const FRONDS = [[160, 15, 864, 480, 170, 232], [0, 325, 445, 395, 4, 508], [245, 595, 779, 429, 1020, 820]];
  const sheet = await sharp(colour).resize(1024, 1024).greyscale().normalise().raw().toBuffer();
  const mask = await sharp(alpha).resize(1024, 1024).greyscale().raw().toBuffer();
  // leaves keep their light and shade but not their green: each tree tints its own
  const rgba = Buffer.alloc(1024 * 1024 * 4);
  for (let i = 0; i < 1024 * 1024; i++) { const l = 70 + sheet[i] * 0.72; rgba.set([l - 8, l, l - 16, mask[i]], i * 4); }
  const whole = sharp(rgba, { raw: { width: 1024, height: 1024, channels: 4 } });
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const layers = [];
  const COUNT = 16;
  for (let k = 0; k < COUNT; k++) {
    // fronds fan out from the middle of the card, the later ones shorter and nearer its heart
    const [x, y, w, h, sx, sy] = FRONDS[k % 3], turn = (k / COUNT) * 360 * 3.7 + rnd() * 40, size = (0.6 - 0.22 * (k / COUNT)) * S * (0.85 + rnd() * 0.3);
    const scale = size / Math.max(w, h), fw = Math.max(8, Math.round(w * scale)), fh = Math.max(8, Math.round(h * scale));
    // pad the frond so its stalk's end sits in the middle, then turn it about that point
    const px = (sx - x) * scale, py = (sy - y) * scale, half = Math.ceil(Math.hypot(Math.max(px, fw - px), Math.max(py, fh - py)));
    // (those underneath are in the others' shade)
    const frond = await whole.clone().extract({ left: x, top: y, width: w, height: h }).resize(fw, fh, { fit: "fill" }).modulate({ brightness: 0.62 + 0.38 * (k / (COUNT - 1)) * (0.8 + 0.2 * rnd()) }).png().toBuffer();
    const padded = await sharp({ create: { width: half * 2, height: half * 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: frond, left: Math.round(half - px), top: Math.round(half - py) }]).png().toBuffer();
    const turned = await sharp(padded).rotate(turn, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const meta = await sharp(turned).metadata(), off = S * 0.035 * rnd();
    const a = turn * Math.PI / 180;
    const left = Math.round(S / 2 - meta.width / 2 + Math.cos(a) * off), top = Math.round(S / 2 - meta.height / 2 + Math.sin(a) * off);
    // (sharp will not composite a layer that sticks out of the card: cut it to what lands on it)
    const cx = Math.max(0, -left), cy = Math.max(0, -top), cw = Math.min(meta.width - cx, S - Math.max(0, left)), ch = Math.min(meta.height - cy, S - Math.max(0, top));
    if (cw < 4 || ch < 4) continue;
    layers.push({ input: await sharp(turned).extract({ left: cx, top: cy, width: cw, height: ch }).png().toBuffer(), left: Math.max(0, left), top: Math.max(0, top) });
  }
  // the bottom-left corner is solid, for the canopy's core (foliage.ts)
  layers.push({ input: { create: { width: 36, height: 36, channels: 4, background: { r: 120, g: 128, b: 112, alpha: 1 } } }, left: 0, top: S - 36 });
  const to = path.join(out, "leaf.png");
  await sharp({ create: { width: S, height: S, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png({ compressionLevel: 9, palette: true, colours: 128 }).toFile(to);
  const st = await sharp(to).stats();
  console.log("leaf.png  ", "covered", (st.channels[3].mean / 255).toFixed(2));
}
