// Tests for the parts of the 3D world that are plain computation (no WebGL needed).
// Run: node apps/web/test/world3d.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..", "..");
const lib = path.join(here, "..", "lib");
const outDir = mkdtempSync(path.join(tmpdir(), "world3d-test-"));
const entry = path.join(outDir, "entry.ts"), out = path.join(outDir, "world3d.mjs");
const PURE = ["cutouts", "plan", "mask", "flow", "sdf", "branches", "temple", "walkers", "landmarks", "water", "foliage", "stonework", "lanterns", "light", "materials", "clouds", "post", "geometry", "facade", "looks", "buildings", "vehicles", "models", "street", "lamps", "grade", "mirror", "World3D", "scene", "interior", "patch", "weather", "ground", "softShadows", "index"];
let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`ok ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name}\n     ${String(err?.message ?? err).split("\n")[0]}`); }
}

// (name boards are painted on a canvas, which node doesn't have)
globalThis.document ??= { createElement: () => ({ width: 1, height: 1, getContext: () => new Proxy({}, { get: (t, k) => k in t ? t[k] : k === "measureText" ? (s) => ({ width: s.length * 9 }) : () => ({ addColorStop() {} }), set: (t, k, v) => { t[k] = v; return true; } }) }) };

const m = {};
try {
  // (one bundle, so modules that share something share it here too; a module that doesn't build stops the run)
  writeFileSync(entry, PURE.map((name) => `export * from ${JSON.stringify(path.join(lib, "world3d", name))};\n`).join("") + `export * as THREE from ${JSON.stringify(path.join(root, "apps/web/node_modules/three/build/three.module.js"))};\n`);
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
check("trees: the trunk has no gaps where its pieces meet", () => {
  for (const seed of [3, 8, 12]) {
    const wood = m.treeModel(seed, 2.5, 1.05).wood, mesh = new m.THREE.Mesh(wood, new m.THREE.MeshBasicMaterial()), p = wood.attributes.position;
    for (let y = 0.05; y < 0.75; y += 0.004) {
      let x = 0, z = 0, n = 0; // middle of the trunk about this height
      for (let i = 0; i < p.count; i++) if (Math.abs(p.getY(i) - y) < 0.12 && Math.hypot(p.getX(i), p.getZ(i)) < 0.3) { x += p.getX(i); z += p.getZ(i); n++; }
      for (const a of [0, 0.8, 1.6, 2.4, 3.2, 4, 4.8, 5.6]) {
        const from = new m.THREE.Vector3(x / n + Math.cos(a) * 3, y, z / n + Math.sin(a) * 3), ray = new m.THREE.Raycaster(from, new m.THREE.Vector3(-Math.cos(a), 0, -Math.sin(a)));
        assert.ok(ray.intersectObject(mesh).length > 0, `tree ${seed}: daylight through the trunk at ${y.toFixed(3)}`);
      }
    }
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
const film = (r) => { const f = new m.FilmPipeline(r), cam = new m.THREE.PerspectiveCamera(); return { f, go: (plan) => f.render(new m.THREE.Scene(), cam, plan, { time: 0, sun: new m.THREE.Vector2(), beams: 1, beamTint: new m.THREE.Color(), grade: m.gradeFor(12), bloom: 1 }) }; };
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

// ------------------------------------------------------------ PBR materials
const texDir = path.join(root, "apps/web/public/world3d/tex");
/** Materials whose picture downloads are answered by hand. */
const slowMats = () => { const asked = []; return { asked, mats: new m.Materials(1, (url, ok, bad) => asked.push({ url, ok, bad })) }; };
check("pbr: every surface texture the world names has its colour, relief and packed shading/shine/height maps", () => {
  const names = new Set(["concrete", "rooftiles"]);
  for (const f of readdirSync(path.join(lib, "world3d"))) for (const [, n] of readFileSync(path.join(lib, "world3d", f), "utf8").matchAll(/(?:surface\(|tex: |roofTex: )'(\w+)'/g)) names.add(n);
  assert.ok(names.size >= 12, `${names.size}`);
  const have = new Set(readdirSync(texDir));
  for (const n of names) for (const kind of ["", "-n", "-orm"]) assert.ok(have.has(`${n}${kind}.jpg`), `${n}${kind}.jpg`);
  // pictures asked for one at a time (the ground's), by their whole name
  const single = new Set();
  for (const f of readdirSync(path.join(lib, "world3d"))) for (const [, n] of readFileSync(path.join(lib, "world3d", f), "utf8").matchAll(/\.texture\('([\w-]+)'/g)) single.add(n);
  assert.ok(single.has("earth") && single.has("drygrass-n") && single.size >= 8, `${[...single]}`);
  for (const n of single) assert.ok(have.has(`${n}.jpg`), `${n}.jpg`);
});
check("pbr: a surface shines and shades by its map, at the average shine it was asked for", () => {
  const { mats } = slowMats(), s = mats.surface("wood", { roughness: 0.45 });
  assert.ok(s.roughnessMap && s.roughnessMap === s.aoMap);
  assert.equal(s.metalnessMap, null);
  assert.notEqual(s.roughnessMap.colorSpace, m.THREE.SRGBColorSpace);
  assert.ok(Math.abs(s.roughness * m.ORM_MEAN - 0.45) < 1e-6, `${s.roughness}`);
});
check("pbr: a map still on its way, or lost, looks like plain matt stone, not a black mirror", () => {
  const { asked, mats } = slowMats(), s = mats.surface("paving"), px = (t) => [...t.image.data];
  assert.deepEqual(px(s.normalMap).slice(0, 3), [128, 128, 255]);
  assert.equal(px(s.aoMap)[0], 255);
  assert.ok(Math.abs(px(s.aoMap)[1] / 255 - m.ORM_MEAN) < 0.01);
  assert.ok(px(s.map)[0] > 60);
  const orm = asked.find((a) => a.url.endsWith("paving-orm.jpg")), before = s.aoMap.image;
  orm.bad(new Error("offline"));
  assert.equal(s.aoMap.image, before);
  const col = asked.find((a) => a.url.endsWith("paving.jpg")), v = s.map.version, pic = { width: 4, height: 4 };
  let freed = 0; s.map.addEventListener("dispose", () => freed++);
  col.ok(pic);
  assert.ok(s.map.image === pic && s.map.version > v && freed === 1); // (freed, as the card's copy has the stand-in's size)
});
check("pbr: a picture that arrives after the world is gone is dropped", () => {
  const { asked, mats } = slowMats(), s = mats.surface("wood"), v = s.map.version;
  mats.dispose();
  asked[0].ok({ width: 4, height: 4 });
  assert.equal(s.map.version, v);
});
check("pbr: surfaces that differ in any way are different materials, equal ones are one", () => {
  const { mats } = slowMats();
  assert.notEqual(mats.surface("plaster", { normalScale: 0.5 }), mats.surface("plaster", { normalScale: 1 }));
  assert.notEqual(mats.surface("plaster", { metalness: 0.5 }), mats.surface("plaster"));
  assert.equal(mats.surface("plaster", { tint: 5 }), mats.surface("plaster", { tint: 5 }));
});
check("pbr: a smoothed copy loses all the detail maps, and keeps the shine asked for", () => {
  const { mats } = slowMats(), s = m.smooth(mats.surface("concrete", { roughness: 0.6 }).clone());
  assert.deepEqual([s.normalMap, s.roughnessMap, s.aoMap], [null, null, null]);
  assert.ok(Math.abs(s.roughness - 0.6) < 1e-6);
  for (const f of readdirSync(path.join(lib, "world3d"))) if (f !== "materials.ts") assert.ok(!/normalMap = null/.test(readFileSync(path.join(lib, "world3d", f), "utf8")), f);
});
check("pbr: vehicle paint is lacquered", () => {
  const { mats } = slowMats(), p = mats.paint(0xff0000);
  assert.ok(p.isMeshPhysicalMaterial && p.clearcoat === 1 && p.clearcoatRoughness < 0.15);
  assert.equal(mats.paint(0xff0000), p);
});

// ------------------------------------------------------------ procedural buildings
const area = (b, keep = () => true) => { // of a builder's triangles
  let sum = 0;
  for (let i = 0; i < b.pos.length; i += 9) {
    const [a, c, d] = [0, 3, 6].map((o) => new m.THREE.Vector3(...b.pos.slice(i + o, i + o + 3)));
    if (keep(a, c, d, b.nor.slice(i, i + 3))) sum += c.clone().sub(a).cross(d.clone().sub(a)).length() / 2;
  }
  return sum;
};
const sound = (b, what = "") => { for (const l of [b.pos, b.nor, b.uv]) assert.ok(l.every(Number.isFinite), `${what} has a broken number`); };
const ccw = (r) => r.slice().reverse(); // outlines run with walls facing out
const front = (a, b, c, n) => n[2] > 0.99 && Math.abs(a.z - 8) < 1e-6 && Math.abs(b.z - 8) < 1e-6;
const facade = (over = {}) => m.buildFacade(ccw(box(0, 0, 12, 8)), [], { floors: 2, house: false, seed: 3, opening: null, ...over });
check("facade: the wall is whole apart from its windows: no gaps, nothing twice", () => {
  const f = facade(), H = m.PLINTH + 2 * m.STOREY, holes = f.openings.filter((o) => Math.abs(o.nz - 1) < 1e-6).reduce((a, o) => a + o.w * o.h, 0);
  assert.ok(holes > 1);
  assert.ok(Math.abs(area(f.walls, front) + holes - 12 * (H - m.PLINTH)) < 1e-3, `${area(f.walls, front)} + ${holes}`);
});
check("facade: window glass sits back in the wall and fills its opening; the sides of the recess close it", () => {
  const f = facade(), set = area(f.glass), want = f.openings.reduce((a, o) => a + o.w * o.h, 0);
  assert.ok(Math.abs(set - want) < 1e-3);
  for (let i = 0; i < f.glass.pos.length; i += 3) { const [x, , z] = f.glass.pos.slice(i, i + 3); assert.ok(x > 0.05 && x < 11.95 && z > 0.05 && z < 7.95, "glass is not recessed"); }
  const sides = f.openings.reduce((a, o) => a + 2 * (o.w + o.h) * o.depth, 0);
  assert.ok(Math.abs(area(f.reveals) - sides) < 1e-3);
});
check("facade: the doorway stays clear of windows, wall and pipes", () => {
  const opening = { x0: 5, x1: 7, z0: 7.5, z1: 8.5 }, f = facade({ opening });
  for (const o of f.openings) if (o.y < 1.5 && Math.abs(o.nz - 1) < 1e-6) assert.ok(o.x + o.w / 2 < 5 || o.x - o.w / 2 > 7, "window over the door");
  for (const [name, b] of Object.entries(f)) {
    if (!b.pos) continue;
    for (let i = 0; i < b.pos.length; i += 9) {
      const c = [0, 1, 2].map((k) => (b.pos[i + k] + b.pos[i + 3 + k] + b.pos[i + 6 + k]) / 3);
      assert.ok(!(c[0] > 5.02 && c[0] < 6.98 && c[1] < 1.45 && c[2] > 7.7), `${name} in the doorway`);
    }
  }
});
check("facade: a house's own door isn't painted over a window", () => {
  const at = { x: 5.25, z: 8 }, near = (f) => f.openings.filter((o) => o.y < 1 && Math.hypot(o.x - 5.25, o.z - 8) < 0.24 + o.w / 2);
  assert.ok(near(facade({ house: true })).length > 0);
  const f = facade({ house: true, clear: at });
  assert.equal(near(f).length, 0);
  assert.ok(f.openings.some((o) => o.y > 1.4 && Math.abs(o.x - 5.25) < 0.1), "the floor above keeps its window");
});
check("facade: nothing sticks out into the way of people walking past", () => {
  for (const house of [true, false]) for (let seed = 0; seed < 12; seed++) {
    const f = facade({ house, seed, floors: 3 });
    for (const [name, b] of Object.entries(f)) if (b.pos) for (let i = 0; i < b.pos.length; i += 3) {
      const [x, y, z] = b.pos.slice(i, i + 3), out = Math.max(-x, x - 12, -z, z - 8);
      assert.ok(out < (y < 1.2 ? 0.1 : 0.42), `${name} sticks out ${out.toFixed(2)} at height ${y.toFixed(2)}`);
    }
  }
});
check("facade: odd outlines (tiny walls, a courtyard, a sliver, one floor) come out sound", () => {
  const odd = [ccw(box(0, 0, 0.3, 0.3)), ccw([[0, 0], [9, 0], [9, 0.0005], [9, 6], [4, 6], [0, 2]]), ccw(box(0, 0, 0.2, 9))];
  for (const ring of odd) for (const [n, b] of Object.entries(m.buildFacade(ring, [], { floors: 1, house: false, seed: 1, opening: null }))) if (b.pos) sound(b, n);
  const yard = m.buildFacade(ccw(box(0, 0, 20, 20)), [box(6, 6, 14, 14)], { floors: 1, house: false, seed: 1, opening: null });
  assert.ok(yard.openings.some((o) => o.x > 5 && o.x < 15 && o.z > 5 && o.z < 15), "the courtyard has windows");
});
check("facade: the same building every time, and different houses differ", () => {
  assert.deepEqual(facade().trim.pos, facade().trim.pos);
  assert.notDeepEqual(facade({ house: true, seed: 1 }).openings.map((o) => o.cell), facade({ house: true, seed: 2 }).openings.map((o) => o.cell));
});
check("facade: at night some windows are lit and some dark", () => {
  const cells = facade({ floors: 3 }).openings.map((o) => o.cell), lit = cells.filter((c) => m.LIT_CELLS.includes(c)).length / cells.length;
  assert.ok(lit > 0.25 && lit < 0.85, `${lit}`);
});
check("facade: the whole campus stays light enough to draw", () => {
  const { mats } = slowMats(), s = scene("gec-bilaspur-campus");
  let tris = 0;
  for (const f of s.features) if (f.k === "building") m.buildBuilding(f, mats, undefined)?.group.traverse((o) => { if (o.geometry) tris += o.geometry.attributes.position.count / 3; });
  assert.ok(tris > 20000 && tris < 260000, `${tris}`);
});
check("hip roof: covers a four-cornered house, slopes up from the eaves, every face to the sky", () => {
  const b = new m.MeshBuilder(), under = new m.MeshBuilder();
  assert.equal(m.hipRoof(b, under, ccw(box(0, 0, 8, 5)), 3, 0.3), true);
  sound(b);
  const flat = area(b, () => true), ys = b.pos.filter((_, i) => i % 3 === 1);
  assert.ok(flat > 8 * 5 && Math.min(...ys) >= 2.9 && Math.max(...ys) > 3.5 && Math.max(...ys) < 5);
  for (let i = 1; i < b.nor.length; i += 3) assert.ok(b.nor[i] > 0.3);
});
check("hip roof: other shapes keep a flat one", () => {
  for (const ring of [box(0, 0, 8, 5).slice(0, 3), [[0, 0], [8, 0], [8, 5], [4, 5], [4, 2], [0, 2]], [[0, 0], [8, 0], [2, 2], [0, 8]], [[0, 0], [8, 0], [8, 0.2], [0, 0.2]]]) {
    const b = new m.MeshBuilder();
    assert.equal(m.hipRoof(b, b, m.signedArea(ring) > 0 ? ccw(ring) : ring, 3, 0.3), false);
    assert.ok(b.empty);
  }
});
check("shapes: a bevelled box is closed, faces outwards and keeps its size, also when the bevel is too big", () => {
  for (const bevel of [0.05, 9]) {
    const b = new m.MeshBuilder(); b.bevelBox(0, 0, 0, 2, 1, 1, bevel);
    sound(b);
    let volume = 0;
    const v = (i) => new m.THREE.Vector3(...b.pos.slice(i, i + 3)), mid = new m.THREE.Vector3(1, 0.5, 0.5);
    for (let i = 0; i < b.pos.length; i += 9) {
      const [p, q, r] = [v(i), v(i + 3), v(i + 6)];
      volume += p.clone().cross(q).dot(r) / 6;
      assert.ok(p.clone().sub(mid).dot(new m.THREE.Vector3(...b.nor.slice(i, i + 3))) > 0);
      for (const k of [p, q, r]) assert.ok(k.x >= -1e-9 && k.x <= 2 + 1e-9 && k.y >= -1e-9 && k.y <= 1 + 1e-9);
    }
    assert.ok(volume > 0.9 * (bevel < 1 ? 2 : 0.5) && volume <= 2 + 1e-9, `${volume}`);
  }
});

// ------------------------------------------------------------ vehicles and street furniture
check("motorcycle: stands on its wheels, keeps to its tile, light enough to park by the dozen", () => {
  const parts = Object.values(m.bikeGeometry()), all = new m.THREE.Box3();
  let tris = 0;
  for (const g of parts) { assert.ok(finite(g)); g.computeBoundingBox(); all.union(g.boundingBox); tris += (g.index?.count ?? g.attributes.position.count) / 3; }
  assert.ok(Math.abs(all.min.y) < 0.03 && all.max.y < 0.95 && all.max.y > 0.6, `${all.min.y}..${all.max.y}`);
  assert.ok(all.min.x > -0.62 && all.max.x < 0.62 && all.max.z < 0.25);
  assert.ok(tris > 700 && tris < 6000, `${tris}`);
});
check("motorcycles are drawn together, whatever their colour", () => {
  const { mats } = slowMats(), spots = Array.from({ length: 15 }, (_, i) => ({ x: i, z: 2, turn: 0, colour: [0xff0000, 0x00ff00][i % 2] })), g = m.buildBikes(spots, mats);
  let draws = 0;
  g.traverse((o) => { if (o.isMesh) { draws++; assert.ok(o.isInstancedMesh && o.count === 15 && o.boundingSphere); } });
  assert.ok(draws <= 6, `${draws}`);
  assert.equal(m.buildBikes([], mats), null);
});
check("still models are drawn together, each where it stood; painted ones in their colour", () => {
  const { THREE } = m, part = new THREE.Group(), paintable = new THREE.Mesh(new THREE.BoxGeometry(), Object.assign(new THREE.MeshStandardMaterial(), { name: "Blue" })), tyre = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  tyre.position.set(0, 2, 0); part.add(paintable, tyre); part.updateMatrixWorld(true);
  const at = [0, 5].map((x) => new THREE.Matrix4().makeTranslation(x, 0, 1)), { mats } = slowMats();
  const g = m.instanceModel(part, at, (mat) => (mat.name === "Blue" ? mats.paint(0x123456) : mat)), got = [];
  g.traverse((o) => { if (o.isInstancedMesh) got.push(o); });
  assert.equal(got.length, 2);
  assert.equal(got[0].material.color.getHex(), 0x123456);
  const m4 = new THREE.Matrix4(); got[1].getMatrixAt(1, m4);
  assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(m4).toArray(), [5, 2, 1]);
  const ray = new THREE.Raycaster(new THREE.Vector3(5, 0, 9), new THREE.Vector3(0, 0, -1)); // the camera still bumps into them
  g.updateMatrixWorld(true);
  assert.ok(ray.intersectObjects([g], true).length > 0);
});
check("animals: their skeletons' textures go with them, every time a place is left", () => {
  const { THREE } = m, animal = new THREE.Group(), freed = [];
  for (let i = 0; i < 3; i++) { const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()), bone = new THREE.Bone(); mesh.add(bone); mesh.bind(new THREE.Skeleton([bone])); mesh.skeleton.computeBoneTexture(); mesh.skeleton.boneTexture.addEventListener("dispose", () => freed.push(i)); animal.add(mesh); }
  m.freeSkeletons(animal); m.freeSkeletons(animal);
  assert.deepEqual(freed, [0, 1, 2]);
});
check("street furniture: sound, on the ground, and no wider than the tile it blocks", () => {
  const made = { lamp: () => { const a = new m.MeshBuilder(), b = new m.MeshBuilder(); m.lampPost(a, b, 0.5, 0.5); return [a, b]; }, bin: () => { const a = new m.MeshBuilder(), b = new m.MeshBuilder(); m.litterBin(a, b, 0.5, 0.5); return [a, b]; }, bench: () => { const a = new m.MeshBuilder(), b = new m.MeshBuilder(); m.bench(a, b, 0.2, 1.8, 0.5); return [a, b]; } };
  for (const [name, make] of Object.entries(made)) for (const b of make()) {
    assert.ok(!b.empty, name); sound(b, name);
    for (let i = 0; i < b.pos.length; i += 3) { const [x, y, z] = b.pos.slice(i, i + 3); assert.ok(y > -0.01 && (y > 1.2 || (x > 0 && x < 2 && z > 0 && z < 1)), `${name} ${x},${y},${z}`); }
  }
});
check("gate: the way through is open between the pillars", () => {
  const body = new m.MeshBuilder(), trim = new m.MeshBuilder(); m.gateway(body, trim, 0.1, 5.9, 0.5);
  for (const b of [body, trim]) { sound(b); for (let i = 0; i < b.pos.length; i += 3) { const [x, y] = b.pos.slice(i, i + 2); assert.ok(y > 1.9 || x < 0.75 || x > 5.25, `${x},${y}`); } }
});

// ------------------------------------------------------------ light after dark
check("lamps: the nearest ones light up, and a lamp keeps its light until another is clearly nearer", () => {
  const spots = [[0, 0], [10, 0], [20, 0], [30, 0]];
  assert.deepEqual(m.nearestLamps(spots, 1, 0, 2, []), [0, 1]);
  assert.deepEqual(m.nearestLamps(spots, 15.4, 0, 1, [1]), [1]);
  assert.deepEqual(m.nearestLamps(spots, 19, 0, 1, [1]), [2]);
  assert.deepEqual(m.nearestLamps(spots, 1, 0, 9, []), [0, 1, 2, 3]);
  assert.deepEqual(m.nearestLamps([], 1, 0, 3, []), []);
  assert.deepEqual(m.nearestLamps(spots, 9, 0, 2, [1, 0]), [1, 0]); // no swapping between lights
});
check("lamps: the same lights day and night (a change rebuilds every shader), dark by day, none in rooms", () => {
  const l = new m.LampLights(), sc = new m.THREE.Scene(); sc.add(l.group);
  const lights = () => { const out = []; sc.traverseVisible((o) => { if (o.isLight) out.push(o); }); return out; }, kind = () => [lights().length, lights().filter((o) => o.castShadow).length];
  l.set([[0, 0]], true, true); for (let i = 0; i < 20; i++) l.update(0, 0, 0.1);
  const n = kind();
  assert.ok(n[0] >= 3 && n[0] <= 5 && n[1] === 2 && lights().some((o) => o.intensity > 1));
  l.set([[0, 0], [5, 5], [9, 9], [12, 12], [15, 15], [20, 20]], true, false); l.update(0, 0, 1);
  assert.deepEqual(kind(), n); // no shadows at this quality: still the same shaders
  assert.ok(lights().every((o) => !o.castShadow || (o.shadow.intensity === 0 && !o.shadow.autoUpdate)));
  l.set([[0, 0]], false, true); l.update(0, 0, 1);
  assert.deepEqual(kind(), n);
  assert.ok(lights().every((o) => o.intensity === 0 && !(o.castShadow && o.shadow.autoUpdate)));
  l.set([], true, true); assert.equal(kind()[0], 0);
  l.dispose();
});
check("lamps: a light that doesn't reach a spot (all of them, by day) costs next to nothing there", () => {
  m.installSoftShadows(); m.installSoftShadows();
  const src = m.THREE.ShaderChunk.lights_fragment_begin, spot = src.slice(src.indexOf("NUM_SPOT_LIGHTS"), src.indexOf("NUM_DIR_LIGHTS"));
  assert.equal(spot.match(/if \( directLight\.visible \) RE_Direct\(/g)?.length, 1);
  assert.equal(src.match(/if \( directLight\.visible \) RE_Direct\(/g).length, 1); // the sun is left alone
});
check("lamps: moving to another lamp fades, never jumps at full brightness", () => {
  const l = new m.LampLights(), spots = [[0, 0], [60, 0]];
  l.set(spots, true, false); for (let i = 0; i < 60; i++) l.update(0, 0, 0.05);
  const on = () => { const out = []; l.group.traverse((o) => { if (o.isLight) out.push([o.position.x, o.intensity]); }); return out; };
  const full = Math.max(...on().map((v) => v[1]));
  assert.ok(full > 0);
  let last = on();
  for (let i = 0; i < 80; i++) { l.update(60, 0, 0.05); const now = on(); now.forEach(([x, v], k) => { if (Math.abs(x - last[k][0]) > 0.01) assert.ok(last[k][1] < full * 0.1 && v < full * 0.2, "jumped while lit"); }); last = now; }
});
check("at night signs, lamps and windows glow; by day they don't", () => {
  const { mats } = slowMats(), tex = new m.THREE.Texture(), s = mats.sign(tex), glass = mats.glass(), late = new m.THREE.Texture();
  mats.setNight(true);
  assert.ok(s.emissiveIntensity > 0.2 && s.emissiveMap === tex && glass.emissiveIntensity > 0.3 && glass.emissiveMap);
  assert.ok(mats.sign(late).emissiveIntensity > 0.2); // made after dark
  mats.setNight(false);
  assert.equal(s.emissiveIntensity, 0); assert.equal(glass.emissiveIntensity, 0);
});

// ------------------------------------------------------------ grading, mirror, shadows
check("grade: moves smoothly through the day, warm at the ends, cool at night, blacks never lifted to grey", () => {
  let last = null;
  for (let h = 0; h <= 24; h += 0.05) {
    const g = m.gradeFor(h), v = [...g.shadows, ...g.highlights, g.saturation, g.contrast];
    assert.ok(v.every(Number.isFinite) && g.shadows.every((c) => Math.abs(c) < 0.04) && g.saturation > 0.8 && g.saturation < 1.35);
    if (last) v.forEach((c, i) => assert.ok(Math.abs(c - last[i]) < 0.03, `jump at ${h}`));
    last = v;
  }
  const warm = (h) => m.gradeFor(h).highlights[0] - m.gradeFor(h).highlights[2];
  assert.ok(warm(17.6) > warm(12) + 0.02 && warm(23) < warm(12));
  assert.deepEqual(m.gradeFor(0), m.gradeFor(24));
});
check("mirror: only for water in view, from above it, at the best quality", () => {
  assert.equal(m.effectPlan(day).mirror, true);
  assert.equal(m.effectPlan({ ...day, quality: 1 }).mirror, false);
  assert.equal(m.effectPlan({ ...day, indoors: true }).mirror, false);
  const cam = new m.THREE.PerspectiveCamera(50, 1.6, 0.2, 900); cam.position.set(0, 3, 10); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  const bodies = m.waterBodies([{ k: "water", p: box(-5, -5, 5, 5) }], { lanterns: [] }), far = m.waterBodies([{ k: "water", p: box(-5, 400, 5, 410) }], { lanterns: [] });
  assert.equal(m.mirrorFor(bodies, cam, 90).level, bodies[0].level);
  assert.equal(m.mirrorFor(far, cam, 90), null);
  assert.equal(m.mirrorFor([], cam, 90), null);
  assert.ok(m.mirrorFor(bodies, cam, 90).share === 1 && m.mirrorFor(bodies, cam, 6.5).share < 0.8 && m.mirrorFor(bodies, cam, 5) === null); // fades in, doesn't pop
  assert.ok(m.MIRROR_REACH >= 15 && m.MIRROR_REACH <= 26); // further off a second picture of the world can't be told from the sky
  cam.position.y = -5; cam.updateMatrixWorld();
  assert.equal(m.mirrorFor(bodies, cam, 90), null);
});
check("mirror: leaves out buildings too far off to matter, keeps the bank across the water", () => {
  const at = (x) => ({ group: {}, box: new m.THREE.Box3(new m.THREE.Vector3(x, 0, 0), new m.THREE.Vector3(x + 5, 3, 5)) }), list = [at(2), at(35), at(80)];
  assert.deepEqual(m.unmirrored(list, new m.THREE.Vector3(0, 2, 0)), [list[2].group]);
});
check("mirror: sees the world upside down from under the water, and leaves the renderer as it found it", () => {
  const cam = new m.THREE.PerspectiveCamera(50, 1.6, 0.2, 900); cam.position.set(2, 3, 10); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  const mir = new m.WaterMirror(), out = m.reflectedCamera(cam, -0.2, new m.THREE.PerspectiveCamera());
  const p = new m.THREE.Vector3().setFromMatrixPosition(out.matrixWorld);
  assert.ok(Math.abs(p.y + 3.4) < 1e-6 && Math.abs(p.x - 2) < 1e-6);
  // a point on the water lands on the same spot of both pictures
  const w = new m.THREE.Vector3(1, -0.2, 2), a = w.clone().project(cam), b = w.clone().applyMatrix4(out.matrixWorldInverse).applyMatrix4(out.projectionMatrix);
  assert.ok(Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y + b.y) < 1e-4, `${a.x},${a.y} ${b.x},${b.y}`);
  const hidden = new m.THREE.Object3D(), gone = new m.THREE.Object3D(); gone.visible = false;
  for (const failAt of [0, 1]) {
    const r = Object.assign(stub(), { failAt, clear() {}, getRenderTarget() { return this.target; }, drawn: 0 });
    const go = () => mir.render(r, new m.THREE.Scene(), cam, -0.2, [hidden, gone]);
    if (failAt) assert.throws(go, /lost/); else go();
    assert.ok(r.target === null && r.shadowMap.autoUpdate && hidden.visible && !gone.visible);
  }
  mir.dispose(); mir.dispose();
});
check("shadows and the water's mirror take turns, and neither is ever shown before it has been drawn", () => {
  const seen = [];
  for (let i = 0; i < 6; i++) seen.push(m.turns(i, { shadowReady: true, mirrorReady: true }));
  for (const t of seen) assert.ok(t.shadow !== t.mirror);
  assert.equal(seen.filter((t) => t.shadow).length, 3);
  for (let i = 0; i < 2; i++) { assert.equal(m.turns(i, { shadowReady: false, mirrorReady: true }).shadow, true); assert.equal(m.turns(i, { shadowReady: true, mirrorReady: false }).mirror, true); }
});
check("mirror: a shadow map that is due is still drawn, by the main picture and not the mirror", () => {
  const cam = new m.THREE.PerspectiveCamera(50, 1.6, 0.2, 900); cam.position.set(0, 3, 9); cam.updateMatrixWorld();
  let during; const r = Object.assign(stub(), { render() { during = this.shadowMap.needsUpdate; } });
  r.shadowMap = { autoUpdate: false, needsUpdate: true };
  const mir = new m.WaterMirror(); mir.render(r, new m.THREE.Scene(), cam, -0.2, []);
  assert.equal(during, false); assert.equal(r.shadowMap.needsUpdate, true); assert.equal(r.shadowMap.autoUpdate, false);
  assert.equal(mir.ready(-0.2), true); assert.equal(mir.ready(-0.6), false);
  mir.off(); assert.equal(mir.ready(-0.2), false);
});
/** World3D without a graphics card: just enough of it to follow its decisions. */
const world = (over) => Object.assign(Object.create(m.World3D.prototype), {
  quality: 2, hdr: true, indoors: false, night: false, pitchOverride: null, plan: m.effectPlan({ quality: 0, indoors: true, night: false }), planned: null, data: null, people: new Map(), shownAll: [], ghosted: new Set(),
  mats: { setDetail() {} }, world: { lamps: [[0, 0]], group: new m.THREE.Group(), dispose() {} }, scene: new m.THREE.Scene(), film: { release() {} }, clouds: {}, grass: null, lamps: new m.LampLights(), mirror: new m.WaterMirror(), sun: new m.THREE.DirectionalLight(), renderer: { capabilities: { maxTextureSize: 4096 } }, ...over });
check("dusk and dawn reach the lamps at every quality, and never change which shaders are needed", () => {
  for (const quality of [0, 1, 2]) for (const hdr of [true, false]) for (const first of [false, true]) {
    const w = world({ quality, hdr, night: first }), seen = [];
    for (const night of [first, !first, first]) {
      w.night = night; w.replan(); for (let i = 0; i < 20; i++) w.lamps.update(0, 0, 0.1);
      const on = []; w.lamps.group.traverseVisible((o) => { if (o.isLight) on.push(o); });
      seen.push([on.length, on.filter((o) => o.castShadow).length].join());
      assert.equal(on.some((o) => o.intensity > 1), night && quality > 0 && hdr, `quality ${quality} hdr ${hdr} night ${night}`);
    }
    assert.equal(new Set(seen).size, 1);
    if (quality === 0 || !hdr) assert.equal(seen[0], "0,0"); // slow machines are spared them altogether
  }
});
check("leaving a place takes its reflection along", () => {
  const w = world(); m.mirrorUniforms.uMirrorAt.value = -0.14;
  w.unload();
  assert.equal(w.mirror.ready(-0.14), false);
});
check("a see-through building glows like the solid one, whenever it was first seen through", () => {
  const { mats } = slowMats(), glass = mats.glass(), ghost = mats.ghost(glass);
  mats.setNight(true); assert.ok(ghost.emissiveIntensity > 0 && ghost.emissiveIntensity === glass.emissiveIntensity);
  mats.setNight(false); assert.equal(ghost.emissiveIntensity, 0);
});
check("mirror: leaves aren't thinned out as if the reflection stood where the player's camera is", () => {
  let during; const r = Object.assign(stub(), { render() { during = m.viewOfSelf.value.length(); } }), cam = new m.THREE.PerspectiveCamera(); cam.position.y = 3; cam.updateMatrixWorld();
  m.viewOfSelf.value.set(1, -2, -8); const before = m.viewOfSelf.value.clone();
  new m.WaterMirror().render(r, new m.THREE.Scene(), cam, -0.2, []);
  assert.ok(during > 0 && during < 0.1); assert.ok(m.viewOfSelf.value.equals(before));
});
const camAt = (x, y, z, tx, ty, tz) => { const c = new m.THREE.PerspectiveCamera(50, 1.6, 0.2, 900); c.position.set(x, y, z); c.lookAt(tx, ty, tz); c.updateMatrixWorld(); return c; };
const waterOf = (ring, level = -0.14) => ({ ring, level, depth: 1, flow: [0, 0], steps: false });
check("mirror: goes by the water itself, not the box round it", () => {
  // a river bent like an L; the camera stands in the empty corner of its box
  const bent = [waterOf([[0, 0], [60, 0], [60, 6], [6, 6], [6, 60], [0, 60]])];
  assert.equal(m.mirrorFor(bent, camAt(40, 3, 40, 60, 0, 60), 24), null); // looking away from both arms
  assert.equal(m.mirrorFor(bent, camAt(40, 3, 40, 40, 0, 0), 24), null); // in view, but 34 off
  const near = m.mirrorFor(bent, camAt(30, 3, 20, 30, 0, 0), 24);
  assert.ok(near && near.share > 0.9);
  // the near arm is behind the camera: only the far one, out of reach, can be seen
  assert.equal(m.mirrorFor(bent, camAt(12, 3, 40, 60, 0, 4), 24), null);
  assert.equal(m.mirrorFor(bent, camAt(3, 3, 30, 3, 0, 20), 24).share, 1); // standing over it
  assert.equal(m.mirrorFor([waterOf([[0, 0], [1, 1]])], camAt(0, 3, 5, 0, 0, 0), 24), null); // no area at all
});
check("mirror: how far off the water is counts from the eye to the nearest part in view", () => {
  const share = (d) => Math.min(1, (24 - d) / 7), near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.02, `${why}: ${a} not ${b}`);
  const big = [waterOf([[-200, -200], [200, -200], [200, 200], [-200, 200]], 0)];
  // level view from 6 up: the lower edge of the picture (25 degrees down) meets the water first
  const y = 6, low = y / Math.tan(25 * Math.PI / 180);
  const ahead = m.mirrorFor(big, camAt(0, y, 0, 0, y, -10), 24);
  near(ahead.share, share(Math.hypot(low, y)), "under the eye, but out of the picture");
  const high = 9, far = m.mirrorFor(big, camAt(0, high, 0, 0, high, -10), 24);
  near(far.share, share(Math.hypot(high / Math.tan(25 * Math.PI / 180), high)), "nearest part in view"); assert.ok(far.share < 0.5);
  // looking steeply down from high up, the water right under the eye is in view: only the height counts
  near(m.mirrorFor(big, camAt(70, 20, 0, 70, 0, -6), 24).share, share(20), "straight below");
});
check("a new place's water never shows the last place's shadows", () => {
  for (const tick of [0, 1]) {
    const drawn = [], bodies = [waterOf([[-5, -5], [5, -5], [5, 5], [-5, 5]])], sun = new m.THREE.DirectionalLight(); sun.shadow.map = { dispose() {} };
    const renderer = Object.assign(stub(), { render() { drawn.push(1); } });
    const w = world({ renderer, sun, camera: camAt(0, 3, 10, 0, 0, 0), tick, shadowsStale: true, plan: m.effectPlan({ quality: 2, indoors: false, night: false }) });
    w.world.water = { bodies, unseen: [] }; w.world.buildings = [];
    w.mirror.off(); // (as leaving the last place does)
    w.reflect(1 / 60); assert.equal(drawn.length, 0, `tick ${tick}`); assert.equal(renderer.shadowMap.needsUpdate, true);
    w.reflect(1 / 60); assert.equal(drawn.length, 1, `tick ${tick}`);
    // shadows redone in the same place: the picture there is stays up
    w.shadowsStale = true; w.reflect(1 / 60); assert.equal(w.mirror.ready(-0.14), true);
  }
});
const quadAt = (x0, z0, x1, z1, turn = 0) => { const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, c = Math.cos(turn), n = Math.sin(turn); const r = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => [cx + (x - cx) * c - (z - cz) * n, cz + (x - cx) * n + (z - cz) * c]); return [...r, r[0]]; };
check("cut-outs: the props drawn from their 2D picture, in every place", () => {
  const drawn = (id) => [...new Set(JSON.parse(readFileSync(path.join(root, `apps/web/public/campus/scenes/${id}.json`), "utf8")).props.filter(m.isCutout).map((p) => p.k))].sort();
  assert.deepEqual(drawn("gec-bilaspur-campus"), []); // all of it is modelled: nothing to wait for
  assert.deepEqual(drawn("arpa-riverfront"), ["auto", "led-screen", "shikhara-small"]);
  assert.deepEqual(drawn("bilaspur-junction"), ["auto", "ticket-booth"]);
  assert.deepEqual(drawn("magneto-mall"), ["auto"]);
  assert.deepEqual(drawn("ratanpur-mahamaya"), ["auto", "shikhara", "shikhara-small"]);
  assert.ok(drawn("kanan-pendari-zoo").includes("hippo") && !drawn("kanan-pendari-zoo").includes("tree-a"));
  assert.equal(m.isCutout({ k: "something-new" }), true);
  assert.equal(m.isCutout({ k: "something-new", t: "A SIGN" }), false);
});
check("sheet roof: a ridge along the longer side, every face looking up or out, right down to narrow sheds", () => {
  for (const [w, d, turn] of [[6, 1.5, 0], [1.5, 8, 0], [6, 1.5, 1.05], [19, 5, -0.05], [3, 3, 0]]) for (const back of [false, true]) {
    let ring = m.openRing(quadAt(10, 10, 10 + w, 10 + d, turn)); if (back) ring = ring.slice().reverse();
    const sheets = new m.MeshBuilder(), under = new m.MeshBuilder();
    assert.equal(m.sheetRoof(sheets, under, ring, 1.3, 0.2), true);
    const g = sheets.build(), p = g.attributes.position; let top = -9, low = 9, up = 0;
    for (let i = 0; i < p.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new m.THREE.Vector3().fromBufferAttribute(p, i + k)), n = b.clone().sub(a).cross(c.clone().sub(a));
      assert.ok(n.lengthSq() > 0 && Number.isFinite(n.x)); if (n.y > 1e-6) up++; assert.ok(n.y > -1e-6 && (n.y > 1e-6 || n.x * (a.x - 10 - w / 2) + n.z * (a.z - 10 - d / 2) > 0), 'a face looks down or inwards');
      assert.ok(n.normalize().dot(new m.THREE.Vector3().fromBufferAttribute(g.attributes.normal, i)) > 0.99);
      for (const v of [a, b, c]) { top = Math.max(top, v.y); low = Math.min(low, v.y); }
    }
    assert.ok(up > 0 && low > 1.2 && top > 1.35 && top < 1.3 + 1.2, `${low} ${top}`);
  }
  assert.equal(m.sheetRoof(new m.MeshBuilder(), new m.MeshBuilder(), [[0, 0], [4, 0], [2, 3]], 1, 0.1), false); // not four-sided
  assert.equal(m.sheetRoof(new m.MeshBuilder(), new m.MeshBuilder(), [[0, 0], [4, 0], [4, 0.1], [0, 0.1]], 1, 0.1), false); // no width
});
check("shelter: a blue sheet roof on posts, open at the sides, with nothing parked under it", () => {
  const { mats } = slowMats(), f = { k: "building", sub: "shelter", style: "e", floors: 1, p: quadAt(10, 10, 16.3, 11.7, 0.04) };
  const s = m.buildShelter(f, mats); assert.ok(s && !s.bikes);
  assert.ok(s.box.min.y >= -0.01 && s.box.max.y > 1.3 && s.box.max.y < 2.6);
  // open: a line across it at waist height mostly hits nothing
  s.group.updateMatrixWorld(true); let hits = 0;
  for (let i = 0; i < 20; i++) { const ray = new m.THREE.Raycaster(new m.THREE.Vector3(10.3 + i * 0.29, 0.6, 5), new m.THREE.Vector3(0, 0, 1)); hits += ray.intersectObject(s.group, true).length > 0; }
  assert.ok(hits < 6, `${hits} of 20 blocked`);
  const down = new m.THREE.Raycaster(new m.THREE.Vector3(13, 9, 10.8), new m.THREE.Vector3(0, -1, 0)).intersectObject(s.group, true); assert.ok(down.length && down[0].point.y > 1.2);
  const c = new m.THREE.Color(down[0].object.material.color.getHex()); assert.ok(c.b > c.r * 1.4);
  assert.equal(m.buildShelter({ ...f, p: [[0, 0], [1, 1]] }, mats), null);
  // a crooked outline still gets a roof
  assert.ok(m.buildShelter({ ...f, p: [[0, 0], [5, 0], [6, 1], [5, 2], [0, 2], [0, 0]] }, mats));
});
check("blue sheet roofs on closed buildings too; the others keep theirs", () => {
  const { mats } = slowMats(), of = (style) => m.buildBuilding({ k: "building", style, floors: 1, p: quadAt(0, 0, 18, 5) }, mats, undefined);
  const top = (b) => { b.group.updateMatrixWorld(true); return new m.THREE.Raycaster(new m.THREE.Vector3(9, 20, 1.2), new m.THREE.Vector3(0, -1, 0)).intersectObject(b.group, true)[0].object.material.color; };
  const e = top(of("e")), d = top(of("d")); assert.ok(e.b > e.r * 1.4); assert.ok(d.b < d.r * 1.2);
});
check("signs read the right way round from both sides", () => {
  const g = m.signBoard(4, 1), p = g.attributes.position, uv = g.attributes.uv, n = g.attributes.normal, ix = g.index, v = (i) => new m.THREE.Vector3().fromBufferAttribute(p, i), facing = new Set();
  for (let t = 0; t < ix.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => ix.getX(t + k)), z = v(b).sub(v(a)).cross(v(c).sub(v(a))).z;
    facing.add(Math.sign(z)); assert.equal(Math.sign(n.getZ(a)), Math.sign(z));
    for (const i of [a, b, c]) assert.ok(Math.abs(uv.getX(i) - (p.getX(i) * Math.sign(z) / 4 + 0.5)) < 1e-6 && Math.abs(uv.getY(i) - (p.getY(i) + 0.5)) < 1e-6);
  }
  assert.equal(facing.size, 2);
  const { mats } = slowMats(); assert.equal(mats.sign(new m.THREE.Texture()).side, m.THREE.FrontSide); // or the two faces would fight
});
check("mirror: at a weir one level fades out before the other fades in", () => {
  const mir = new m.WaterMirror(), dt = 1 / 60, up = { level: -0.12, share: 1 }, down = { level: -0.62, share: 1 };
  assert.deepEqual({ ...mir.follow(up, dt) }, up); // coming into view: at once
  let last = { ...up }, levels = [];
  for (let i = 0; i < 90; i++) {
    const now = { ...mir.follow(down, dt) };
    if (now.level === last.level) assert.ok(Math.abs(now.share - last.share) < 0.08); else { assert.ok(last.share < 0.08 && now.share < 0.08); levels.push(now.level); }
    last = now;
  }
  assert.deepEqual(levels, [-0.62]); assert.deepEqual(last, down);
  const half = { ...mir.follow(up, 0.1) }; assert.ok(half.level === -0.62 && half.share < 1 && half.share > 0);
  assert.ok(mir.follow(down, 0.05).share > half.share); // changed its mind: back up, no dip to nothing
  assert.equal(mir.follow(null, dt), null);
  assert.deepEqual({ ...mir.follow(up, dt) }, up); // nothing left over from before
  mir.follow(down, 0.1); mir.off(); assert.deepEqual({ ...mir.follow(down, dt) }, down);
});
check("a frame's reflection: never before there are shadows, its own turn after, freed when it isn't wanted", () => {
  const drawn = [], cam = camAt(0, 3, 10, 0, 0, 0), bodies = [waterOf([[-5, -5], [5, -5], [5, 5], [-5, 5]])];
  const renderer = Object.assign(stub(), { render() { drawn.push(1); }, capabilities: { maxTextureSize: 4096 } }), sun = new m.THREE.DirectionalLight(); sun.castShadow = true;
  const w = world({ renderer, sun, camera: cam, tick: 0, shadowsStale: true, plan: m.effectPlan({ quality: 2, indoors: false, night: false }) });
  w.world.water = { bodies, unseen: [] }; w.world.buildings = [];
  w.reflect(1 / 60);
  assert.equal(drawn.length, 0); assert.equal(renderer.shadowMap.needsUpdate, true); assert.equal(w.mirror.ready(-0.14), false);
  sun.shadow.map = { dispose() {} };
  w.reflect(1 / 60); assert.equal(drawn.length, 1); assert.equal(w.mirror.ready(-0.14), true); assert.equal(m.mirrorUniforms.uMirrorShare.value, 1);
  const before = drawn.length; for (let i = 0; i < 10; i++) w.reflect(1 / 60);
  assert.equal(drawn.length - before, 5);
  let freed = 0; m.mirrorUniforms.uMirror.value.renderTarget?.addEventListener("dispose", () => freed++);
  w.mirror.target.addEventListener("dispose", () => freed++);
  w.quality = 1; w.planned = null; w.replan(); assert.ok(freed > 0); assert.equal(w.mirror.ready(-0.14), false);
  w.world.water = null; w.reflect(1 / 60); // a place without water
  w.world = null; w.reflect(1 / 60);
});
check("sky light: everything in the surroundings is near enough to be captured, and is made once", () => {
  const { THREE } = m, s = new m.Surroundings(), sun = new THREE.Vector3(0.3, 0.8, 0.2).normalize(), made = new Map();
  for (const state of [{ sun, night: false, indoors: false }, { sun, night: true, indoors: false }, { sun, night: false, indoors: true }]) for (const again of [0, 1]) {
    const sc = s.sceneFor(state), key = JSON.stringify(state); let n = 0;
    sc.updateMatrixWorld(true);
    sc.traverse((o) => { if (!o.isMesh) return; n++; const b = new THREE.Box3().setFromObject(o), far = Math.max(b.min.length(), b.max.length()); assert.ok(far < m.SURROUNDINGS_FAR, `${o.geometry.type} at ${far}`); });
    assert.ok(n >= 2);
    if (again) assert.equal(sc, made.get(key)); else made.set(key, sc);
  }
  s.dispose(); s.dispose();
});
check("sky light: redone when the sun has moved or night falls, not every time it is asked", () => {
  const V = m.THREE.Vector3, a = { sun: new V(0, 1, 0), night: false, indoors: false };
  assert.equal(m.skyChanged(null, a), true);
  assert.equal(m.skyChanged(a, { ...a, sun: new V(0.005, 1, 0).normalize() }), false);
  assert.equal(m.skyChanged(a, { ...a, sun: new V(0.2, 1, 0).normalize() }), true);
  assert.equal(m.skyChanged(a, { ...a, night: true }), true);
  assert.equal(m.skyChanged(a, { ...a, indoors: true }), true);
  assert.equal(m.skyChanged({ ...a, indoors: true }, { sun: new V(1, 0, 0), night: true, indoors: true }), false);
});

const GOLD = ["bc41ca3b9d34a5db", "1f9f076464b1db65", "aaffb7cd8c0c874f"];

// ------------------------------------------------------------ the college's own buildings (looks.ts)
const LOOK_NAMES = ["ledges", "porch", "grid", "worn", "balconies", "fins"];
const lookFacade = (look, over = {}) => m.buildFacade(ccw(box(0, 0, 18, 6)), [], { floors: 2, house: false, seed: 3, opening: { x0: 8, x1: 10, z0: 5.5, z1: 6.5 }, look, ...over });
const southOf = (b, z, y0 = -9, y1 = 99) => { let n = 0; for (let i = 0; i < b.pos.length; i += 3) if (b.pos[i + 2] > z && b.pos[i + 1] > y0 && b.pos[i + 1] < y1) n++; return n; };
const triangles = (group) => { let n = 0; group.traverse((o) => { if (o.isMesh) n += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; }); return n; };
const rayHits = (group, from, dir, far = 99) => { group.updateMatrixWorld(true); return new m.THREE.Raycaster(new m.THREE.Vector3(...from), new m.THREE.Vector3(...dir), 0, far).intersectObject(group, true); };
const hexOf = (hit) => hit.object.material.color;
const reddish = (c) => c.r > 0.2 && c.r > c.g * 2.2 && c.r > c.b * 2.2;

check("facade: every building without a look of its own is built exactly as before", () => {
  const r = ccw(box(0, 0, 12, 8)), hole = box(4, 3, 8, 5);
  const got = [{ floors: 2, house: false, seed: 3, opening: { x0: 5, x1: 7, z0: 7.5, z1: 8.5 } }, { floors: 1, house: true, seed: 8, opening: null }, { floors: 3, house: false, seed: 11, opening: null }].map((o) => {
    const f = m.buildFacade(r, [hole], o), h = createHash("sha256");
    for (const k of ["walls", "reveals", "trim", "frames", "glass", "dark", "pipes"]) for (const l of [f[k].pos, f[k].nor, f[k].uv]) h.update(k + l.map((v) => v.toFixed(3)).join());
    assert.ok(f.accent.empty);
    return h.digest("hex").slice(0, 16);
  });
  assert.deepEqual(got, GOLD);
  const plain = m.buildFacade(r, [], { floors: 2, house: false, seed: 3, opening: null }), odd = m.buildFacade(r, [], { floors: 2, house: false, seed: 3, opening: null, look: "no-such-look" });
  assert.deepEqual(odd.trim.pos, plain.trim.pos);
});
check("looks: each is sound, differs from the plain front, and leaves the doorway and the pavement free", () => {
  const plain = lookFacade(undefined);
  for (const look of LOOK_NAMES) for (const floors of [1, 2, 3]) {
    const f = lookFacade(look, { floors });
    for (const [name, b] of Object.entries(f)) {
      if (!b.pos) continue;
      sound(b, `${look} ${name}`);
      for (let i = 0; i < b.pos.length; i += 9) {
        const c = [0, 1, 2].map((k) => (b.pos[i + k] + b.pos[i + 3 + k] + b.pos[i + 6 + k]) / 3);
        assert.ok(!(c[0] > 8.02 && c[0] < 9.98 && c[1] < 1.45 && c[2] > 5.7), `${look}: ${name} in the doorway`);
      }
      for (let i = 0; i < b.pos.length; i += 3) { const [x, y, z] = b.pos.slice(i, i + 3), out = Math.max(-x, x - 18, -z, z - 6); assert.ok(out < (y < 1.2 ? 0.13 : 0.62), `${look}: ${name} sticks out ${out.toFixed(2)} at ${y.toFixed(2)}`); }
    }
    assert.ok(look === "worn" || floors !== 2 || JSON.stringify(f.trim.pos) !== JSON.stringify(plain.trim.pos), look);
    for (const ring of [box(0, 0, 0.6, 0.6), [[0, 0], [4, 0], [2, 3]]]) for (const b of Object.values(m.buildFacade(ccw(ring), [], { floors, house: false, seed: 1, opening: null, look }))) if (b.pos) sound(b, look);
  }
});
check("ledges: a pair of long ledges to every row of windows, but none across the plain wall by the entrance", () => {
  const f = lookFacade("ledges"), at = (y0, y1) => southOf(f.trim, 6.12, y0, y1);
  for (const fl of [0, 1]) { const sill = m.PLINTH + fl * m.STOREY + 0.42; assert.ok(at(sill - 0.2, sill - 0.02) > 0, `below row ${fl}`); assert.ok(at(sill + 0.6, sill + 0.85) > 0, `above row ${fl}`); }
  const g = lookFacade("ledges", { plain: { x0: 12, x1: 18, z0: 5.5, z1: 6.5 } });
  for (let i = 0; i < g.trim.pos.length; i += 3) assert.ok(!(g.trim.pos[i] > 12.05 && g.trim.pos[i] < 17.9 && g.trim.pos[i + 2] > 6.12 && g.trim.pos[i + 1] > 0.3), "a ledge on the plain wall");
  const front = g.openings.filter((o) => o.nz > 0.9 && o.x > 12);
  assert.ok(front.length && front.every((o) => o.y > 1.3), "windows upstairs only");
});
check("grid: deep concrete cells over the garden side and a chequered west wall, instead of windows", () => {
  const f = lookFacade("grid", { floors: 3 });
  assert.equal(f.openings.filter((o) => o.nz > 0.9).length, 0);
  assert.equal(f.openings.filter((o) => o.nx < -0.9).length, 0);
  assert.ok(f.openings.some((o) => o.nz < -0.9), "the back keeps its windows");
  assert.ok(southOf(f.walls, 6.25, 1.6) > 200);
  const red = area(f.accent, (a, b, c, n) => n[0] < -0.99 && Math.abs(a.x) < 0.02), wall = 6 * (3 * m.STOREY);
  assert.ok(red > wall * 0.35 && red < wall * 0.62, `${red} of ${wall}`);
  assert.ok(f.walls.pos.length / 9 < 6000);
});
const site = (over) => ({ k: "building", n: "X", style: "d", floors: 2, p: [...box(0, 0, 18, 6), [0, 0]], ...over });
check("porch: a wide red porch over the door one can walk under, and a domed tower on the roof behind it", () => {
  const { mats } = slowMats(), door = { n: "X", x: 8, y: 4 };
  const b = m.buildBuilding(site({ look: "porch" }), mats, door), plain = m.buildBuilding(site({}), mats, door);
  assert.ok(b.box.max.y > plain.box.max.y + 0.5);
  assert.ok(reddish(hexOf(rayHits(b.group, [6.5, 1.75, 20], [0, 0, -1])[0])), "red fascia");
  for (const x of [6.2, 9, 11.8]) { const h = rayHits(b.group, [x, 0.8, 20], [0, 0, -1])[0]; assert.ok(h.point.z < 6.2, `something stands before the wall at ${x}`); }
  assert.ok(rayHits(b.group, [6, 9, 7.5], [0, -1, 0])[0]?.point.y > 1.4 && rayHits(b.group, [12, 9, 7.5], [0, -1, 0])[0]?.point.y > 1.4);
  assert.ok(m.buildBuilding(site({ look: "porch", p: [...box(6, 0, 12, 1.5), [6, 0]] }), mats, { n: "X", x: 8, y: -0.5 }).box.min.z > -1, "a tower no deeper than its building");
  assert.ok(m.buildBuilding(site({ look: "porch" }), mats, undefined));
});
check("front: a tall glass entrance on the west wall with its Hindi board, open below, only where one is asked for", () => {
  const { mats } = slowMats(), door = { n: "X", x: 8, y: 4 };
  const b = m.buildBuilding(site({ look: "ledges", front: [-1, 2] }), mats, door), without = m.buildBuilding(site({ look: "ledges" }), mats, door);
  assert.ok(b.box.min.x < -0.8 && without.box.min.x > -0.6);
  assert.ok(b.box.max.y >= without.box.max.y - 0.01);
  const boards = []; b.group.traverse((o) => { if (o.isMesh && o.userData.text) boards.push(o.userData.text); });
  assert.ok(boards.some((t) => /[\u0900-\u097f]/.test(t)));
  for (const z of [2.4, 3, 3.6]) assert.ok(rayHits(b.group, [-6, 0.8, z], [1, 0, 0])[0].point.x > -0.4, `the way in is blocked at ${z}`);
  assert.ok(rayHits(b.group, [-6, 1.5, 3], [1, 0, 0])[0].point.x < -0.6, "no porch");
  for (const z of [1.76, 4.24]) assert.ok(reddish(hexOf(rayHits(b.group, [-6, 0.8, z], [1, 0, 0])[0])), "a red frame");
  // a front the wall isn't at: left out rather than hung in the air
  assert.ok(m.buildBuilding(site({ look: "ledges", front: [-9, 2] }), mats, door).box.min.x > -0.6);
  assert.ok(m.buildBuilding(site({ look: "ledges", front: [-1, 40] }), mats, door).box.max.z < 9);
});
check("porch: before a door set back between two wings it stands clear of them, its painted wall in sight", () => {
  const { mats } = slowMats(), p = [[0, 0], [18, 0], [18, 6], [11, 6], [11, 5], [7, 5], [7, 6], [0, 6], [0, 0]];
  const b = m.buildBuilding(site({ look: "porch", p }), mats, { n: "X", x: 8, y: 3 });
  const teal = (c) => c.b > c.r * 1.8 && c.g > c.r * 1.5;
  for (const x of [6.4, 7.5, 10.5, 11.6]) { const h = rayHits(b.group, [x, 0.9, 7.6], [0, 0, -1])[0]; assert.ok(teal(hexOf(h)), `no painted wall at ${x}`); }
  for (const x of [6, 12]) assert.ok(reddish(hexOf(rayHits(b.group, [x, 0.8, 7], [0, 0, -1])[0])), "a back post is inside the wall");
  assert.ok(rayHits(b.group, [9, 9, 6.9], [0, -1, 0])[0]?.point.y > 1.4);
});
check("porch: on the real CS/IT Block no post stands in the road, and no pilaster shows through the painted wall", () => {
  const { mats } = slowMats(), s = scene("gec-bilaspur-campus"), f = s.features.find((x) => x.n === "CS/IT Block"), door = s.doors.find((d) => d.n === f.n), b = m.buildBuilding(f, mats, door);
  const away = (x, z) => Math.min(...s.features.filter((q) => q.k === "road").flatMap((q) => q.p.slice(1).map((e, i) => { const a = q.p[i], dx = e[0] - a[0], dz = e[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) - q.w / 2; })));
  let posts = 0; b.group.updateMatrixWorld(true);
  b.group.traverse((o) => { if (!o.isMesh || !reddish(o.material.color ?? { r: 0 })) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.1 && p.getZ(i) > 119.3 && Math.abs(p.getX(i) - door.x - 1) < 3.6) { posts++; assert.ok(away(p.getX(i), p.getZ(i)) > 0, `${p.getX(i)},${p.getZ(i)}`); } });
  assert.ok(posts > 0);
  const wall = m.buildFacade(ccw(box(0, 0, 18, 6)), [], { floors: 2, house: false, seed: 3, opening: { x0: 8, x1: 10, z0: 5.5, z1: 6.5 }, look: "porch", plain: { x0: 5, x1: 13, z0: 5.4, z1: 6.3 } }).walls.pos;
  for (let i = 0; i < wall.length; i += 3) assert.ok(!(wall[i] > 5.1 && wall[i] < 12.9 && wall[i + 2] > 6.05 && wall[i + 1] < 1.5), `a pilaster at ${wall[i]}`);
});
check("passers-by: they know the college gate's walls and open leaves", () => {
  const road = (p) => blank({ width: 60, height: 60, spawn: [30, 30], features: [{ k: "road", w: 3, p }] }), on = (s) => m.planWalkers(s, 8).flatMap((w) => w.path);
  const gate = { x0: 28.5, x1: 33.5, z: 40.5, left: 4, right: 4 }, prop = { k: "gate-arch", x: 28, y: 37, w: 1, h: 1, img: "", gate };
  const taken = (p) => p.some(([x, y]) => { const tx = Math.floor(x + 0.5), ty = Math.floor(y + 0.5); return (ty === 40 && ((tx >= 24 && tx <= 28) || (tx >= 33 && tx <= 37))) || ((tx === 28 || tx === 33) && (ty === 38 || ty === 39)); });
  for (const p of [[[26.5, 5], [26.5, 55]], [[30.5, 5], [30.5, 55]], [[35.5, 5], [35.5, 55]]]) { // walls and leaves lie on the pavements of these
    const free = road(p); assert.ok(taken(on(free)), "the case tests nothing");
    const s = { ...road(p), props: [prop] }; assert.ok(on(s).length && !taken(on(s)));
  }
});
// ------------------------------------------------------------------ the corridor inside
globalThis.document.createElementNS ??= () => ({ addEventListener() {}, removeEventListener() {} });
const room = (els, w = 30, h = 12) => { const { mats } = slowMats(); return m.buildInterior(w, h, [["floor-stone-30x12", 0, 0, 30, 12, "floor"], ["in-wall-back-30x2", 0, 0, 30, 2, "wall"], ...els].map(([kind, x, y, ew, eh, layer, label], i) => ({ id: `${i}`, kind, img: `/campus/${kind}.png`, x, y, w: ew, h: eh, layer, ...(label ? { label } : {}) })), mats); };
const down = (g, x, z, from = 6) => rayHits(g, [x, from, z], [0, -1, 0]);
const pictured = (r) => { const out = []; r.group.traverse((o) => { if (o.isMesh && o.geometry.type === "PlaneGeometry") out.push(o); }); return out; };
check("corridor: open to the sky over the courtyard, under a ceiling everywhere else", () => {
  const plain = room([]), veranda = room([["floor-court-16x4", 14, 7, 16, 4, "floor"]]);
  assert.ok(!plain.open && veranda.open);
  const above = (r, x, z) => rayHits(r.group, [x, 1, z], [0, 1, 0]).length;
  assert.ok(above(plain, 20, 9) && above(plain, 5, 9));
  assert.ok(above(veranda, 20, 4) && above(veranda, 5, 9) && !above(veranda, 20.3, 9.3), "sky over the court only");
  assert.ok(rayHits(veranda.group, [20, 1, 6.5], [0, 1, 0])[0].point.y < rayHits(plain.group, [20, 1, 6.5], [0, 1, 0])[0].point.y - 0.2, "a beam along its edge");
  veranda.group.updateMatrixWorld(true);
  const v = new m.THREE.Vector3();
  veranda.group.traverse((o) => { if (!o.isMesh) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); assert.ok(!(v.y > 2 && v.x > 14.3 && v.x < 29 && v.z > 7.3 && v.z < 11), `something hangs in the sky at ${v.x},${v.y},${v.z}`); } });
  const stone = down(veranda.group, 5.3, 9.3).at(-1).point.y, court = down(veranda.group, 20.3, 9.3)[0].point.y;
  assert.ok(court > stone + 0.004 && court < 0.04, `${stone} ${court}`); // no flicker between the two floors, no step
});
check("corridor: each door is a door, with the name of where it leads on its board", () => {
  const els = (label) => [["room-door", 15, 0, 2, 2, "topObjects"], ["sign-civil-dept", 15, 0, 3, 1, "topObjects"], ["door-in", 15, 2, 1, 1, "floor", label], ["door-in", 16, 2, 1, 1, "floor", label]];
  const r = room(els("Civil Dept"));
  const face = rayHits(r.group, [16.2, 0.7, 5], [0, 0, -1])[0];
  assert.ok(face && face.point.z > 2 && face.point.z < 2.2, "a door on the wall");
  const boards = pictured(r).filter((o) => o.position.y > 1.5);
  assert.equal(boards.length, 1, "one board: its picture from the 2D map isn't hung as well");
  assert.ok(Math.abs(boards[0].position.x - 16) < 0.01 && boards[0].position.y < 2.4);
  assert.ok(boards[0].material.map && boards[0].material.map !== room(els("Mining Dept")).group.children.find((o) => o.position.y > 1.5 && o.geometry.type === "PlaneGeometry").material.map);
  assert.equal(pictured(room(els())).filter((o) => o.position.y > 1.5).length, 1, "a map that doesn't say where it leads keeps the picture");
});
check("corridor: its furniture is modelled, not cut out, and pillars stay on their own tile", () => {
  for (const [kind, w, h, layer] of [["pillar-red", 1, 2, "objects"], ["palm-pot", 1, 2, "objects"], ["model-case", 2, 1, "objects"], ["steel-bench", 2, 1, "objects"], ["extinguisher", 1, 1, "topObjects"], ["jali", 2, 2, "topObjects"], ["corridor-line-20x1", 20, 1, "floor"]]) {
    const y = layer === "topObjects" ? 0 : 5, r = room([[kind, 5, y, w, h, layer]]);
    assert.equal(pictured(r).length, 0, kind);
    const bare = room([]), count = (q) => { let n = 0; q.group.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count; }); return n; };
    assert.ok(count(r) > count(bare), kind);
  }
  assert.equal(pictured(room([["emblem-wall", 5, 0, 3, 2, "topObjects"]])).length, 1);
  const r = room([["pillar-red", 5, 5, 1, 2, "objects"]]);
  assert.ok(rayHits(r.group, [5.5, 1, 9], [0, 0, -1])[0].point.z > 6 && rayHits(r.group, [5.5, 1, 9], [0, 0, -1])[0].point.z <= 7);
  assert.ok(rayHits(r.group, [5.5, 2.4, 9], [0, 0, -1])[0].point.z > 6, "up to the ceiling");
  for (const x of [4.95, 6.05]) assert.ok(rayHits(r.group, [x, 1, 9], [0, 0, -1])[0].point.z < 3);
});
check("corridor: a pillar between you and the camera can fade, each by itself", () => {
  const r = room([["pillar-red", 5, 5, 1, 2, "objects"], ["pillar-red", 10, 5, 1, 2, "objects"]]);
  assert.equal(r.buildings.length, 2);
  for (const [i, x] of [[0, 5.5], [1, 10.5]]) {
    const b = r.buildings[i]; assert.ok(b.box.containsPoint(new m.THREE.Vector3(x, 1, 6.5)) && b.box.max.x - b.box.min.x < 0.6);
    assert.equal(b.group.parent, r.group); assert.ok(rayHits(b.group, [x, 1, 9], [0, 0, -1]).length);
  }
  assert.equal(room([]).buildings.length, 0);
});
check("corridor: the sky over the courtyard is the time of day's, and stays outside other rooms", () => {
  const { mats } = slowMats(), was = globalThis.location;
  const enter = (hour, els) => {
    globalThis.location = { search: `?hour=${hour}` };
    const w = world({ mats, scene: new m.THREE.Scene(), hemi: new m.THREE.HemisphereLight(), unload() {}, mountShown() {}, setIndoors(on) { this.indoors = on; this.scene.background = new m.THREE.Color(0x0c0d10); this.hemi.intensity = 1.5; } });
    w.loadInterior(30, 12, els.map(([kind, x, y, ew, eh, layer], i) => ({ id: `${i}`, kind, img: "", x, y, w: ew, h: eh, layer })));
    return w;
  };
  const sum = (w) => w.scene.background.r + w.scene.background.g + w.scene.background.b, court = [["floor-court-16x4", 14, 7, 16, 4, "floor"]];
  try {
    const noon = enter(12, court), night = enter(22, court), closed = enter(12, []);
    assert.ok(sum(noon) > 1.2 && noon.hemi.intensity > 2, "daylight");
    assert.ok(sum(night) < 0.1 && night.hemi.intensity === 1.5, "night");
    assert.ok(sum(closed) < 0.1 && closed.hemi.intensity === 1.5, "a room without one");
    globalThis.location = { search: "?hour=22" }; noon.applyClock();
    assert.ok(sum(noon) < 0.1 && noon.hemi.intensity === 1.5, "it gets dark while you are in there");
    globalThis.location = { search: "?hour=12" }; closed.applyClock(); assert.ok(sum(closed) < 0.1);
  } finally { if (was) globalThis.location = was; else delete globalThis.location; }
});
check("corridor: whitewashed walls are lighter than a classroom's", () => {
  const wall = (kind) => { const { mats } = slowMats(), r = m.buildInterior(30, 12, [{ id: "w", kind, img: "", x: 0, y: 0, w: 30, h: 2, layer: "wall" }], mats); const c = rayHits(r.group, [5, 1.6, 6], [0, 0, -1])[0].object.material.color; return c.r + c.g + c.b; };
  assert.ok(wall("in-wall-back-white-30x2") > wall("in-wall-back-30x2") * 1.1);
});
check("corridor: the real one builds, every kind of thing in it has a model", () => {
  const map = maps.get("gec-bilaspur-campus"), a = map.map.areas.find((q) => q.id === "in-main-building"), els = new Map(map.elements.map((e) => [e.id, e])), names = new Map(map.map.areas.map((q) => [q.id, q.name]));
  const { mats } = slowMats(), placed = map.placements.filter((p) => p.area === a.id).map((p, i) => { const e = els.get(p.elementId); return { id: `${i}`, kind: e.id.replace(/^campus-/, ""), img: e.imageUrl, x: p.x, y: p.y, w: e.width, h: e.height, layer: e.layer, ...(p.toArea ? { label: names.get(p.toArea) } : {}) }; });
  const r = m.buildInterior(a.width, a.height, placed, mats); assert.ok(r.open);
  const doors = placed.filter((p) => p.kind === "room-door"); assert.equal(doors.length, 9);
  assert.equal(pictured(r).filter((o) => o.position.y > 1.5 && o.material.map?.isCanvasTexture && Math.abs(o.position.y - 1.8) < 0.15).length, 9);
});
check("grid: the grey tower at its end stands clear of the grid", () => {
  const { mats } = slowMats(), b = m.buildBuilding(site({ look: "grid", floors: 3 }), mats, { n: "X", x: 8, y: 4 });
  for (let y = 0.4; y < 4.8; y += 0.23) for (const x of [16.2, 16.7, 17.2]) { const c = hexOf(rayHits(b.group, [x, y, 20], [0, 0, -1])[0]); assert.ok(!reddish(c) && c.r < 0.6, `${x},${y}`); }
});
check("the scene: the college gate and the garden's fence and boards, and pillars as they were elsewhere", () => {
  const { mats } = slowMats(), build = (over) => { const w = m.buildWorld(blank({ width: 40, height: 40, ...over }), mats); w.group.updateMatrixWorld(true); return w; };
  const hit = (w, from, dir, far = 4) => new m.THREE.Raycaster(new m.THREE.Vector3(...from), new m.THREE.Vector3(...dir), 0, far).intersectObject(w.group, true).filter((h) => h.object.isMesh && !h.object.isInstancedMesh);
  const pillar = (x) => ({ k: "gate-pillar", x, y: 19, w: 1, h: 2, img: "" }), arch = { k: "gate-arch", x: 10, y: 17, w: 5, h: 2, img: "", t: "A" };
  const iron = build({ props: [pillar(10), pillar(14), { ...arch, gate: { x0: 10.5, x1: 14.5, z: 20.5, left: 2, right: 2 } }] });
  assert.ok(hit(iron, [10.5, 1, 24], [0, 0, -1]).length && hit(iron, [9, 0.6, 24], [0, 0, -1]).length, "pillar and wall");
  assert.ok(hit(iron, [12.5, 2.7, 24], [0, 0, -1]).length, "board"); assert.equal(hit(iron, [12.5, 1, 24], [0, 0, -1], 5).length, 0);
  const old = build({ props: [pillar(10), pillar(14), arch] });
  assert.ok(hit(old, [10.5, 1, 24], [0, 0, -1]).length, "pillars elsewhere"); assert.equal(hit(old, [9, 0.6, 24], [0, 0, -1]).length, 0);
  const lawn = (over) => build({ features: [{ k: "lawn", n: "G", p: [...box(8, 8, 24, 24), [8, 8]], ...over }] });
  const g = lawn({ gate: [24, 16], hedge: box(8, 8, 24, 24), t: "G" }), open = lawn({});
  assert.ok(hit(g, [15.03, 0.4, 5], [0, 0, 1], 5).length); assert.equal(hit(open, [15.03, 0.4, 5], [0, 0, 1], 5).length, 0);
  assert.equal(hit(lawn({ gate: [24, 16], hedge: box(8, 8, 24, 24) }), [27, 1.6, 16.3], [-1, 0, 0], 5).length, 0, "no name, no board");
  const tile = (over) => build({ props: [{ k: "hedge", x: 20, y: 20, w: 1, h: 1, img: "", ...over }] });
  assert.ok(hit(tile({}), [20.5, 3, 20.5], [0, -1, 0], 2.9).length && !hit(tile({ row: true }), [20.5, 3, 20.5], [0, -1, 0], 2.9).length, "a hedge drawn along its lawn isn't drawn again");
  assert.equal(hit(g, [27, 0.4, 16], [-1, 0, 0], 5).length, 0, "the garden gate is open");
  assert.ok(hit(g, [27, 1.6, 16.3], [-1, 0, 0], 5).length, "the board faces out");
  assert.equal(hit(g, [23.9, 1.6, 12], [0, 0, 1], 2.5).length, 0, "the board is along the fence");
});
check("the front pages look at the college gate where it is", () => {
  const src = ["Campus3D", "CampusMap"].map((f) => readFileSync(path.join(root, `apps/web/components/campus/${f}.tsx`), "utf8")).join(""), pair = (name) => new RegExp(`${name}: \\[number, number\\] = \\[(\\d+), (\\d+)\\]`).exec(src).slice(1).map(Number);
  const [ox, oy] = pair("CORE_OFFSET"), [x, y] = pair("COLLEGE_GATE"), g = scene("gec-bilaspur-campus").props.find((p) => p.gate).gate;
  assert.ok(Math.abs(x + ox - (g.x0 + g.x1) / 2) <= 1 && Math.abs(y + oy - g.z) <= 3, `${x + ox},${y + oy} is not at ${JSON.stringify(g)}`);
  assert.ok(!/\[76, 96\]/.test(src + readFileSync(path.join(root, "apps/web/components/auth/AuthShell.tsx"), "utf8")));
});
check("looks: the campus buildings all build, and within the triangles a phone can take", () => {
  const { mats } = slowMats(), s = scene("gec-bilaspur-campus"), seen = new Set(); let total = 0;
  for (const f of s.features) if (f.k === "building" && f.look) { seen.add(f.look); const b = m.buildBuilding(f, mats, s.doors.find((d) => d.n === f.n)); assert.ok(b, f.n); const n = triangles(b.group); assert.ok(n < 60000, `${f.n}: ${n}`); total += n; b.group.traverse((o) => { if (o.isMesh) for (const v of o.geometry.attributes.position.array) assert.ok(Number.isFinite(v), f.n); }); }
  assert.deepEqual([...seen].sort(), LOOK_NAMES.slice().sort());
  assert.ok(total < 350000, `${total}`);
});
check("iron gate: white pillars and open leaves with the way through free, walls beside, the board high over it", () => {
  const g = m.ironGate({ x0: 4.5, x1: 9.5, z: 5.5, left: 3, right: 0 });
  for (const [n, b] of Object.entries({ pillars: g.pillars, iron: g.iron })) sound(b, n);
  const inWay = (b) => { for (let i = 0; i < b.pos.length; i += 3) { const [x, y] = b.pos.slice(i, i + 3); if (x > 5.2 && x < 8.8 && y < 2) return true; } return false; };
  assert.ok(!inWay(g.pillars) && !inWay(g.iron));
  const xs = g.pillars.pos.filter((_, i) => i % 3 === 0); assert.ok(Math.min(...xs) < 1.3 && Math.min(...xs) > 0.9 && Math.max(...xs) < 10.1);
  assert.ok(g.board.y > 2.2 && g.board.w > 3 && g.board.w <= 5.2);
  assert.ok(m.ironGate({ x0: 0.5, x1: 2, z: 1, left: 0, right: 0 }).board.w > 0);
});
check("garden fence: railing and hedge all round, with an opening at the gate and nothing anywhere else open", () => {
  const ring = box(0, 0, 16, 12), f = m.gardenFence(ring, [16, 8]);
  sound(f.iron); sound(f.hedge);
  const near = (b, x, z, r) => { for (let i = 0; i < b.pos.length; i += 3) if (Math.hypot(b.pos[i] - x, b.pos[i + 2] - z) < r) return true; return false; };
  assert.ok(!near(f.hedge, 16, 8, 0.8));
  for (const [x, z] of [[8, 0], [0, 6], [8, 12], [16, 2], [16, 11]]) assert.ok(near(f.iron, x, z, 0.6) && near(f.hedge, x, z, 1.4), `${x},${z}`);
  assert.ok(Math.abs(f.board.x - 16) < 0.6 && Math.abs(f.board.z - 8) < 0.6 && f.board.y > 1.3);
  assert.ok(Math.abs(Math.abs(Math.sin(f.board.turn)) - 1) < 1e-6, "it faces across the fence");
  assert.ok(f.iron.pos.length / 9 < 14000);
  assert.ok(m.gardenFence([[0, 0], [1, 0]], [0, 0]) === null);
});

