// What the space page says about the room you are in (lib/places.ts).
// Run: node --experimental-strip-types apps/web/test/rooms.test.mjs
import assert from "node:assert/strict";
import * as places from "../lib/places.ts";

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
console.log(`${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
