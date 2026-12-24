// Tests for the parts of the 3D world that are plain computation (no WebGL needed).
// Run: node apps/web/test/world3d.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..", "..");
const lib = path.join(here, "..", "lib");
const outDir = mkdtempSync(path.join(tmpdir(), "world3d-test-"));
const entry = path.join(outDir, "entry.ts"), out = path.join(outDir, "world3d.mjs");
const PURE = ["plan", "mask", "flow", "sdf", "branches", "temple", "walkers", "landmarks", "water", "foliage", "stonework", "lanterns", "light", "materials", "clouds", "post"];
let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`ok ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name}\n     ${String(err?.message ?? err).split("\n")[0]}`); }
}

const m = {};
try {
  // (one bundle, so modules that share something share it here too; a module that doesn't build stops the run)
  writeFileSync(entry, PURE.map((name) => `export * from ${JSON.stringify(path.join(lib, "world3d", name))};\n`).join("") + `export * as THREE from ${JSON.stringify(path.join(root, "apps/web/node_modules/three"))};\n`);
  execFileSync(path.join(root, "apps/http/node_modules/.bin/esbuild"),
    [entry, "--bundle", "--format=esm", "--platform=node", `--outfile=${out}`, "--log-level=error"]);
  Object.assign(m, await import(pathToFileURL(out)));
  // the browser's own collision rules, to compare the 3D solids with
  execFileSync(path.join(root, "apps/http/node_modules/.bin/esbuild"),
    [path.join(lib, "collision.ts"), "--bundle", "--format=esm", `--outfile=${out}`, "--log-level=silent"]);
  Object.assign(m, await import(`${pathToFileURL(out)}?collision`));
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

const sceneDir = path.join(root, "apps/web/public/campus/scenes"), mapDir = path.join(root, "packages/db/prisma/maps");
const scenes = readdirSync(sceneDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(sceneDir, f), "utf8")));
const maps = new Map(readdirSync(mapDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(mapDir, f), "utf8"))).map((d) => [d.map.id, d]));
function walkable(id) {
  const d = maps.get(id), el = new Map(d.elements.map((e) => [e.id, e]));
  return m.buildWalkability(d.map.width, d.map.height, d.placements.filter((p) => (p.area ?? "main") === "main").map((p) => ({ x: p.x, y: p.y, element: el.get(p.elementId) })));
}
/** Tiles a player can get to from where they arrive (fenced enclosures are open ground nobody reaches). */
function reachable(id) {
  const ok = walkable(id), { spawnX, spawnY, width } = maps.get(id).map, seen = new Set([spawnY * width + spawnX]), todo = [[spawnX, spawnY]];
  while (todo.length) {
    const [x, y] = todo.pop();
    for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (ok(a, b) && !seen.has(b * width + a)) { seen.add(b * width + a); todo.push([a, b]); }
  }
  return (x, y) => seen.has(y * width + x);
}
const scene = (id) => scenes.find((s) => s.id === id);
const blank = (over = {}) => ({ id: "t", width: 20, height: 10, spawn: [1, 1], features: [], props: [], doors: [], ...over });
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const day = { quality: 2, indoors: false, night: false };

// ------------------------------------------------------------ which effects run
check("plan: rooms keep the plain renderer (shared screens must not be graded)", () => {
  for (const quality of [0, 1, 2]) {
    const p = m.effectPlan({ ...day, quality, indoors: true });
    assert.deepEqual([p.post, p.ao, p.bloom, p.rays, p.clouds, p.grass, p.walkers], [false, false, false, false, 0, 0, 0]);
  }
});
check("plan: the lowest quality drops every extra", () => {
  const p = m.effectPlan({ ...day, quality: 0 });
  assert.deepEqual([p.post, p.ao, p.bloom, p.rays, p.clouds, p.grass, p.petals], [false, false, false, false, 0, 0, false]);
});
check("plan: each quality step does at least as much as the one below", () => {
  const cost = (p) => [Number(p.post), Number(p.ao), Number(p.bloom), Number(p.rays), p.clouds, p.grass, p.samples];
  for (const q of [1, 2]) {
    const lo = cost(m.effectPlan({ ...day, quality: q - 1 })), hi = cost(m.effectPlan({ ...day, quality: q }));
    assert.ok(hi.every((v, i) => v >= lo[i]) && hi.some((v, i) => v > lo[i]));
  }
});
check("plan: no sun rays at night, but bloom for the lamps", () => {
  const p = m.effectPlan({ ...day, night: true });
  assert.equal(p.rays, false);
  assert.equal(p.bloom, true);
});
check("plan: a backdrop brings its own people", () => {
  assert.equal(m.effectPlan({ ...day, backdrop: true }).walkers, 0);
  assert.ok(m.effectPlan(day).walkers > 0);
});

