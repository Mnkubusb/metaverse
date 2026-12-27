// The 2D background's chunk bookkeeping (lib/chunks.ts).
// Run: node --experimental-strip-types apps/web/test/chunks.test.mjs
import assert from "node:assert/strict";
import { ChunkCache, chunkRange, frameChunks } from "../lib/chunks.ts";

let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`ok ${name}`); }

const SPAN = 1024; // 32 tiles of 32 px

check("view inside one chunk", () => {
  assert.deepEqual(chunkRange(100, 100, 500, 400, SPAN, 12, 12), { c0: 0, c1: 0, r0: 0, r1: 0 });
});

check("view across a chunk border takes both", () => {
  assert.deepEqual(chunkRange(900, 1000, 300, 100, SPAN, 12, 12), { c0: 0, c1: 1, r0: 0, r1: 1 });
});

check("a view ending exactly on a border doesn't take the next chunk", () => {
  assert.deepEqual(chunkRange(0, 0, 1024, 2048, SPAN, 12, 12), { c0: 0, c1: 0, r0: 0, r1: 1 });
});

check("clamped to the map, including a partial last chunk", () => {
  // 362 tiles = 11 full chunks and a 10-tile one: 12 columns
  const cols = Math.ceil(362 / 32);
  assert.equal(cols, 12);
  assert.deepEqual(chunkRange(-500, -500, 100000, 100000, SPAN, cols, 12), { c0: 0, c1: 11, r0: 0, r1: 11 });
  assert.deepEqual(chunkRange(361 * 32, 0, 32, 32, SPAN, cols, 12), { c0: 11, c1: 11, r0: 0, r1: 0 });
});

check("an element over a border is listed in every chunk it touches", () => {
  // a 6x6 forest block at tile (30, 30)
  assert.deepEqual(chunkRange(30 * 32, 30 * 32, 6 * 32, 6 * 32, SPAN, 12, 12), { c0: 0, c1: 1, r0: 0, r1: 1 });
});

check("least recently used chunks go first, and are released", () => {
  const released = [];
  const cache = new ChunkCache(2, (v) => released.push(v));
  cache.set(1, "a"); cache.set(2, "b"); cache.set(3, "c");
  cache.get(1); // 1 is now newer than 2
  cache.evict(new Set());
  assert.deepEqual(released, ["b"]);
  assert.equal(cache.size, 2);
  assert.ok(cache.has(1) && cache.has(3) && !cache.has(2));
});

check("chunks in view are never evicted, however small the cap", () => {
  const released = [];
  const cache = new ChunkCache(1, (v) => released.push(v));
  for (const k of [1, 2, 3, 4]) cache.set(k, `c${k}`);
  cache.evict(new Set([1, 2, 3]));
  assert.deepEqual(released, ["c4"]); // the only one out of view goes, though it's the newest
  assert.equal(cache.size, 3);        // over the cap of 1: everything left is on screen
  cache.evict(new Set([2, 3]));
  assert.deepEqual(released, ["c4", "c1"]);
  assert.equal(cache.size, 2);
});

check("replacing a chunk releases the old one; clear releases all", () => {
  const released = [];
  const cache = new ChunkCache(5, (v) => released.push(v));
  cache.set(1, "old"); cache.set(1, "new"); cache.set(2, "x");
  assert.deepEqual(released, ["old"]);
  cache.clear();
  assert.deepEqual(released.sort(), ["new", "old", "x"]);
  assert.equal(cache.size, 0);
});

// the renderer's frame: in-view chunks plus a one-chunk ring around them, on a 12x12 map
function frameKeys(sx, sy, sw, sh) {
  const { c0, c1, r0, r1 } = chunkRange(sx, sy, sw, sh, SPAN, 12, 12);
  const inView = [], ring = [];
  for (let r = r0 - 1; r <= r1 + 1; r++) for (let c = c0 - 1; c <= c1 + 1; c++) {
    if (c < 0 || r < 0 || c >= 12 || r >= 12) continue;
    (c >= c0 && c <= c1 && r >= r0 && r <= r1 ? inView : ring).push(r * 12 + c);
  }
  return [inView, ring];
}

for (const [name, cap, w, h] of [["phone across a chunk corner", 12, 390, 844], ["tablet", 12, 1024, 1366],
  ["4K across a chunk corner", 30, 3840, 2160], ["1080p", 30, 1920, 1080]]) {
  check(`a steady view stops rendering: ${name}`, () => {
    const cache = new ChunkCache(cap, () => {});
    let renders = 0;
    const [inView, ring] = frameKeys(5 * SPAN - w / 2, 5 * SPAN - h / 2, w, h);
    for (let f = 0; f < 200; f++) {
      const before = renders;
      const out = frameChunks(cache, inView, ring, 2, (k) => { renders++; return `c${k}`; });
      if (f >= 40) assert.equal(renders, before, `frame ${f} rendered again`);
      if (f >= 40) assert.ok([...out.values()].every(Boolean), "every chunk in view is drawn");
    }
    assert.ok(renders <= inView.length + ring.length);
  });
}

for (const [name, cap, w, h] of [["1080p", 30, 1920, 1080], ["1440p", 30, 2560, 1440], ["phone", 12, 390, 844]]) {
  check(`walking: chunks are drawn ahead, not as they come into view (${name})`, () => {
    const cache = new ChunkCache(cap, () => {});
    let late = 0, shown = 0;
    // walk east then south across the 12x12 map at 4 px a frame (a run is ~6 px)
    const path = [];
    for (let x = w / 2; x < 11 * SPAN - w / 2; x += 4) path.push([x, 2 * SPAN]);
    for (let y = 2 * SPAN; y < 11 * SPAN - h / 2; y += 4) path.push([path.at(-1)[0], y]);
    path.forEach(([cx, cy], f) => {
      const [inView, ring] = frameKeys(cx - w / 2, cy - h / 2, w, h);
      const out = frameChunks(cache, inView, ring, 2, (k) => `c${k}`);
      if (f > 30) { shown += out.size; late += [...out.values()].filter((v) => v === undefined).length; }
      assert.ok(cache.size <= Math.max(cap, inView.length + 2));
    });
    assert.equal(late, 0, `${late} of ${shown} chunk draws showed plain ground`);
  });
}

check("a chunk that can't be drawn isn't cached and is tried again", () => {
  const cache = new ChunkCache(30, () => { throw new Error("nothing to release"); });
  let fail = true;
  const out = frameChunks(cache, [1], [], 2, () => (fail ? undefined : "ok"));
  assert.equal(out.get(1), undefined);
  assert.equal(cache.size, 0);
  fail = false;
  assert.equal(frameChunks(cache, [1], [], 2, () => "ok").get(1), "ok");
});

check("at most `budget` chunks are rendered in one frame", () => {
  const cache = new ChunkCache(30, () => {});
  let renders = 0;
  const [inView, ring] = frameKeys(0, 0, 3840, 2160);
  const out = frameChunks(cache, inView, ring, 2, (k) => { renders++; return k; });
  assert.equal(renders, 2);
  assert.equal([...out.values()].filter((v) => v === undefined).length, inView.length - 2); // the rest wait
});

console.log(`${passed} checks passed`);
