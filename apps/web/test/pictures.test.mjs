// What the space page waits for before it shows a place (lib/pictures.ts).
// Run: node --experimental-strip-types apps/web/test/pictures.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pictures from "../lib/pictures.ts";
const { pictureLoader, waitsForPictures } = pictures;

let passed = 0;
let failed = 0;
async function check(name, fn) { try { await fn(); passed++; console.log(`ok ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split("\n")[0]}`); } }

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

await check("someone in 2D, or without WebGL, never waits for the 3D scene file", () => {
  const at = (over) => pictures.waitsForScene({ sceneChecked: false, glOk: true, prefer3d: true, ...over });
  assert.equal(at({}), true);
  assert.equal(at({ prefer3d: false }), false);
  assert.equal(at({ glOk: false }), false);
  for (const prefer3d of [true, false]) assert.equal(at({ sceneChecked: true, prefer3d }), false);
});

await check("the backdrop is the 3D one where it can be, and the flat map when its code doesn't load", async () => {
  const Flat = () => "flat", Deep = () => "3d";
  assert.equal(await pictures.backdrop(false, async () => Deep, Flat), Deep);
  assert.equal(await pictures.backdrop(false, () => Promise.reject(new Error("ChunkLoadError")), Flat), Flat);
});

await check("phones and people who ask for less motion don't download the 3D code", async () => {
  let asked = 0;
  assert.equal(await pictures.backdrop(true, async () => { asked++; }, "flat"), "flat");
  assert.equal(asked, 0);
});

await check("the landing and sign-in pages use the backdrop that can't fail", () => {
  for (const f of ["../app/page.tsx", "../components/auth/AuthShell.tsx"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.match(src, /<Backdrop /); assert.doesNotMatch(src, /import\(.*Campus3D/);
  }
});

console.log(`${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
if (failed) process.exitCode = 1;