// ------------------------------------------------------------ sun rays and camera
check("sun rays: full when the sun is in view, none behind the camera or far off screen", () => {
  assert.equal(m.sunRays({ x: 0, y: 0, front: true }).strength, 1);
  assert.equal(m.sunRays({ x: 0, y: 0, front: false }).strength, 0);
  assert.equal(m.sunRays({ x: 4, y: 0, front: true }).strength, 0);
  assert.equal(m.sunRays({ x: 0, y: NaN, front: true }).strength, 0);
});
check("sun rays: fade smoothly past the edge, never jumping", () => {
  let last = 1;
  for (let x = 0; x <= 3; x += 0.05) {
    const s = m.sunRays({ x, y: 0, front: true }).strength;
    assert.ok(s <= last + 1e-9 && last - s < 0.15, `at ${x}`);
    last = s;
  }
  assert.equal(last, 0);
});
check("camera: looking down is as before", () => {
  const pitch = 0.4, dist = 8, c = m.cameraPose(pitch, dist);
  assert.ok(Math.abs(c.flat - Math.cos(pitch) * dist) < 1e-9);
  assert.ok(Math.abs(c.y - (Math.sin(pitch) * dist + 0.7)) < 1e-9);
  assert.equal(c.lookY, 0.85);
});
check("camera: looking up stays above the ground and raises the view", () => {
  let last = -Infinity;
  for (let p = 0.4; p >= -0.45; p -= 0.02) {
    const c = m.cameraPose(p, 8);
    assert.ok(c.y >= 0.35 && c.flat > 0);
    const up = Math.atan2(c.lookY - c.y, c.flat);
    assert.ok(up > last, `pitch ${p}`); // tilts steadily up, no reversal or jump
    if (last > -Infinity) assert.ok(up - last < 0.06);
    last = up;
  }
  assert.ok(last > 0.3);
});

// ------------------------------------------------------------ what covers the ground
const R = (k, tx, ty) => { const i = Math.floor((ty + 0.5) * k.res) * k.w + Math.floor((tx + 0.5) * k.res); return i; };
check("mask: grass grows on bare ground, not on roads, paving, water, buildings or sand", () => {
  const k = m.groundMask(blank({ features: [
    { k: "road", p: [[0, 1], [20, 1]], w: 2 }, { k: "paver", p: box(0, 4, 3, 7) }, { k: "water", p: box(5, 4, 8, 7) },
    { k: "building", p: box(10, 4, 13, 7) }, { k: "sand", p: box(15, 4, 18, 7) }] }));
  assert.equal(k.grass[R(k, 1, 1)], 0);
  for (const x of [1, 6, 11, 16]) assert.equal(k.grass[R(k, x, 5)], 0, `x ${x}`);
  assert.ok(k.grass[R(k, 1, 9)] > 200);
  assert.ok(k.water[R(k, 6, 5)] > 200);
  assert.equal(k.water[R(k, 1, 5)], 0);
});
check("mask: a lawn is mown (shorter than wild grass but there)", () => {
  const k = m.groundMask(blank({ features: [{ k: "lawn", p: box(2, 2, 6, 6) }] }));
  assert.ok(k.grass[R(k, 3, 3)] > 0 && k.grass[R(k, 3, 3)] < k.grass[R(k, 10, 8)]);
});
check("mask: a courtyard (hole) in a building is not built over", () => {
  const k = m.groundMask(blank({ features: [{ k: "building", p: box(1, 1, 9, 9), holes: [box(3, 3, 7, 7)] }] }));
  assert.equal(k.grass[R(k, 1, 1)], 0);
  assert.ok(k.grass[R(k, 5, 5)] > 0);
});
check("mask: empty scenes, shapes off the map and degenerate shapes don't throw", () => {
  const k = m.groundMask(blank({ features: [{ k: "water", p: box(-30, -30, -20, -20) }, { k: "road", p: [[5, 5]], w: 2 },
    { k: "road", p: [[3, 3], [3, 3]], w: 2 }, { k: "building", p: [[1, 1], [2, 2]] }, { k: "paver", p: box(15, 5, 60, 90) }] }));
  assert.equal(k.grass.length, k.w * k.h);
  assert.equal(k.grass[R(k, 18, 8)], 0);
  assert.ok(m.groundMask(blank()).grass.every((v) => v > 0));
});
check("mask: in every world the grass stays off the water and buildings", () => {
  for (const s of scenes) {
    const k = m.groundMask(s);
    assert.ok(k.grass.some((v) => v > 0), s.id);
    for (let i = 0; i < k.grass.length; i++) assert.ok(!(k.water[i] > 200 && k.grass[i] > 0));
  }
});