// the scene file: a stalled download must end in the 2D view, not in waiting for ever
{
  const real = globalThis.fetch, seen = [];
  const answers = (body) => async (url, init) => { seen.push(init); return { ok: true, json: async () => body }; };
  const stalls = (url, init) => new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal.reason)));
  const within = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r("still waiting"), 400))]);
  const ask = (w = 120, n = 5) => within(m.loadSceneFor("arpa-riverfront", w, 84, true, n, 50));
  const got = {};
  globalThis.fetch = stalls; got.stalled = await ask();
  globalThis.fetch = async (url, init) => ({ ok: true, json: () => stalls(url, init) }); got.stalledBody = await ask();
  globalThis.fetch = answers({ width: 120, height: 84, placements: 5 }); got.fine = await ask(); got.edited = await ask(120, 6); got.resized = await ask(121);
  globalThis.fetch = real;
  check("a scene file that stalls gives the 2D view", () => { assert.equal(got.stalled, null); assert.equal(got.stalledBody, null); });
  check("a scene file that comes is used, unless the space differs from it", () => { assert.equal(got.fine?.width, 120); assert.equal(got.edited, null); assert.equal(got.resized, null); assert.ok(seen.every((i) => i?.signal)); });
}

// ------------------------------------------------------------ a worn, dry campus: ground cover, weathering, leaves
const b64 = (cells) => Buffer.from(Uint8Array.from(cells)).toString("base64");
const coverOf = (w, h, at) => ({ w, h, d: b64(Array.from({ length: w * h }, (_, i) => at(i % w, Math.floor(i / w)))) });
const stdShader = () => ({ uniforms: {}, vertexShader: m.THREE.ShaderLib.standard.vertexShader, fragmentShader: m.THREE.ShaderLib.standard.fragmentShader });
const quiet = (fn) => { const w = console.warn, said = []; console.warn = (...a) => said.push(a.join(" ")); try { return [fn(), said]; } finally { console.warn = w; } };
check("cover: a place with none is grass all over, and nothing is said about it", () => {
  const [k, said] = quiet(() => m.groundMask(blank({ features: [{ k: "road", p: [[0, 5], [20, 5]], w: 2 }, { k: "dirt", p: box(12, 6, 16, 9) }] })));
  assert.deepEqual(said, []);
  assert.equal(k.cover.length, k.w * k.h);
  assert.ok(k.cover.every((v) => v === 255));
  assert.equal(k.grass[1 * k.w + 3], 255);
});
check("cover: the grid is spread smoothly over the map, west staying west and north north", () => {
  const k = m.groundMask(blank({ width: 20, height: 10, cover: coverOf(10, 5, (x, y) => (x < 5 ? 0 : 250)) }));
  const at = (x, y) => k.cover[Math.floor(y * k.res) * k.w + Math.floor(x * k.res)];
  assert.ok(at(2, 5) <= 5 && at(17, 5) >= 245, `${at(2, 5)} ${at(17, 5)}`);
  assert.ok(at(10, 5) > 60 && at(10, 5) < 190, `between the two: ${at(10, 5)}`);
  // a steady ramp stays a steady ramp: each cell's middle keeps its own value, and it rises evenly between
  for (const [name, ramp] of [["across", m.groundMask(blank({ width: 20, height: 10, cover: coverOf(10, 5, (x) => x * 25) }))], ["down", m.groundMask(blank({ width: 20, height: 10, cover: coverOf(10, 5, (x, y) => y * 50) }))]]) {
    const along = name === "across" ? Array.from({ length: ramp.w }, (_, c) => ramp.cover[Math.floor(ramp.h / 2) * ramp.w + c]) : Array.from({ length: ramp.h }, (_, r) => ramp.cover[r * ramp.w + Math.floor(ramp.w / 2)]);
    const perCell = (name === "across" ? 25 : 50) / (2 * ramp.res);
    for (let i = 1; i < along.length; i++) assert.ok(along[i] >= along[i - 1] && along[i] - along[i - 1] <= perCell + 1.01, `${name} ${i}: ${along[i - 1]} then ${along[i]}`);
    assert.ok(Math.abs(along[Math.floor(2.5 * 2 * ramp.res)] - (name === "across" ? 50 : 100)) <= perCell + 1, `${name}: ${along}`);
  }
  const n = m.groundMask(blank({ width: 20, height: 10, cover: coverOf(10, 5, (x, y) => (y < 2 ? 250 : 0)) }));
  assert.ok(n.cover[1 * n.w + 20] >= 245 && n.cover[18 * n.w + 20] <= 5);
});
check("cover: no blades of grass on bare earth, short ones on dry ground, full ones where it is green", () => {
  for (const [v, lo, hi] of [[0, 0, 0], [40, 0, 0], [105, 40, 200], [255, 255, 255]]) {
    const k = m.groundMask(blank({ cover: coverOf(10, 5, () => v) })), g = k.grass[5 * k.w + 9];
    assert.ok(g >= lo && g <= hi, `cover ${v}: grass ${g}`);
  }
  const lawn = m.groundMask(blank({ cover: coverOf(10, 5, () => 0), features: [{ k: "lawn", p: box(2, 2, 8, 8) }] }));
  assert.ok(lawn.grass[10 * lawn.w + 10] > 0 && lawn.cover[10 * lawn.w + 10] >= 140 && lawn.cover[1 * lawn.w + 1] === 0, "a tended lawn has grass whatever the picture says");
  // a garden is kept green right up to the road beside it (nobody treads its edge bare), though no blades stand on the verge
  const kept = m.groundMask(blank({ cover: coverOf(10, 5, () => 255), features: [{ k: "road", p: [[0, 5], [20, 5]], w: 2 }, { k: "lawn", p: box(2, 6, 12, 9) }] }));
  const verge = Math.floor(6.5 * kept.res) * kept.w + Math.floor(7 * kept.res), open = Math.floor(6.5 * kept.res) * kept.w + Math.floor(16 * kept.res);
  assert.deepEqual([kept.cover[verge], kept.grass[verge], kept.cover[open] <= 40], [150, 0, true]);
});
check("cover: a road wears the ground bare beside it, a little way and no further", () => {
  const k = m.groundMask(blank({ width: 30, height: 30, cover: coverOf(15, 15, () => 255), features: [{ k: "road", p: [[0, 15], [30, 15]], w: 2 }, { k: "trail", p: [[15, 0], [15, 8]], w: 1 }] }));
  const at = (x, y) => k.cover[Math.floor(y * k.res) * k.w + Math.floor(x * k.res)];
  assert.ok(at(10, 15) <= 40 && at(10, 16.6) <= 40 && at(10, 13.4) <= 40, "the verges");
  assert.ok(at(10, 19) === 255 && at(10, 11) === 255, "the grass beyond");
  assert.ok(at(15, 4) <= 40 && at(18, 4) === 255, "a footpath");
  const blades = (x, y) => k.grass[Math.floor(y * k.res) * k.w + Math.floor(x * k.res)];
  assert.ok(at(15.7, 4) <= 40 && blades(15.7, 4) === 0 && blades(18, 4) === 255, "no blades of grass stand on the worn strip beside a footpath");
  assert.ok(blades(10, 16.7) === 0 && blades(10, 19) === 255, "nor on a road's verge");
  const yard = m.groundMask(blank({ width: 30, height: 30, cover: coverOf(15, 15, () => 255), features: [{ k: "dirt", p: box(10, 10, 20, 20) }] }));
  assert.ok(yard.cover[Math.floor(15 * yard.res) * yard.w + Math.floor(15 * yard.res)] === 0 && yard.cover[Math.floor(25 * yard.res) * yard.w + Math.floor(25 * yard.res)] === 255, "a yard of beaten earth is bare, whatever the picture says");
});
check("cover: bare earth is open ground to walk on: a traced cover moves none of the passers-by", () => {
  const base = blank({ width: 60, height: 60, spawn: [30, 30], features: [{ k: "road", w: 3, p: [[5, 30], [55, 30]] }, { k: "building", p: [...box(20, 10, 30, 20), [20, 10]] }] }), plain = m.planWalkers(base, 8);
  assert.ok(plain.length > 0);
  for (const v of [0, 60, 105, 255]) assert.deepEqual(m.planWalkers({ ...base, cover: coverOf(30, 30, () => v) }, 8), plain, `cover ${v}`);
  const campus = scene("gec-bilaspur-campus");
  assert.ok(campus.cover && m.planWalkers(campus, 8).length === 8);
  assert.deepEqual(m.planWalkers(campus, 8), m.planWalkers({ ...campus, cover: undefined }, 8), "the campus's strollers are where they were");
  const [, said] = quiet(() => m.planWalkers({ ...base, cover: { w: 3, h: 3, d: "x" } }, 8));
  assert.deepEqual(said, [], "(and a damaged cover is reported once, by the ground, not again for each look at the obstacles)");
});
check("cover: one that is damaged, the wrong size or not a grid is ignored", () => {
  for (const bad of [{ w: 10, h: 5, d: b64([1, 2, 3]) }, { w: 10, h: 5, d: "%%%" }, { w: 0, h: 0, d: "" }, { w: -2, h: 5, d: b64(new Array(10).fill(0)) }, { w: 10.5, h: 5, d: "" }, "x", 7, { w: 10, h: 5 }, { w: 1e5, h: 1e5, d: "" }, coverOf(5, 5, () => 0), coverOf(11, 5, () => 0), coverOf(10, 6, () => 0)]) {
    const [k, said] = quiet(() => m.groundMask(blank({ cover: bad })));
    assert.ok(said.length === 1 && /cover/.test(said[0]), `it says so, once: ${said}`);
    assert.ok(k.cover.every((v) => v === 255) && !k.traced && k.beyond === 1, JSON.stringify(bad).slice(0, 40));
    assert.ok(k.grass.every((v) => v === 255));
  }
});
check("cover: the campus has bare, dry and green ground; the other places carry none", () => {
  for (const s of scenes) {
    const k = m.groundMask(s), share = (ok) => k.cover.reduce((n, v) => n + (ok(v) ? 1 : 0), 0) / k.cover.length;
    if (s.id === "gec-bilaspur-campus") { assert.ok(share((v) => v <= 60) > 0.05 && share((v) => v >= 200) > 0.08 && share((v) => v > 60 && v < 200) > 0.2); assert.equal(s.cover.w, Math.ceil(s.width / 2)); }
    else assert.ok(!s.cover && share((v) => v === 255) > 0.95, s.id);
  }
});
check("patches: shader changes stack, each named in the program's key, and a copy keeps them all", () => {
  const base = new m.THREE.MeshStandardMaterial(), order = [];
  assert.equal(m.addPatch(base, { key: "a", apply: (s) => { order.push("a"); s.fragmentShader += "A"; } }), base);
  m.addPatch(base, { key: "b", apply: (s) => { order.push("b"); s.fragmentShader += "B"; } });
  const sh = { uniforms: {}, vertexShader: "", fragmentShader: "" };
  base.onBeforeCompile(sh);
  assert.deepEqual([order, sh.fragmentShader, base.customProgramCacheKey()], [["a", "b"], "AB", "a|b"]);
  const twin = m.clonePatched(base), sh2 = { uniforms: {}, vertexShader: "", fragmentShader: "" };
  twin.onBeforeCompile(sh2);
  assert.ok(twin !== base && sh2.fragmentShader === "AB" && twin.customProgramCacheKey() === "a|b");
  m.addPatch(twin, { key: "c", apply() {} });
  assert.equal(base.customProgramCacheKey(), "a|b"); // (the copy's later changes are its own)
  const plain = new m.THREE.MeshStandardMaterial(), copy = m.clonePatched(plain);
  assert.ok(copy !== plain && copy.customProgramCacheKey() === plain.customProgramCacheKey());
});
check("patches: code goes in at its place in three's shader, and a place that is gone leaves the shader whole", () => {
  assert.equal(m.inject("a X b", "X", (at) => `${at}!`), "a X! b");
  const [same, said] = quiet(() => m.inject("a b", "X", () => "no"));
  assert.equal(same, "a b");
  assert.ok(said.length === 1 && /X/.test(said[0]));
});
check("patches: a change that cannot find one of its places is left out whole, and the others on the material still go in", () => {
  const mat = new m.THREE.MeshStandardMaterial();
  m.addPatch(mat, { key: "first", apply: (sh) => { sh.fragmentShader = m.inject(sh.fragmentShader, "void main() {", (at) => `${at} /*first*/`); } });
  // (its second half would use what its first half declares: half of it is worse than none)
  m.addPatch(mat, { key: "half", apply: (sh) => { sh.uniforms.uHalf = { value: 1 }; sh.uniforms.uKept = { value: "taken over" }; sh.vertexShader = m.inject(sh.vertexShader, "void main() {", (at) => `float half_;\n${at}`); sh.fragmentShader = m.inject(sh.fragmentShader, "void main() {", (at) => `float halfDeclared_;\n${at}`); sh.fragmentShader = m.inject(sh.fragmentShader, "#include <a_place_three_dropped>", (at) => `${at} half_;`); } });
  m.addPatch(mat, { key: "last", apply: (sh) => { sh.uniforms.uLast = { value: 2 }; sh.fragmentShader = m.inject(sh.fragmentShader, "void main() {", (at) => `${at} /*last*/`); } });
  const sh = stdShader(), kept = { value: "as it was" }; sh.uniforms.uKept = kept;
  const [, said] = quiet(() => mat.onBeforeCompile(sh));
  assert.equal(sh.uniforms.uKept, kept, "a number it took over is given back");
  assert.ok(!sh.fragmentShader.includes("halfDeclared_"), "the parts that did go in come out again, in the fragment shader too");
  assert.equal(said.length, 2, `${said}`); assert.ok(/a_place_three_dropped/.test(said[0]) && /half/.test(said[1]), `${said}`);
  assert.equal(sh.vertexShader, m.THREE.ShaderLib.standard.vertexShader);
  assert.ok(!("uHalf" in sh.uniforms) && sh.uniforms.uLast.value === 2);
  assert.ok(sh.fragmentShader.includes("/*first*/") && sh.fragmentShader.includes("/*last*/") && !sh.fragmentShader.includes("half_"));
});
// No WebGL here, so a shader can't be compiled: this reads the text a change adds to three's shader and
// checks the first things a compiler would refuse (a name declared nowhere, a bracket or #if left
// open, a function that hands nothing back). It is not a compiler: it does not follow which block a
// name is declared in (the ground's and the weathering's own checks pin that), nor types.
const GLSL = new Set(("float int bool void vec2 vec3 vec4 mat2 mat3 mat4 sampler2D uniform varying attribute const in out inout if else for return discard true false " +
  "abs sign floor ceil fract mod min max clamp mix step smoothstep length distance dot cross normalize pow exp log sqrt sin cos atan texture2D " +
  // three's own names that the changes read or write
  "diffuseColor roughnessFactor normal transformed objectNormal modelMatrix instanceMatrix tbn vMapUv vColor vUv position gl_FragCoord gl_Position gl_InstanceID " +
  "USE_INSTANCING USE_NORMALMAP_TANGENTSPACE USE_COLOR").split(" "));
