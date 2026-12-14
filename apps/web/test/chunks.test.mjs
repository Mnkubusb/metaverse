// The 2D background's chunk bookkeeping (lib/chunks.ts).
// Run: node --experimental-strip-types apps/web/test/chunks.test.mjs
import assert from "node:assert/strict";
import { ChunkCache, chunkRange } from "../lib/chunks.ts";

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

console.log(`${passed} checks passed`);