// ------------------------------------------------------------ water
check("flow: a river runs along its length, always the same way", () => {
  const [x, y] = m.flowDirection(box(0, 4, 40, 8));
  assert.ok(x > 0.99 && Math.abs(y) < 0.1);
  const rev = m.flowDirection(box(0, 4, 40, 8).reverse());
  assert.ok(Math.abs(rev[0] - x) < 1e-6);
});
check("flow: a round pond stands still", () => {
  const ring = Array.from({ length: 24 }, (_, i) => [10 + Math.cos(i / 24 * 6.2832) * 5, 10 + Math.sin(i / 24 * 6.2832) * 5]);
  assert.deepEqual(m.flowDirection(ring), [0, 0]);
  assert.deepEqual(m.flowDirection([[1, 1]]), [0, 0]);
});
check("flow: cutting a river across keeps both parts, and the area", () => {
  const area = (p) => Math.abs(p.reduce((a, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return a + x * v - u * y; }, 0) / 2);
  const [a, b] = m.cutAcross(box(0, 4, 40, 8), 30);
  assert.ok(Math.abs(area(a) - 120) < 1e-6 && Math.abs(area(b) - 40) < 1e-6);
  assert.ok(a.every(([x]) => x <= 30 + 1e-9) && b.every(([x]) => x >= 30 - 1e-9));
  const [c, d] = m.cutAcross(box(0, 4, 40, 8), 99);
  assert.ok(c.length === 4 && d.length === 0);
});

