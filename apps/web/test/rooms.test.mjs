// What the space page says about the room you are in (lib/places.ts).
// Run: node --experimental-strip-types apps/web/test/rooms.test.mjs
import assert from "node:assert/strict";
import * as places from "../lib/places.ts";
import * as use from "../lib/interactions.ts";

let passed = 0, failed = 0;
function check(name, fn) { try { fn(); passed++; console.log(`ok ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split("\n")[0]}`); } }
const mat = (id, area) => ({ element: { id: `campus-${id}` }, to: area ? { area, x: 1, y: 1 } : null });

check("a room with a way outside says so", () => {
  const t = places.roomHint("in-canteen", [mat("door-out", "main"), mat("chair")], false);
  assert.match(t, /green mat/); assert.match(t, /outside/); assert.doesNotMatch(t, /upstairs|corridor/);
});
check("a room off the corridor leads back to the corridor, not outside", () => {
  const t = places.roomHint("in-civil-dept", [mat("door-out", "in-main-building"), mat("stairs-up", "in-civil-dept-1f")], false);
  assert.match(t, /corridor/); assert.doesNotMatch(t, /outside/); assert.match(t, /upstairs/);
});
check("the corridor names its doors", () => {
  const t = places.roomHint("in-main-building", [mat("door-out", "main"), mat("door-in", "in-civil-dept"), mat("stairs-up", "in-main-building-1f")], false);
  assert.match(t, /door/i); assert.match(t, /outside/); assert.match(t, /upstairs/);
});
check("upstairs it is the stairs, on touch screens it is stepping", () => {
  assert.match(places.roomHint("in-civil-dept-1f", [mat("stairs-down", "in-civil-dept")], false), /stairs.*down/i);
  assert.match(places.roomHint("in-canteen", [mat("door-out", "main")], true), /^Step on/);
});
check("a room with no way out marked says nothing wrong", () => assert.equal(places.roomHint("in-x", [], false), ""));
const thing = (id, x, y, width = 1, height = 1) => ({ id: `${id}${x}`, x, y, element: { id: `campus-${id}`, width, height } });
check("tapping anything you can use by its button uses it too", () => {
  for (const id of ["notice-board", "sign-welcome", "sign-hostels", "bench", "chair", "chair-red", "seat-row", "bench-long", "sofa", "steel-bench"]) {
    const els = [thing(id, 5, 5, 2, 1)];
    assert.ok(use.findInteraction(els, 5, 6), id);
    assert.ok(use.usableAt(els, 5, 5) && use.usableAt(els, 6, 5), id);
    assert.ok(!use.usableAt(els, 7, 5) && !use.usableAt(els, 5, 6) && !use.usableAt(els, 4, 5), id);
  }
  assert.ok(!use.usableAt([thing("palm-pot", 5, 5)], 5, 5) && !use.usableAt([], 5, 5));
});
check("you sit with your back to the backrest", () => {
  const els = [thing("steel-bench", 17, 2, 2), thing("chair", 3, 4), thing("sofa", 6, 4, 2)], south = 0, north = Math.PI;
  assert.equal(use.seatFacing(els, { x: 17, y: 2 }, true), south); assert.equal(use.seatFacing(els, { x: 18, y: 2 }, true), south);
  assert.equal(use.seatFacing(els, { x: 3, y: 4 }, true), north); assert.equal(use.seatFacing(els, { x: 7, y: 4 }, true), north);
  assert.equal(use.seatFacing([thing("bench", 1, 1, 2)], { x: 1, y: 1 }, false), south);
  assert.equal(use.seatFacing(els, null, true), north); assert.equal(use.seatFacing([], { x: 9, y: 9 }, true), north); // not seated, or its seat is gone
});
check("what is placed in a room carries the name of where it leads", () => {
  const e = (to) => ({ id: "p1", x: 4, y: 2, to, element: { id: "campus-door-in", imageUrl: "/campus/a.png", width: 1, height: 2, layer: "floor" } });
  const areas = [{ id: "in-civil-dept", name: "Civil Dept" }];
  assert.deepEqual(places.placedIn([e({ area: "in-civil-dept", x: 1, y: 1 })], areas), [{ id: "p1", kind: "door-in", img: "/campus/a.png", x: 4, y: 2, w: 1, h: 2, layer: "floor", label: "Civil Dept" }]);
  for (const [to, list] of [[null, areas], [{ area: "main", x: 1, y: 1 }, areas], [{ area: "in-civil-dept", x: 1, y: 1 }, undefined]]) assert.equal(places.placedIn([e(to)], list)[0].label, undefined);
});
console.log(`${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
