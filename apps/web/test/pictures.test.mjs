// What the space page waits for before it shows a place (lib/pictures.ts).
// Run: node --experimental-strip-types apps/web/test/pictures.test.mjs
import assert from "node:assert/strict";
import { pictureLoader, waitsForPictures } from "../lib/pictures.ts";

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log(`ok ${name}`); }

const state = (over) => ({ view3d: true, indoors: false, artReady: false, propsReady: false, ...over });

await check("the 2D map waits for all its pictures, indoors and out", () => {
  for (const indoors of [false, true]) {
    assert.equal(waitsForPictures(state({ view3d: false, indoors, propsReady: true })), true);
    assert.equal(waitsForPictures(state({ view3d: false, indoors, artReady: true })), false);
  }
});

await check("3D outdoors waits for its props only", () => {
  assert.equal(waitsForPictures(state()), true);
  assert.equal(waitsForPictures(state({ propsReady: true })), false);
  assert.equal(waitsForPictures(state({ artReady: true })), false); // (all of them includes the props)
});

await check("3D indoors waits for the room's pictures: boards and posters are drawn from them", () => {
  assert.equal(waitsForPictures(state({ indoors: true, propsReady: true })), true);
  assert.equal(waitsForPictures(state({ indoors: true, artReady: true })), false);
});

await check("going to 2D mid-load, or 3D failing mid-load, waits again", () => {
  const playing = state({ propsReady: true });
  assert.equal(waitsForPictures(playing), false);
  assert.equal(waitsForPictures({ ...playing, view3d: false }), true);
});

/** A stand-in for Image that loads when told to. */
function fakes() {
  const made = [];
  const make = () => {
    const on = { load: [], error: [] };
    const img = { complete: false, naturalWidth: 0, addEventListener: (k, f) => on[k].push(f),
      finish(ok = true) { this.complete = true; this.naturalWidth = ok ? 8 : 0; (ok ? this.onload : this.onerror)?.(); on[ok ? "load" : "error"].forEach((f) => f()); } };
    made.push(img);
    return img;
  };
  return { made, make };
}
const settled = async (p) => { let done = false; p.then(() => { done = true; }); await new Promise((r) => setTimeout(r)); return done; };

await check("two askers for a picture still loading both get it, from one download", async () => {
  const { made, make } = fakes(), load = pictureLoader(new Map(), make);
  const a = load("/a.png"), b = load("/a.png");
  assert.equal(made.length, 1);
  assert.equal(made[0].src, "/a.png");
  assert.deepEqual([await settled(a), await settled(b)], [false, false]);
  made[0].finish();
  assert.deepEqual([await settled(a), await settled(b)], [true, true]);
});

await check("a broken picture doesn't hold anyone up, and a loaded one answers at once", async () => {
  const { made, make } = fakes(), load = pictureLoader(new Map(), make);
  const a = load("/gone.png"), b = load("/gone.png");
  made[0].finish(false);
  assert.deepEqual([await settled(a), await settled(b)], [true, true]);
  assert.equal(await settled(load("/gone.png")), true);
  assert.equal(made.length, 1);
});

console.log(`${passed} checks passed`);