// ------------------------------------------------------------ rock cliffs (signed distance fields)
const sphere = (x, y, z) => Math.hypot(x, y, z) - 1;
check("sdf: a sphere meshes closed, round and facing outwards", () => {
  const g = m.meshField(sphere, [-1.5, -1.5, -1.5], [1.5, 1.5, 1.5], 0.25);
  const edges = new Map();
  for (let i = 0; i < g.index.length; i += 3) {
    const t = [g.index[i], g.index[i + 1], g.index[i + 2]];
    for (let e = 0; e < 3; e++) { const a = t[e], b = t[(e + 1) % 3]; edges.set(`${Math.min(a, b)},${Math.max(a, b)}`, (edges.get(`${Math.min(a, b)},${Math.max(a, b)}`) ?? 0) + 1); }
    const [p, q, r] = t.map((v) => g.position.slice(v * 3, v * 3 + 3));
    const u = q.map((v, k) => v - p[k]), w = r.map((v, k) => v - p[k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    assert.ok(n[0] * p[0] + n[1] * p[1] + n[2] * p[2] > 0, "inside out");
  }
  assert.ok(g.index.length > 300 && [...edges.values()].every((c) => c === 2), "has holes");
  for (let v = 0; v < g.position.length; v += 3) assert.ok(Math.abs(Math.hypot(g.position[v], g.position[v + 1], g.position[v + 2]) - 1) < 0.06);
});
check("sdf: nothing to mesh gives an empty mesh", () => {
  assert.equal(m.meshField(() => 1, [0, 0, 0], [1, 1, 1], 0.25).index.length, 0);
  assert.equal(m.meshField(() => -1, [0, 0, 0], [1, 1, 1], 0.25).index.length, 0);
});
check("sdf: a cliff stays inside its plot, is rough, and is the same every time", () => {
  const plot = { x0: 10, z0: 20, x1: 22, z1: 24, height: 3.4, notch: 16 };
  const g = m.cliffMesh(plot, 7), h = m.cliffMesh(plot, 7);
  assert.deepEqual([...g.position], [...h.position]);
  let top = 0;
  for (let v = 0; v < g.position.length; v += 3) {
    const [x, y, z] = [g.position[v], g.position[v + 1], g.position[v + 2]];
    assert.ok(x >= 10 - 1e-6 && x <= 22 + 1e-6 && z >= 20 - 1e-6 && z <= 24 + 1e-6, `${x},${z}`);
    top = Math.max(top, y);
  }
  assert.ok(top > 2.2 && top < 4.2);
  assert.ok(g.index.length / 3 < 40000, "too heavy");
});

// ------------------------------------------------------------ trees (space colonization)
check("tree: every branch leads back to the root and thins towards the tips", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const t = m.growTree(seed, { height: 2.4, spread: 1.1 });
    assert.equal(t.nodes[0].parent, -1);
    t.nodes.forEach((n, i) => {
      if (!i) return;
      assert.ok(n.parent >= 0 && n.parent < i);
      assert.ok(n.r <= t.nodes[n.parent].r + 1e-9 && n.r > 0);
    });
    assert.ok(t.tips.length >= 12, `seed ${seed}: ${t.tips.length} tips`);
    assert.ok(t.nodes.some((n) => t.nodes.filter((c) => c.parent === t.nodes.indexOf(n)).length > 1), "never forks");
    assert.ok(Math.max(...t.nodes.map((n) => n.y)) > 1.7);
  }
});
check("tree: the same seed grows the same tree, another seed another", () => {
  const o = { height: 2.4, spread: 1.1 };
  assert.deepEqual(m.growTree(3, o), m.growTree(3, o));
  assert.notDeepEqual(m.growTree(3, o).nodes, m.growTree(4, o).nodes);
});
check("tree: growth always ends", () => {
  assert.ok(m.growTree(1, { height: 2.4, spread: 1.1, points: 0 }).nodes.length >= 1);
  assert.ok(m.growTree(1, { height: 9, spread: 9, points: 4000 }).nodes.length <= 1200);
});

// ------------------------------------------------------------ the temple (shape grammar)
const plot = { x0: 20, z0: 16, x1: 32, z1: 26, door: 26 };
check("temple: derives columns, tiers and a spire from one plot", () => {
  const parts = m.deriveTemple(plot);
  const count = (k) => parts.filter((p) => p.shape === k).length;
  assert.ok(count("column") >= 8 && count("tier") >= 4 && count("spire") >= 1 && count("finial") >= 1);
  assert.deepEqual(parts, m.deriveTemple(plot));
});
check("temple: only final shapes come out, all with a size and a material", () => {
  for (const p of m.deriveTemple(plot)) {
    assert.ok(["box", "column", "tier", "spire", "finial", "eave"].includes(p.shape), p.shape);
    assert.ok(p.w > 0 && p.h > 0 && p.d > 0 && p.mat, JSON.stringify(p));
  }
});
check("temple: nothing at head height leaves the plot, and the doorway stays open", () => {
  for (const p of m.deriveTemple(plot)) {
    const [x0, x1, z0, z1] = [p.x - p.w / 2, p.x + p.w / 2, p.z - p.d / 2, p.z + p.d / 2];
    if (p.y < 1) assert.ok(x0 >= 20 - 0.3 && x1 <= 32 + 0.3 && z0 >= 16 - 0.3 && z1 <= 26 + 0.3, JSON.stringify(p));
    if (p.y < 1.4 && p.y + p.h > 0.3) assert.ok(x1 <= 25.1 || x0 >= 26.9 || z1 <= 25, `blocks the door: ${JSON.stringify(p)}`);
  }
});
check("temple: a plot too small to build on gives nothing", () => {
  assert.deepEqual(m.deriveTemple({ x0: 0, z0: 0, x1: 3, z1: 3, door: 1.5 }), []);
});