function glslFaults(stock, patched) {
  const faults = [], lines = patched.split("\n"), own = lines.filter((l) => !stock.includes(l.trim()) || !l.trim()).join("\n");
  const code = patched.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, ""), mine = own.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [open, close] of ["()", "{}", "[]"]) if (code.split(open).length !== code.split(close).length) faults.push(`${open}${close} not balanced`);
  if ((code.match(/^\s*#if/gm) ?? []).length !== (code.match(/^\s*#endif/gm) ?? []).length) faults.push("#if without #endif");
  const declared = new Set();
  for (const d of code.matchAll(/(?=\b(?:void|float|int|bool|vec[234]|mat[234]|sampler2D)\s+([^;{]*))/g)) {
    let depth = 0, piece = "";
    for (const ch of d[1] + ",") {
      if (ch === "(") depth++; else if (ch === ")") depth--;
      if ((ch === "," && depth <= 0) || depth < 0) { const name = /^\s*([A-Za-z_]\w*)/.exec(piece); if (name) declared.add(name[1]); piece = ""; if (depth < 0) break; } else piece += ch;
    }
  }
  const body = mine.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").replace(/\.\s*[A-Za-z_]\w*/g, "");
  for (const [name] of body.matchAll(/\b[A-Za-z_]\w*\b/g)) if (!GLSL.has(name) && !declared.has(name) && !faults.includes(`${name} is not declared`)) faults.push(`${name} is not declared`);
  for (const fn of mine.matchAll(/\b(?:float|vec[234])\s+(\w+)\s*\([^)]*\)\s*\{/g)) {
    let depth = 1, i = fn.index + fn[0].length; const from = i;
    while (depth && i < mine.length) { if (mine[i] === "{") depth++; else if (mine[i] === "}") depth--; i++; }
    if (!/\breturn\b/.test(mine.slice(from, i))) faults.push(`${fn[1]}() returns nothing`);
  }
  return faults;
}
const patchedShaders = () => {
  const { mats } = slowMats(), out = [], run = (name, mat) => { const sh = stdShader(); quiet(() => mat.onBeforeCompile(sh)); out.push([name, sh]); };
  const cover = coverOf(10, 5, (x) => x * 25), mask = m.groundMask(blank({ cover })), g = m.groundMaterial(mats, mask, 20, 10), grass = new m.Grass(mask);
  run("ground", g.material); run("ground with a pond cut out", m.withOpening(g.material, new m.THREE.Texture(), 20, 10)); run("grass", grass.mesh.material);
  run("worn road", m.crumbling(mats.surface("tarmac", { polygonOffset: 4 }).clone()));
  for (const kind of ["wall", "trim", "roof"]) run(`weathered ${kind}`, m.weathered(new m.THREE.MeshStandardMaterial(), kind));
  g.dispose(); grass.dispose();
  return out;
};
check("shaders: what each change adds to three's shader has its brackets and #ifs closed, every name declared somewhere, and functions that hand back a value", () => {
  const std = m.THREE.ShaderLib.standard, seen = patchedShaders();
  assert.equal(seen.length, 7);
  for (const [name, sh] of seen) {
    assert.ok(sh.fragmentShader !== std.fragmentShader, `${name}: changed`);
    const v = glslFaults(std.vertexShader, sh.vertexShader), f = glslFaults(std.fragmentShader, sh.fragmentShader);
    assert.deepEqual(v, [], `${name} (vertex): ${v.join("; ")}`);
    assert.deepEqual(f, [], `${name} (fragment): ${f.join("; ")}`);
  }
  // and the check itself can see each kind of fault
  const ok = "void main() {\n#ifdef A\nfloat a = 1.0, b = fract(a);\n#endif\n}\nfloat f(vec2 p) { return p.x; }";
  assert.deepEqual(glslFaults("", ok), []);
  const sees = (broken, fault) => assert.ok(glslFaults("", broken).includes(fault), `${fault}: ${glslFaults("", broken)}`);
  sees(ok.replace("float a = 1.0, b", "float b"), "a is not declared");
  sees(ok.replace(", b = fract(a)", "") + "\nvoid g() { b = 2.0; }", "b is not declared");
  sees(ok.replace("#endif\n", ""), "#if without #endif");
  sees(ok.replace("fract(a)", "fract(a"), "() not balanced");
  sees(ok.replace("return p.x;", "p.x;"), "f() returns nothing");
  sees(ok.replace("float f(vec2 p)", "float f(vec2 q)"), "p is not declared");
});
check("weather: walls, bands and roofs get streaks, damp and stains written into three's own shader", () => {
  for (const kind of ["wall", "trim", "roof"]) {
    const mat = m.weathered(new m.THREE.MeshStandardMaterial(), kind), sh = stdShader();
    const [, said] = quiet(() => mat.onBeforeCompile(sh));
    assert.deepEqual(said, [], `${kind}: every place found`);
    assert.ok(/varying vec3 vWeatherAt/.test(sh.vertexShader) && /vWeatherAt = /.test(sh.vertexShader), kind);
    assert.ok(/weatherNoise\(/.test(sh.fragmentShader) && /wGrime/.test(sh.fragmentShader), kind);
    // worked out from where the point is in the world, so copies of one mesh and turned walls are each worn their own way
    assert.ok(/#ifdef USE_INSTANCING\s+weatherAt = instanceMatrix \* weatherAt;\s+weatherUp = mat3\(instanceMatrix\) \* weatherUp;\s+#endif/.test(sh.vertexShader), kind);
    assert.ok(sh.vertexShader.includes("vWeatherAt = (modelMatrix * weatherAt).xyz;") && sh.vertexShader.includes("vWeatherUp = normalize(mat3(modelMatrix) * weatherUp);"), kind);
    assert.ok(/vec3 wp = vWeatherAt;/.test(sh.fragmentShader) && /smoothstep\(0\.55, 0\.9, vWeatherUp\.y\)/.test(sh.fragmentShader), kind);
    assert.ok(sh.fragmentShader.indexOf("wGrime =") < sh.fragmentShader.indexOf("roughnessFactor = min"), "grime is worked out before it roughens");
    // the wear reaches the colour that is lit: streaks and damp on what stands, stains on what lies flat, all darkening it
    const fs = sh.fragmentShader, order = ["vec3 c = diffuseColor.rgb;", "wGrime = mix(onWall, onRoof, flat_);", "c = mix(c, c * vec3(0.52, 0.47, 0.40), wGrime);", "diffuseColor.rgb = c;", "#include <roughnessmap_fragment>"].map((line) => fs.indexOf(line));
    assert.ok(order.every((at) => at > 0) && order[1] < order[2] && order[0] < order[2] && order[2] < order[3] && order[3] < order[4], `${kind}: ${order}`);
    assert.ok(/float onWall = clamp\(run \* [\d.]+ \+ foot \* [\d.]+ \+ \(blotch - 0\.45\) \* [\d.]+, 0\.0, 1\.0\);/.test(fs) && /float onRoof = clamp\(pool \* [\d.]+ \+ speck \* 0\.25 \+ \(blotch - 0\.45\) \* [\d.]+, 0\.0, 1\.0\);/.test(fs), kind);
    // the grime is read again later (it roughens the surface), so it is declared outside the block the rest is worked out in
    assert.ok(/float wGrime = 0\.0;\s*\{\s*vec3 wp = vWeatherAt;/.test(fs) && /diffuseColor\.rgb = c;\s*\}/.test(fs) && fs.split("float wGrime").length === 2, `${kind}: declared before the block opens, once`);
    assert.ok(/float blotch = 0\.5, run = 0\.12, reach = 0\.3, pool = 0\.3, speck = 0\.0, bleach = 0\.4;\s*if \(uWeatherDetail > 0\.5\) \{/.test(fs), `${kind}: the even wear is set before the detail switch, so it is there when the switch is off`);
    const fine = fs.split("if (uWeatherDetail > 0.5) {")[1].split("float foot =")[0];
    for (const part of ["blotch", "run", "reach", "pool", "speck", "bleach"]) assert.ok(!new RegExp(`float[^;]*\\b${part}\\b`).test(fine), `${kind}: ${part} is not declared again inside the switch`);
    for (const part of ["blotch", "float line", "reach", "pool", "speck", "bleach"]) assert.ok(new RegExp(`\\b${part} = [^;]*weatherNoise\\(`).test(fine), `${kind}: ${part} varies from place to place`);
    assert.ok(/\brun = [^;]*\bline\b[^;]*\bunder\b[^;]*\bblotch\b/.test(fine), `${kind}: streaks run in lines, from under each floor's ledge`);
    assert.ok(/c = mix\(c, vec3\(0\.075, 0\.085, 0\.06\), foot \* [\d.]+ \* 0\.55 \* smoothstep\(0\.35, 0\.75, blotch\) \* \(1\.0 - flat_\)\);/.test(fs), `${kind}: moss in the damp at the foot of a wall`);
    assert.ok(/float fade = \(0\.3 \+ 0\.7 \* bleach\) \* [\d.]+ \* \(1\.0 - flat_\);/.test(fs) && /c = mix\(c, mix\(vec3\(dot\(c, vec3\(0\.299, 0\.587, 0\.114\)\)\), c, 0\.55\) \* 1\.06 \+ 0\.02, fade\);/.test(fs), `${kind}: the sun fades it`);
    assert.equal(mat.customProgramCacheKey(), `weather:${kind}`);
    // nothing is added twice, and three's own code is all still there
    assert.equal(sh.fragmentShader.split("float weatherNoise(").length, 2);
    for (const inc of ["#include <map_fragment>", "#include <roughnessmap_fragment>", "#include <lights_fragment_begin>"]) assert.ok(sh.fragmentShader.includes(inc), inc);
  }
  const wall = stdShader(), roof = stdShader();
  m.weathered(new m.THREE.MeshStandardMaterial(), "wall").onBeforeCompile(wall); m.weathered(new m.THREE.MeshStandardMaterial(), "roof").onBeforeCompile(roof);
  assert.notEqual(wall.fragmentShader, roof.fragmentShader);
  assert.ok(wall.fragmentShader.includes(m.STOREY.toFixed(3)), "streaks start under each floor's ledge");
});
check("weather: the materials store hands out worn surfaces only where asked, and their ghosts stay worn", () => {
  const { mats } = slowMats();
  const worn = mats.surface("paint", { tint: 0xffeedd, weather: "wall" }), clean = mats.surface("paint", { tint: 0xffeedd });
  assert.notEqual(worn, clean);
  assert.equal(worn.customProgramCacheKey(), "weather:wall");
  assert.equal(mats.surface("paint", { tint: 0xffeedd, weather: "wall" }), worn);
  assert.notEqual(clean.customProgramCacheKey(), "weather:wall");
  const band = mats.plain(0xaa3322, { weather: "trim" });
  assert.equal(band.customProgramCacheKey(), "weather:trim");
  assert.notEqual(mats.plain(0xaa3322), band);
  const ghost = mats.ghost(worn), sh = stdShader();
  ghost.onBeforeCompile(sh);
  assert.ok(ghost.transparent && ghost.customProgramCacheKey() === "weather:wall" && /wGrime/.test(sh.fragmentShader));
  assert.equal(mats.glass().customProgramCacheKey(), new m.THREE.MeshStandardMaterial().customProgramCacheKey(), "glass stays clean");
});
check("weather: college buildings are worn (walls, bands, roof slab); what glows or is glass is not", () => {
  const { mats } = slowMats(), b = m.buildBuilding({ k: "building", n: "X", style: "d", floors: 2, look: "ledges", p: [...box(0, 0, 18, 6), [0, 0]] }, mats, { n: "X", x: 8, y: 4 });
  const keys = new Map();
  b.group.traverse((o) => { if (o.isMesh) keys.set(o.material.customProgramCacheKey(), (keys.get(o.material.customProgramCacheKey()) ?? 0) + 1); });
  for (const k of ["weather:wall", "weather:trim", "weather:roof"]) assert.ok(keys.get(k) >= 1, `${k}: ${[...keys.keys()].map((s) => s.slice(0, 20))}`);
  b.group.traverse((o) => { if (o.isMesh && (o.material === mats.glass() || o.material.emissiveMap)) assert.ok(!o.material.customProgramCacheKey().startsWith("weather")); });
  const meshes = (g) => { const out = []; g.traverse((o) => { if (o.isMesh) out.push(o.material); }); return out; };
  // flat concrete roofs are a weathered slab; a tiled one keeps its tiles
  for (const [style, roof] of [["a", "roofslab"], ["b", "rooftiles"], ["c", "roofslab"], ["d", "roofslab"]]) {
    const tops = meshes(m.buildBuilding({ k: "building", n: "X", style, floors: 2, p: [...box(0, 0, 18, 6), [0, 0]] }, mats, { n: "X", x: 8, y: 4 }).group).filter((x) => x.customProgramCacheKey() === "weather:roof");
    assert.ok(tops.length >= 1 && tops.every((x) => x.map?.name === roof), `style ${style}: ${tops.map((x) => x.map?.name)}`);
    assert.ok(tops.some((x) => x.color.getHex() === { a: 0xcbb78d, b: 0xff8f6b, c: 0xb4b2aa, d: 0xe4e0d6 }[style]), `style ${style}: ${tops.map((x) => x.color.getHexString())}`);
  }
  // the red accent of a look, a tin roof, and the domed tower over a porch are worn like the rest
  const accents = meshes(m.buildBuilding(site({ look: "porch" }), mats, { n: "X", x: 8, y: 4 }).group).filter((x) => !x.map && x.color.getHex() === 0xb03a30);
  assert.ok(accents.length >= 1 && accents.every((x) => x.customProgramCacheKey() === "weather:trim"), "the porch's red");
  const tin = meshes(m.buildBuilding({ k: "building", n: "X", style: "e", floors: 1, p: [...box(0, 0, 18, 6), [0, 0]] }, mats, { n: "X", x: 8, y: 4 }).group).filter((x) => !x.map && x.metalness === 0.25);
  assert.ok(tin.length >= 1 && tin.every((x) => x.customProgramCacheKey() === "weather:roof"), "a sheet-metal roof");
  const painted = (look) => meshes(m.buildBuilding(site({ look }), mats, { n: "X", x: 8, y: 4 }).group).filter((x) => x.map?.name === "paint");
  assert.ok(painted("porch").length > painted(undefined).length, "the tower is painted wall");
  assert.ok(painted("porch").every((x) => x.customProgramCacheKey() === "weather:wall"));
});
check("detail: only the lowest quality step gives up the fine detail, whatever else the machine can do", () => {
  for (const hdr of [true, false]) for (const indoors of [false, true]) for (const night of [false, true]) {
    assert.equal(m.effectPlan({ quality: 0, indoors, night, hdr }).detail, false, `q0 ${hdr} ${indoors}`);
    for (const quality of [1, 2]) assert.equal(m.effectPlan({ quality, indoors, night, hdr }).detail, true, `q${quality} ${hdr} ${indoors}`);
  }
});
/** Where in a shader's main() something first appears. */
const inMain = (src, what) => { const at = src.indexOf("void main() {"), i = src.indexOf(what, at); return i < 0 ? -1 : i; };
check("detail: weathering is switched by a number the materials store shares out, without new shaders", () => {
  const { mats } = slowMats(), worn = mats.surface("paint", { weather: "wall" }), band = mats.plain(0xaa3322, { weather: "trim" }), sh = stdShader(), sh2 = stdShader(), sh3 = stdShader();
  assert.equal(mats.detail.value, 1);
  worn.onBeforeCompile(sh); band.onBeforeCompile(sh2); mats.ghost(worn).onBeforeCompile(sh3);
  for (const s of [sh, sh2, sh3]) assert.equal(s.uniforms.uWeatherDetail, mats.detail, "one number for every worn material and its see-through twin");
  const f = sh.fragmentShader, gate = inMain(f, "if (uWeatherDetail > 0.5)");
  assert.ok(/uniform float uWeatherDetail;/.test(f) && gate > 0);
  assert.ok(inMain(f, "float wGrime = 0.0;") < gate && gate < inMain(f, "weatherNoise("), "the noise is only worked out behind the switch; the grime it leaves is always defined");
  const key = worn.customProgramCacheKey();
  mats.setDetail(false); assert.equal(sh.uniforms.uWeatherDetail.value, 0);
  mats.setDetail(true); assert.equal(sh3.uniforms.uWeatherDetail.value, 1);
  assert.equal(worn.customProgramCacheKey(), key);
  // on its own (no store), a worn material is simply detailed
  const lone = m.weathered(new m.THREE.MeshStandardMaterial(), "roof"), sh4 = stdShader(); lone.onBeforeCompile(sh4);
  assert.equal(sh4.uniforms.uWeatherDetail.value, 1); assert.notEqual(sh4.uniforms.uWeatherDetail, mats.detail);
  // another world's store is not touched
  const other = slowMats().mats; mats.setDetail(false); assert.equal(other.detail.value, 1);
});
check("detail: the ground keeps its cover and both grasses without it, and drops the patchy noise and relief", () => {
  const { mats } = slowMats(), g = m.groundMaterial(mats, m.groundMask(blank({ cover: coverOf(10, 5, (x) => x * 25) })), 20, 10), sh = stdShader();
  g.material.onBeforeCompile(sh);
  assert.equal(sh.uniforms.uGroundDetail, mats.detail);
  const f = sh.fragmentShader, gate = inMain(f, "if (uGroundDetail > 0.5)");
  assert.ok(/uniform float uGroundDetail\b/.test(f) && gate > 0);
  assert.ok(inMain(f, "texture2D( tCover") < gate && gate < inMain(f, "groundNoise("), "cover is read either way; noise only with detail");
  assert.ok(gate < inMain(f, "texture2D( tGrassOrm") && inMain(f, "texture2D( tDry") > 0 && inMain(f, "texture2D( tGreen") > 0);
  const relief = f.indexOf("texture2D( tGrassN"), before = f.lastIndexOf("if (uGroundDetail > 0.5)", relief);
  assert.ok(relief > 0 && before > 0 && relief - before < 120, "the grass's relief is read only with detail");
});
check("detail: the world tells its materials when the quality step changes", () => {
  const mats = slowMats().mats, w = world({ mats, quality: 2 });
  w.replan(); assert.equal(mats.detail.value, 1);
  w.quality = 0; w.replan(); assert.equal(mats.detail.value, 0);
  w.quality = 1; w.replan(); assert.equal(mats.detail.value, 1);
  // a new place built while at the lowest step starts without detail, too
  const low = world({ mats: slowMats().mats, quality: 0 }); low.replan(); assert.equal(low.mats.detail.value, 0);
});
check("ground: earth underneath, dry and green grass laid over it by the cover, all in three's own shader", () => {
  const { asked, mats } = slowMats(), mask = m.groundMask(blank({ cover: coverOf(10, 5, (x) => x * 25) }));
  const g = m.groundMaterial(mats, mask, 20, 10), sh = stdShader();
  assert.ok(g.material.map && g.material.normalMap && g.material.vertexColors && !g.material.aoMap);
  assert.ok(asked.some((a) => a.url.endsWith("/earth.jpg")) && asked.some((a) => a.url.endsWith("/drygrass.jpg")) && asked.some((a) => a.url.endsWith("/meadow.jpg")) && asked.some((a) => a.url.endsWith("/drygrass-n.jpg")));
  const [, said] = quiet(() => g.material.onBeforeCompile(sh));
  assert.deepEqual(said, []);
  const u = sh.uniforms;
  assert.ok(u.tCover.value.isDataTexture && u.tCover.value.image.width === mask.w && u.tCover.value.image.height === mask.h);
  assert.equal(u.tCover.value.image.data, mask.cover);
  assert.equal(u.tCover.value.magFilter, m.THREE.LinearFilter);
  assert.ok(u.tCover.value.unpackAlignment === 1 && u.tCover.value.version > 0, "one byte a cell in rows of any length, and marked to be sent to the graphics card");
  assert.deepEqual(g.material.color.toArray().map((v) => +v.toFixed(2)), [1.22, 1.3, 1.44], "the photographed earth is red: Bilaspur's is paler and greyer");
  assert.deepEqual(g.material.normalScale.toArray(), [0.8, 0.8]);
  assert.deepEqual(u.uGroundSize.value.toArray(), [20, 10]);
  assert.ok(u.tDry.value.colorSpace === m.THREE.SRGBColorSpace && u.tGreen.value.colorSpace === m.THREE.SRGBColorSpace && u.tGrassN.value.colorSpace !== m.THREE.SRGBColorSpace);
  assert.ok(/texture2D\(\s*tCover/.test(sh.fragmentShader) && /vGroundAt = position\.xz/.test(sh.vertexShader));
  assert.ok(m.THREE.ShaderChunk.normal_fragment_begin.includes("mat3 tbn"), "three still names the surface's frame tbn (the grass's relief uses it)");
  assert.ok(sh.fragmentShader.indexOf("gGrassy =") < sh.fragmentShader.indexOf("#include <color_fragment>"), "the ground's broad tints fall on the grass too");
  assert.equal(g.material.customProgramCacheKey(), "ground");
  const f = sh.fragmentShader;
  assert.ok(/gGrassy = smoothstep\([^;]*\bcov\b/.test(f), "how much grass comes from the cover");
  assert.ok(f.includes("vec2 q = vGroundAt / uGroundSize;"), "west of the cover lies on the west of the map, north on the north (rows of the grid run along x)");
  assert.ok(f.includes("diffuseColor.rgb = mix(diffuseColor.rgb, mix(dry, green, lush), gGrassy);"), "the grass is laid over the earth's colour");
  assert.ok(f.includes("float lush = smoothstep(0.5, 0.8, cov);"), "and it is the cover that says whether the grass there is dry or green");
  // what the later steps read (how grassy, and where on the grass's picture) is declared outside the block; the working names stay inside it, where they can't meet another change's (the pond cut has a q of its own)
  assert.ok(/float gGrassy = 0\.0;\s*vec2 gUv = vGroundAt \/ 2\.3;\s*\{\s*vec2 q = vGroundAt \/ uGroundSize;/.test(f), "declared before the block opens");
  assert.ok(/diffuseColor\.rgb = mix\(diffuseColor\.rgb, mix\(dry, green, lush\), gGrassy\);\s*\}\s*#include <color_fragment>/.test(f), "and the block is closed before three goes on");
  assert.ok(f.indexOf("float gGrassy = 0.0;") < f.indexOf("roughnessFactor = mix(roughnessFactor, 1.0, gGrassy);") && f.split("float gGrassy").length === 2 && f.split("vec2 gUv").length === 2);
  // what the fine detail only adjusts has its plain value before the switch, so it is there when the switch is off
  assert.ok(/float cov = [^;]*;\s*float tuft = 0\.5;\s*if \(uGroundDetail > 0\.5\) \{/.test(f) && f.split("float tuft").length === 2 && f.split("float cov").length === 2, "cover and tuft are declared before the detail switch, once");
  assert.ok(f.split("#include <roughnessmap_fragment>")[1].slice(0, 90).includes("roughnessFactor = mix(roughnessFactor, 1.0, gGrassy);"), "grass is matt");
  let freed = 0, gone = 0; u.tCover.value.addEventListener("dispose", () => freed++); g.material.addEventListener("dispose", () => gone++);
  g.dispose();
  assert.deepEqual([freed, gone], [1, 1]);
});
check("ground: past the map's edge the cover carries on and eases into woodland, with no line where the map stops", () => {
  const traced = m.groundMask(blank({ cover: coverOf(10, 5, () => 40) })), none = m.groundMask(blank());
  assert.equal(none.beyond, 1, "a place with no cover is green beyond its edge, as inside");
  assert.ok(traced.beyond > 0.5 && traced.beyond < 0.8, `${traced.beyond}`);
  const { mats } = slowMats(), g = m.groundMaterial(mats, traced, 20, 10), sh = stdShader();
  g.material.onBeforeCompile(sh);
  const f = sh.fragmentShader;
  assert.equal(sh.uniforms.uGroundBeyond.value, traced.beyond);
  assert.ok(!/step\(0\.0, q\.x\)/.test(f) && !/float inside/.test(f), "no hard edge");
  assert.equal(m.EDGE_EASE, 14);
  assert.ok(f.includes(`float cov = mix(texture2D( tCover, clamp(q, 0.0, 1.0) ).r, uGroundBeyond, smoothstep(0.0, ${m.EDGE_EASE}.0, max(max(past.x, past.y), 0.0)));`), "the edge's own cover, easing out over that many tiles");
  g.dispose();
});
check("ground: a place with no cover is plain grass: no earth or straw downloaded, no extra work in the shader", () => {
  const { asked, mats } = slowMats(), g = m.groundMaterial(mats, m.groundMask(blank()), 20, 10), names = asked.map((a) => a.url.split("/").pop());
  assert.ok(g.material.map?.name === "meadow" && g.material.normalMap && g.material.roughnessMap && g.material.vertexColors);
  assert.ok(names.includes("meadow.jpg") && !names.some((n) => /^(earth|drygrass)/.test(n)), `${names}`);
  assert.ok(!String(g.material.customProgramCacheKey()).includes("ground"));
  assert.deepEqual(g.material.color.toArray().map((v) => +v.toFixed(2)), [0.84, 1, 0.7], "the yellower green the towns' grass had before");
  const sh = stdShader(), before = sh.fragmentShader; g.material.onBeforeCompile(sh);
  assert.equal(sh.fragmentShader, before);
  const cut = m.withOpening(g.material, new m.THREE.Texture(), 20, 10);
  assert.equal(cut.customProgramCacheKey(), "openGround");
  const shared = mats.surface("meadow", { roughness: 1, vertexColors: true }); let lost = 0; shared.addEventListener("dispose", () => lost++);
  assert.notEqual(g.material, shared, "its own copy: freeing it leaves the store's grass alone");
  let gone = 0; g.material.addEventListener("dispose", () => gone++); g.dispose(); assert.deepEqual([gone, lost], [1, 0]);
});
check("ground: where there is water, the opening is cut and the grass still laid", () => {
  const { mats } = slowMats(), g = m.groundMaterial(mats, m.groundMask(blank({ cover: coverOf(10, 5, () => 200) })), 20, 10);
  const pond = new m.THREE.Texture(), cut = m.withOpening(g.material, pond, 20, 10), sh = stdShader();
  cut.onBeforeCompile(sh);
  assert.ok(/tOpen/.test(sh.fragmentShader) && /tCover/.test(sh.fragmentShader));
  assert.ok(sh.uniforms.tOpen.value === pond && sh.uniforms.uMapSize.value.x === 20 && sh.uniforms.uMapSize.value.y === 10, "the pond's own picture, stretched over the whole map");
  assert.ok(/varying vec2 vTile;\s*void main\(\) \{\s*vTile = position\.xz;/.test(sh.vertexShader), "each point of the ground knows where on the map it is");
  assert.ok(/void main\(\) \{\s*vec2 q = vTile \/ uMapSize;\s*if \(q\.x > 0\.0 && q\.y > 0\.0 && q\.x < 1\.0 && q\.y < 1\.0 && texture2D\(tOpen, q\)\.r > 0\.5\) discard;/.test(sh.fragmentShader), "and is thrown away where the pond is");
  assert.equal(cut.customProgramCacheKey(), "ground|openGround");
  assert.equal(sh.fragmentShader.split("void main() {").length, 2);
});
check("the scene: a campus read off the satellite has worn tarmac with earth verges; a town keeps its pavements", () => {
  const road = { k: "road", p: [[2, 10], [38, 10]], w: 2 }, used = (over) => { const { asked, mats } = slowMats(); const w = m.buildWorld(blank({ width: 40, height: 40, features: [road], ...over }), mats); w.dispose(); return asked.map((a) => a.url.split("/").pop()); };
  const town = used({}), campus = used({ cover: coverOf(20, 20, () => 105) });
  assert.ok(town.includes("tarmac.jpg") && town.includes("concrete.jpg"), `${town}`);
  assert.ok(campus.includes("tarmac.jpg") && !campus.includes("concrete.jpg"), `${campus}`);
  for (const list of [town, campus]) assert.ok(!list.includes("grass.jpg") && !list.includes("asphalt.jpg"));
  assert.ok(campus.includes("earth.jpg") && campus.includes("drygrass.jpg") && !town.includes("earth.jpg") && !town.includes("drygrass.jpg") && town.includes("meadow.jpg"), "a town's ground is plain grass");
});
check("the scene: on a campus read off the satellite the ground is the lawn, narrow lanes have no centre line, and gates are weathered", () => {
  const pillar = (x) => ({ k: "gate-pillar", x, y: 30, w: 1, h: 2, img: "" });
  const built = (over) => { const { mats } = slowMats(), w = m.buildWorld(blank({ width: 40, height: 40, ...over }), mats), meshes = []; w.group.traverse((o) => { if (o.isMesh) meshes.push(o); }); w.dispose(); return meshes; };
  const cover = coverOf(20, 20, () => 105), lawn = { k: "lawn", p: box(4, 20, 12, 28) }, lane = (w) => ({ k: "road", p: [[2, 10], [38, 10]], w });
  // the ground's picture is laid at the size that suits it: earth in big pieces, grass in small
  for (const [over, name, tile] of [[{ cover }, "earth", 5.3], [{}, "meadow", 2.9]]) {
    const g = built(over).find((o) => o.material.map?.name === name && o.material.vertexColors), pos = g.geometry.attributes.position, uv = g.geometry.attributes.uv;
    for (const i of [1, 7, pos.count - 1]) assert.ok(Math.abs(uv.getX(i) - pos.getX(i) / tile) < 1e-5 && Math.abs(uv.getY(i) - pos.getZ(i) / tile) < 1e-5, `${name} ${i}`);
  }
  const meadows = (ms) => ms.filter((o) => o.material.map?.name === "meadow").length, lines = (ms) => ms.filter((o) => !o.material.map && o.material.color?.getHex() === 0xf0eee2).length;
  assert.deepEqual([meadows(built({})), meadows(built({ features: [lawn] })), meadows(built({ cover, features: [lawn] }))], [1, 2, 0], "town ground, town ground + lawn, campus: neither");
  assert.deepEqual([lines(built({ features: [lane(3)] })), lines(built({ cover, features: [lane(3)] })), lines(built({ cover, features: [lane(4)] })), lines(built({ features: [lane(2)] }))], [1, 0, 1, 0]);
  const plaster = (ms) => ms.filter((o) => o.material.map?.name === "plaster").map((o) => `${o.material.color.getHexString()} ${o.material.customProgramCacheKey()}`);
  assert.deepEqual(plaster(built({ props: [pillar(10)] })), ["b4514a weather:wall"], "a brick-red gate pillar");
  assert.deepEqual(plaster(built({ props: [pillar(10), pillar(14), { k: "gate-arch", x: 10, y: 28, w: 5, h: 2, img: "", t: "A", gate: { x0: 10.5, x1: 14.5, z: 31.5, left: 2, right: 2 } }] })), ["f4f1e8 weather:wall"], "the whitewashed pillars of an iron gate");
});
check("the scene: a town visited after the campus has its own kerbed roads and plain grass: nothing of the campus is left on the shared materials", () => {
  const { mats } = slowMats(), features = [{ k: "road", p: [[2, 10], [38, 10]], w: 2 }], cover = coverOf(20, 20, () => 105);
  const roads = (w) => { const out = []; w.group.traverse((o) => { if (o.isMesh && o.material.map?.name === "tarmac") out.push(o.material); }); return out; };
  const campus = m.buildWorld(blank({ width: 40, height: 40, features, cover }), mats);
  const shared = mats.surface("tarmac", { tint: 0xcfcac2, roughness: 0.9, polygonOffset: 4 }); let lost = 0; shared.addEventListener("dispose", () => lost++);
  assert.ok(roads(campus).length === 1 && roads(campus)[0] !== shared && roads(campus)[0].customProgramCacheKey() === "crumbling");
  assert.notEqual(shared.customProgramCacheKey(), "crumbling", "the store's tarmac is not the one that was worn");
  campus.dispose();
  assert.equal(lost, 0);
  const town = m.buildWorld(blank({ width: 40, height: 40, features }), mats);
  assert.deepEqual(roads(town), [shared]);
  const grounds = []; town.group.traverse((o) => { if (o.isMesh && String(o.material.customProgramCacheKey()).includes("ground")) grounds.push(o); });
  assert.equal(grounds.length, 0);
  town.dispose(); assert.equal(lost, 0);
  const again = m.buildWorld(blank({ width: 40, height: 40, features, cover }), mats);
  assert.equal(roads(again)[0].customProgramCacheKey(), "crumbling"); again.dispose();
});
check("the scene: leaving a place frees its ground, the cover laid on it and the worn copy of the road", () => {
  for (const over of [{ cover: coverOf(20, 20, () => 105) }, {}]) {
    const { mats } = slowMats(), w = m.buildWorld(blank({ width: 40, height: 40, features: [{ k: "road", p: [[2, 10], [38, 10]], w: 2 }], ...over }), mats), own = [];
    w.group.traverse((o) => { if (o.isMesh && (["earth", "meadow"].includes(o.material.map?.name) && o.material.vertexColors || o.material.customProgramCacheKey() === "crumbling")) own.push(o.material); });
    assert.equal(own.length, over.cover ? 2 : 1, "the ground, and on a campus its roads");
    const freed = new Set(); for (const mat of own) mat.addEventListener("dispose", () => freed.add(mat));
    let cover = 0; if (over.cover) { const sh = stdShader(); own.find((x) => x.customProgramCacheKey() === "ground").onBeforeCompile(sh); sh.uniforms.tCover.value.addEventListener("dispose", () => cover++); }
    w.dispose();
    assert.equal(freed.size, own.length); assert.equal(cover, over.cover ? 1 : 0);
  }
});
const LAYERS = ["plaster2:dcc690", "lawn:d8dc7a", "plaster2:cdb98a", "tarmac:b9b4ac", "plain:3d7f62", "plain:f2f2ec", "plain:5b4636", "plain:4c70a8", "plain:e8c440", "concrete:d4d0c4", "concrete:cac6ba", "plain:b9bec4", "wood:c9a27a", "plain:2b3a34", "wood:e0b98c", "plain:2f6b4a", "concrete:f0e6d2", "plain:23262a", "5b4636@0.9@0", "23262a@0.6@0.5"]; // (the last two: railway sleepers and railings, whose colours other things share)
check("the six real places: every layer of ground and street furniture is drawn, in its own colour, and the trees are dry-season greens", () => {
  const seen = new Set(), hsl = { h: 0, s: 0, l: 0 }, c = new m.THREE.Color();
  let leaves = 0, lamps = 0; const plainLeaves = [], green = { near: 0, far: 0 }, other = { near: 0, far: 0 };
  for (const file of readdirSync(sceneDir)) {
    const scene = JSON.parse(readFileSync(path.join(sceneDir, file), "utf8"));
    scene.props = scene.props.filter((p) => !m.hasModel(p.k)); // (downloaded models aren't what is looked at here)
    const { mats } = slowMats(), w = m.buildWorld(scene, mats);
    w.group.traverse((o) => {
      if (!o.isMesh) return;
      for (const mat of [o.material].flat()) { seen.add(`${mat.map?.name ?? "plain"}:${mat.color?.getHexString()}`); seen.add(`${mat.color?.getHexString()}@${mat.roughness}@${mat.metalness}`); if (mat === mats.lampHead()) lamps++; }
      const leafy = o.isInstancedMesh && String(o.material.customProgramCacheKey?.()).startsWith("leafy");
      if (leafy && !o.instanceColor) plainLeaves.push(`${file} ${o.material.customProgramCacheKey()}`);
      if (leafy && o.instanceColor) for (let i = 0; i < o.count; i += 7) {
        o.getColorAt(i, c); c.getHSL(hsl); leaves++;
        const kind = o.geometry.attributes.position.count > 400 ? "near" : "far";
        if (hsl.h > 0.19 && hsl.h < 0.29 && hsl.s > 0.3 && hsl.s < 0.56 && hsl.l > 0.2 && hsl.l < 0.42) green[kind]++; else other[kind]++;
      }
    });
    w.dispose();
  }
  assert.deepEqual(LAYERS.filter((k) => !seen.has(k)), []);
  assert.ok(lamps > 0, "street lamps have their heads");
  assert.deepEqual([...new Set(plainLeaves)], [], "every tree's leaves are given a green of their own");
  for (const k of ["near", "far"]) assert.ok(green[k] > 1000 && green[k] > 9 * other[k], `${k}: ${green[k]} green, ${other[k]} not (those in blossom)`);
});
check("roads: a ribbon knows how far across it each point is, so its edges can crumble; other flat shapes have no edge", () => {
  const b = new m.FlatBuilder(0, 1);
  b.ribbon([[0, 0], [10, 0]], 2, false);
  const g = b.build(), side = g.attributes.side, pos = g.attributes.position;
  assert.equal(side.count, pos.count);
  // one edge is +1 and the other -1 (so the middle of the road, between them, is 0 and stays whole)
  for (let i = 0; i < pos.count; i++) assert.ok(Math.abs(side.getX(i) - pos.getZ(i)) < 1e-6, `at z ${pos.getZ(i)} side ${side.getX(i)}`);
  assert.deepEqual([...new Set([...side.array])].sort(), [-1, 1]);
  // and the whole width is there: 10 long by 2 wide
  let area = 0;
  for (let i = 0; i < pos.count; i += 3) area += Math.abs((pos.getX(i + 1) - pos.getX(i)) * (pos.getZ(i + 2) - pos.getZ(i)) - (pos.getX(i + 2) - pos.getX(i)) * (pos.getZ(i + 1) - pos.getZ(i))) / 2;
  assert.ok(!g.index && Math.abs(area - 20) < 1e-6, `area ${area}`);
  const joint = new m.FlatBuilder(0, 1);
  joint.ribbon([[0, 0], [10, 0], [10, 10]], 2);
  const js = joint.build().attributes.side, jp = joint.build().attributes.position;
  for (let i = 0; i < jp.count; i++) { const x = jp.getX(i), z = jp.getZ(i), d = Math.min(Math.hypot(x, z), Math.hypot(x - 10, z), Math.hypot(x - 10, z - 10)); if (d < 1e-6) assert.equal(js.getX(i), 0, "the middle of a round joint"); }
  assert.ok([...js.array].every((v) => v >= -1 && v <= 1));
  // the round joint at the bend and the round ends crumble at their rims like the straight edges
  let rims = 0;
  for (let i = 0; i < jp.count; i++) { const x = jp.getX(i), z = jp.getZ(i); for (const [px, pz] of [[0, 0], [10, 0], [10, 10]]) if (Math.abs(Math.hypot(x - px, z - pz) - 1) < 1e-6) { assert.equal(Math.abs(js.getX(i)), 1, `rim at ${x},${z}`); rims++; } }
  assert.ok(rims >= 3 * 14, `${rims}`);
  const flat = new m.FlatBuilder(0, 1);
  flat.polygon(box(0, 0, 4, 4)); flat.rect(5, 5, 6, 6); flat.disc(8, 8, 1);
  assert.ok([...flat.build().attributes.side.array].every((v) => v === 0));
});
check("roads: worn tarmac breaks up along its edges, in three's own shader, and nowhere else", () => {
  const { mats } = slowMats(), road = m.crumbling(mats.surface("tarmac", { polygonOffset: 4 }).clone()), sh = stdShader();
  const [, said] = quiet(() => road.onBeforeCompile(sh));
  assert.deepEqual(said, []);
  assert.ok(/attribute float side/.test(sh.vertexShader) && /vRoadSide = side/.test(sh.vertexShader));
  assert.ok(/abs\(vRoadSide\)/.test(sh.fragmentShader) && /discard/.test(sh.fragmentShader.split("abs(vRoadSide)")[1].slice(0, 300)));
  assert.ok(sh.fragmentShader.includes("if (abs(vRoadSide) > 0.78 + 0.22 * ("), "only the outer fifth or so of each side breaks up: the middle of the road is never thrown away");
  assert.equal(road.customProgramCacheKey(), "crumbling");
  const used = (over) => { const { mats } = slowMats(), w = m.buildWorld(blank({ width: 40, height: 40, features: [{ k: "road", p: [[2, 10], [38, 10]], w: 2 }, { k: "asphalt", p: box(20, 20, 30, 30) }], ...over }), mats), keys = []; w.group.traverse((o) => { if (o.isMesh && o.material.map?.name === "tarmac") keys.push(o.material.customProgramCacheKey()); }); w.dispose(); return keys.sort(); };
  assert.deepEqual(used({ cover: coverOf(20, 20, () => 105) }).filter((k) => k === "crumbling").length, 1, "the campus's roads, not its car parks");
  assert.equal(used({}).filter((k) => k === "crumbling").length, 0, "a town's roads have kerbs");
});
check("textures: nothing in the folder is left over from a surface no longer used", () => {
  const named = new Set(["leaf"]);
  for (const f of readdirSync(path.join(lib, "world3d"))) for (const [, n] of readFileSync(path.join(lib, "world3d", f), "utf8").matchAll(/(?:surface\(|texture\(|tex: |roofTex: )[`'](\w+)/g)) named.add(n);
  for (const f of readdirSync(texDir)) assert.ok(named.has(f.replace(/(-n|-orm)?\.(jpg|png)$/, "")), `${f} is used nowhere`);
});
check("grass: blades take their height and their dryness from the mask", () => {
  const mask = m.groundMask(blank({ cover: coverOf(10, 5, (x) => (x < 5 ? 105 : 255)) })), g = new m.Grass(mask), sh = stdShader();
  g.mesh.material.onBeforeCompile(sh);
  const t = sh.uniforms.tMask.value;
  assert.ok(t.format === m.THREE.RGFormat && t.image.data.length === mask.w * mask.h * 2);
  const i = 5 * mask.w + 6, j = 5 * mask.w + 34;
  assert.deepEqual([t.image.data[i * 2], t.image.data[i * 2 + 1]], [mask.grass[i], mask.cover[i]]);
  assert.ok(t.image.data[j * 2 + 1] === 255 && t.image.data[i * 2 + 1] < 140);
  assert.ok(/\.g\b/.test(sh.vertexShader.split("tMask, ")[1].slice(0, 500)), "the shader reads the dryness");
  const vs = sh.vertexShader;
  assert.ok(vs.includes("float tall = mk.r, lush = smoothstep(0.5, 0.8, mk.g);"), "red is how tall the blade stands there (none on tarmac, roofs or bare earth), green how lush");
  assert.ok(/\btall\b/.test(vs.split("float tall = mk.r")[1].split("vGrass =")[0]), "and the blade is scaled by it");
  assert.ok(vs.includes("vGrass = mix(straw, green, lush) *"), "straw where it is dry, green where it is lush");
  assert.equal(sh.uniforms.uBeyond.value, mask.beyond);
  assert.ok(!/vec2\(1\.0, 0\.62\)/.test(sh.vertexShader) && sh.vertexShader.includes(`mk = mix(mk, vec2(1.0, uBeyond), smoothstep(0.0, ${m.EDGE_EASE}.0, max(max(past.x, past.y), 0.0)));`), "past the edge the blades ease into what lies beyond, with no line");
  const plain = new m.Grass(m.groundMask(blank())), sh2 = stdShader(); plain.mesh.material.onBeforeCompile(sh2);
  assert.equal(sh2.uniforms.uBeyond.value, 1); plain.dispose();
  g.dispose();
});
check("leaves: the trees wear photographed fronds once they arrive, and painted ones until then or if they never do", () => {
  const asked = [], load = (url, ok, bad) => asked.push({ url, ok, bad });
  m.releaseFoliageTextures(true);
  const t = m.leafTexture(load), painted = t.image;
  assert.equal(m.leafTexture(load), t);
  assert.ok(asked.length === 1 && asked[0].url.endsWith("/world3d/tex/leaf.png"));
  const v = t.version; let freed = 0; t.addEventListener("dispose", () => freed++);
  asked[0].bad(new Error("offline"));
  assert.ok(t.image === painted && t.version === v);
  m.releaseFoliageTextures(true);
  const again = [], t2 = m.leafTexture((url, ok, bad) => again.push({ ok })), pic = { width: 512, height: 512 }, v2 = t2.version;
  let freed2 = 0; t2.addEventListener("dispose", () => freed2++);
  again[0].ok(pic);
  assert.ok(t2.image === pic && t2.version > v2 && freed2 === 1, "the painted card's copy is freed: the photograph is another size");
  assert.equal(t2.colorSpace, m.THREE.SRGBColorSpace);
  m.releaseFoliageTextures(true);
  const late = [], t3 = m.leafTexture((url, ok) => late.push(ok)), was = t3.image;
  m.releaseFoliageTextures(true);
  late[0]({ width: 512, height: 512 });
  assert.equal(t3.image, was, "a picture that comes after the card was dropped is dropped too");
  m.releaseFoliageTextures(true);
});

console.log(`${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
if (failed) process.exitCode = 1;