// ------------------------------------------------------------ passers-by
check("passers-by: keep to paths, on the map, off blocked tiles, in every world", () => {
  for (const s of scenes) {
    const ok = walkable(s.id), people = m.planWalkers(s, 8);
    assert.ok(people.length > 0 && people.length <= 8, `${s.id}: ${people.length}`);
    for (const p of people) for (let t = 0; t < 120; t += 0.7) {
      const at = m.walkerAt(p, t);
      assert.ok(ok(Math.round(at.x), Math.round(at.y)), `${s.id} ${at.x.toFixed(1)},${at.y.toFixed(1)}`);
    }
  }
});
check("passers-by: move without jumping, also where they turn round", () => {
  for (const p of m.planWalkers(scene("ratanpur-mahamaya"), 8)) {
    let a = m.walkerAt(p, 0);
    for (let t = 0.1; t < 200; t += 0.1) { const b = m.walkerAt(p, t); assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.4); a = b; }
  }
});
check("passers-by: none without paths, or when none are asked for", () => {
  assert.deepEqual(m.planWalkers(blank(), 8), []);
  assert.deepEqual(m.planWalkers(scenes[0], 0), []);
});

// ------------------------------------------------------------ landmarks added on top of the maps
check("landmarks: the zoo gets a waterfall, the river a weir, the temple a tank; the college nothing invented", () => {
  assert.ok(m.landmarksFor(scene("kanan-pendari-zoo")).cliff);
  assert.ok(m.landmarksFor(scene("arpa-riverfront")).weir);
  const r = m.landmarksFor(scene("ratanpur-mahamaya"));
  assert.ok(r.temple && r.tank && r.lanterns.length > 0);
  assert.deepEqual(m.landmarksFor(scene("gec-bilaspur-campus")), { lanterns: [] });
  assert.deepEqual(m.landmarksFor(blank()), { lanterns: [] });
});
check("landmarks: nothing solid stands on a tile people can get to", () => {
  for (const s of scenes) {
    const ok = reachable(s.id), l = m.landmarksFor(s);
    for (const r of [l.cliff, l.weir].filter(Boolean)) {
      for (let x = Math.floor(r.x0); x < r.x1; x++) for (let z = Math.floor(r.z0); z < r.z1; z++) assert.ok(!ok(x, z), `${s.id} ${x},${z}`);
    }
  }
});
check("landmarks: a changed map (no pool, no temple) just goes without", () => {
  for (const id of ["kanan-pendari-zoo", "arpa-riverfront", "ratanpur-mahamaya"]) {
    assert.deepEqual(m.landmarksFor({ ...scene(id), features: [], props: [] }), { lanterns: [] });
  }
});
check("landmarks: lanterns hang above people's heads", () => {
  for (const [, y] of m.landmarksFor(scene("ratanpur-mahamaya")).lanterns) assert.ok(y >= 1.15);
});

// ------------------------------------------------------------ near and far trees
check("tree detail: grown nearby, simple far away, and no flicker on the boundary", () => {
  assert.equal(m.nearDetail(0, false), true);
  assert.equal(m.nearDetail(200, true), false);
  let near = true, flips = 0;
  for (let i = 0; i < 200; i++) { const now = m.nearDetail(m.DETAIL_NEAR + (i % 2 ? 1 : -1), near); if (now !== near) flips++; near = now; }
  assert.ok(flips <= 1, `${flips} flips`);
});
check("tree detail: a gap that isn't a number counts as far", () => assert.equal(m.nearDetail(NaN, true), false));

// ------------------------------------------------------------ bridges
const pond = box(4, 2, 10, 8);
check("bridges: a road straight over water is carried from bank to bank", () => {
  const [span, ...more] = m.spansOver([[0, 5], [20, 5]], pond);
  assert.equal(more.length, 0);
  assert.deepEqual(span, [[4, 5], [10, 5]]);
});
check("bridges: a bend in the middle keeps its corner, both ways round", () => {
  const line = [[0, 5], [7, 5], [7, 20]];
  assert.deepEqual(m.spansOver(line, pond), [[[4, 5], [7, 5], [7, 8]]]);
  assert.deepEqual(m.spansOver([...line].reverse(), pond), [[[7, 8], [7, 5], [4, 5]]]);
});
check("bridges: none for roads beside water, points, or no water; one starting in it still counts", () => {
  assert.deepEqual(m.spansOver([[0, 1], [20, 1]], pond), []);
  assert.deepEqual(m.spansOver([[5, 5]], pond), []);
  assert.deepEqual(m.spansOver([], pond), []);
  assert.deepEqual(m.spansOver([[0, 5], [20, 5]], []), []);
  assert.deepEqual(m.spansOver([[7, 5], [20, 5]], pond), [[[7, 5], [10, 5]]]);
});
check("bridges: a U-shaped river crossed twice gets two", () => {
  const u = [[2, 0], [4, 0], [4, 8], [10, 8], [10, 0], [12, 0], [12, 10], [2, 10]];
  assert.equal(m.spansOver([[0, 4], [20, 4]], u).length, 2);
});
check("bridges: the river's two roads both cross on one", () => {
  const s = scene("arpa-riverfront"), river = s.features.find((f) => f.k === "water").p;
  assert.ok(s.features.filter((f) => f.k === "road").flatMap((f) => m.spansOver(f.p, river)).length >= 2);
});

// ------------------------------------------------------------ geometry sent to the graphics card
const finite = (g) => Object.values(g.attributes).every((a) => a.array.every(Number.isFinite));
const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
check("water: every pool in every world has a level, below the ground, and nowhere else does", () => {
  for (const s of scenes) {
    const bodies = m.waterBodies(s.features, m.landmarksFor(s));
    for (const f of s.features) if (f.k === "water") {
      const inside = m.spanAt(f.p, (Math.min(...f.p.map((p) => p[0])) + Math.max(...f.p.map((p) => p[0]))) / 2);
      assert.ok(m.levelAt(bodies, (Math.min(...f.p.map((p) => p[0])) + Math.max(...f.p.map((p) => p[0]))) / 2, (inside[0] + inside[1]) / 2) < 0, s.id);
    }
    assert.equal(m.levelAt(bodies, s.spawn[0], s.spawn[1]), 0, `${s.id} spawn`);
  }
});
check("water: the river drops at the weir and still ponds don't flow", () => {
  const s = scene("arpa-riverfront"), l = m.landmarksFor(s), bodies = m.waterBodies(s.features, l), z = (l.weir.z0 + l.weir.z1) / 2;
  assert.ok(m.levelAt(bodies, l.weir.x1 + 2, z) < m.levelAt(bodies, l.weir.x0 - 2, z) - 0.3);
  assert.deepEqual(m.waterBodies([{ k: "water", p: pond }], { lanterns: [] })[0].flow, [0, 0]);
});
check("water: at the weir the two halves of the river meet with no bank or strip of ground between them", () => {
  const s = scene("arpa-riverfront"), l = m.landmarksFor(s), [up, down] = m.waterBodies(s.features, l), cut = l.weir.x1;
  assert.ok(Math.abs(Math.max(...m.inset(up, 0.4).map((p) => p[0])) - cut) < 1e-6, "upstream");
  assert.ok(Math.abs(Math.min(...m.inset(down, 0.4).map((p) => p[0])) - cut) < 1e-6, "downstream");
  // elsewhere the outline is drawn in as usual
  assert.ok(Math.min(...m.inset(up, 0.4).map((p) => p[1])) > Math.min(...up.ring.map((p) => p[1])) + 0.2);
  const still = m.waterBodies([{ k: "water", p: pond }], { lanterns: [] })[0];
  assert.ok(m.inset(still, 0.4).every(([x, y]) => x > 4.3 && x < 9.7 && y > 2.3 && y < 7.7));
});
check("water: a broken outline (two points) is left out", () => assert.deepEqual(m.waterBodies([{ k: "water", p: [[0, 0], [1, 1]] }], { lanterns: [] }), []));
check("trees: grown ones are whole, stand on the ground and stay light enough to plant by the hundred", () => {
  for (const seed of [3, 8, 12]) {
    const t = m.treeModel(seed, 2.5, 1.05);
    for (const g of [t.wood, t.leaves, t.flowers]) { assert.ok(finite(g)); assert.ok(tris(g) > 50); }
    t.wood.computeBoundingBox();
    assert.ok(Math.abs(t.wood.boundingBox.min.y) < 0.05);
    assert.ok(tris(t.wood) + tris(t.leaves) < 1500, `${tris(t.wood)} + ${tris(t.leaves)}`);
  }
});
check("ivy: hangs on the outside of the wall, below the roof, clear of the door", () => {
  let some = 0;
  for (let seed = 0; seed < 40; seed++) {
    const g = m.ivyGeometry(box(0, 0, 12, 8), 2.6, seed, { x: 1.5, z: 8 }); // a door by a corner, where ivy starts
    if (!g) continue;
    some++;
    assert.ok(finite(g));
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      assert.ok(!(x > 0.01 && x < 11.99 && z > 0.01 && z < 7.99), "inside the wall");
      assert.ok(y < 2.9 && y > -0.3);
      assert.ok(Math.hypot(x - 1.5, z - 8) > 1.8, "over the door");
    }
  }
  assert.ok(some > 3);
});
check("ivy: none on a hut with no long wall", () => assert.equal(m.ivyGeometry(box(0, 0, 2, 2), 2.6, 1), null));

// ------------------------------------------------------------ light, materials and buffers
check("petals and everything wet dim with the same daylight", () => {
  const petals = m.fallingPetals([{ x: 1, z: 1, height: 2, colour: 0xffffff }], 3);
  assert.equal(petals.material.uniforms.uDay, m.sceneLight.uDay);
  assert.equal(m.fallingPetals([], 3), null);
});
check("flags of different sizes get their own shader, equal ones share it", () => {
  const key = (w, h) => { let k; m.buildFlag(new m.THREE.Vector3(), w, h, {}, 1, 2).group.traverse((o) => { if (o.geometry?.type === "PlaneGeometry") k = o.material.customProgramCacheKey(); }); return k; };
  assert.notEqual(key(1.1, 0.6), key(0.6, 0.32));
  assert.equal(key(1.1, 0.6), key(1.1, 0.6));
});
check("a see-through twin goes when its material does", () => {
  const mats = new m.Materials(1), wall = new m.THREE.MeshStandardMaterial(), ghost = mats.ghost(wall);
  let gone = 0;
  ghost.addEventListener("dispose", () => gone++);
  assert.equal(mats.ghost(wall), ghost);
  wall.dispose();
  assert.equal(gone, 1);
  assert.notEqual(mats.ghost(wall), ghost); // asked for again: a fresh one, not the disposed one
});
check("costly shapes are worked out once: the cliff, the statue, the clouds, the strollers", () => {
  const plot = m.landmarksFor(scene("kanan-pendari-zoo")).cliff;
  assert.equal(m.cliffMesh({ ...plot }, 7).position, m.cliffMesh({ ...plot }, 7).position);
  assert.notEqual(m.cliffMesh({ ...plot }, 8).position, m.cliffMesh({ ...plot }, 7).position);
  const figure = () => { let a; m.buildStatue(0, 0, []).traverse((o) => { if (o.geometry?.index?.count > 3000) a = o.geometry.attributes.position.array; }); return a; };
  assert.ok(figure());
  assert.equal(figure(), figure());
  assert.equal(m.puffs(), m.puffs());
  const s = scene("gec-bilaspur-campus"), eight = m.planWalkers(s, 8);
  m.planWalkers(s, 2).forEach((w, i) => assert.equal(w, eight[i]));
});
check("effect plan: no film pipeline where the graphics card can't draw into bright pictures", () => {
  const p = m.effectPlan({ ...day, hdr: false });
  assert.ok(!p.post && !p.clouds && !p.ao && !p.softShadows);
  assert.ok(m.effectPlan({ ...day, hdr: true }).post);
});
check("shaders: smoothstep is never given its edges backwards (undefined in GLSL)", () => {
  for (const f of readdirSync(path.join(lib, "world3d"))) {
    for (const [all, a, b] of readFileSync(path.join(lib, "world3d", f), "utf8").matchAll(/smoothstep\(\s*(-?[\d.]+),\s*(-?[\d.]+)/g)) assert.ok(Number(a) < Number(b), `${f}: ${all}`);
  }
});
check("temple: nothing is built on the floor where people walk up to its door", () => {
  const s = scene("ratanpur-mahamaya"), t = m.landmarksFor(s).temple, ok = reachable(s.id), parts = m.deriveTemple(t);
  let tiles = 0;
  for (let x = Math.floor(t.x0); x < t.x1; x++) for (let z = Math.floor(t.z0); z < t.z1; z++) {
    if (!ok(x, z)) continue;
    tiles++;
    for (const p of parts) assert.ok(p.y > 1.2 || Math.abs(x + 0.5 - p.x) >= p.w / 2 || Math.abs(z + 0.5 - p.z) >= p.d / 2, `${p.shape} ${p.mat} at ${x},${z}`);
  }
  assert.ok(tiles > 0);
});

/** Stands in for the renderer: remembers what it was asked, draws nothing. */
const stub = (w = 400, h = 200) => ({ w, h, target: null, autoClear: true, shadowMap: { autoUpdate: true }, drawn: 0, getDrawingBufferSize(v) { return v.set(this.w, this.h); }, setRenderTarget(t) { this.target = t; }, render() { this.drawn++; if (this.drawn === this.failAt) throw new Error("lost"); } });
const film = (r) => { const f = new m.FilmPipeline(r), cam = new m.THREE.PerspectiveCamera(); return { f, go: (plan) => f.render(new m.THREE.Scene(), cam, plan, { time: 0, sun: new m.THREE.Vector2(), beams: 1, beamTint: new m.THREE.Color(), warm: 1, bloom: 1 }) }; };
check("film pipeline: buffers are kept while nothing changes, replaced and freed when the size or antialiasing does", () => {
  const r = stub(), { f } = film(r), plan = m.effectPlan(day), a = f.target(plan);
  let freed = 0;
  a.addEventListener("dispose", () => freed++);
  assert.equal(f.target({ ...plan }), a);
  r.w = 500;
  const b = f.target(plan);
  assert.ok(b !== a && b.width === 500 && freed === 1);
  assert.notEqual(f.target({ ...plan, samples: 4 }), b);
});
check("film pipeline: a canvas with no size yet still gets a valid buffer", () => {
  const t = film(stub(0, 0)).f.target(m.effectPlan(day));
  assert.ok(t.width >= 1 && t.height >= 1);
});
check("film pipeline: leaves the renderer as it found it, even if drawing fails", () => {
  for (const failAt of [0, 1, 6]) {
    const r = Object.assign(stub(), { failAt }), { go } = film(r);
    if (failAt) assert.throws(() => go(m.effectPlan(day)), /lost/); else go(m.effectPlan(day));
    assert.equal(r.target, null); assert.equal(r.autoClear, true); assert.equal(r.shadowMap.autoUpdate, true);
  }
});
check("film pipeline: released (a room, a slow machine) it frees everything and can start again", () => {
  const r = stub(), { f, go } = film(r), plan = m.effectPlan(day), t = f.target(plan);
  let freed = 0;
  t.addEventListener("dispose", () => freed++); t.depthTexture.addEventListener("dispose", () => freed++);
  f.release(); f.release();
  assert.equal(freed, 2);
  go(plan); f.dispose(); f.dispose();
});

console.log(`${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
if (failed) process.exitCode = 1;
