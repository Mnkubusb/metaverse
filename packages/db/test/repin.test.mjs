// Where pinned notes go when a space is rebuilt from a newer map (scripts/repin.js).
// Run: node packages/db/test/repin.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { repinNotes } = createRequire(import.meta.url)("../scripts/repin.js");

let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`ok ${name}`); }

const note = (id, elementId, x, y, area) => ({ id, board: { elementId, x, y, area } });
const board = (id, elementId, x, y, area) => ({ id, elementId, x, y, area });
const NB = "campus-notice-board", HOSTELS = "campus-sign-hostels", WELCOME = "campus-sign-welcome";

check("a board that didn't change keeps its notes", () => {
  const out = repinNotes([note("n1", NB, 13, 10, "in-civil-dept")],
    [board("b0", NB, 2, 2, "in-civil-dept"), board("b1", NB, 13, 10, "in-civil-dept")]);
  assert.equal(out.get("n1"), "b1");
});

check("a board that moved: the nearest of the same kind in the same area", () => {
  const out = repinNotes([note("n1", HOSTELS, 110, 136, "main")],
    [board("w", WELCOME, 111, 136, "main"), board("far", HOSTELS, 300, 300, "main"), board("near", HOSTELS, 139, 257, "main")]);
  assert.equal(out.get("n1"), "near");
});

check("a floor that no longer exists: the same kind on the building's ground floor", () => {
  const out = repinNotes([note("n1", NB, 13, 10, "in-civil-dept-2f"), note("n2", NB, 5, 5, "in-civil-dept-1f")],
    [board("main-nb", NB, 50, 50, "main"), board("ground", NB, 13, 10, "in-civil-dept")]);
  assert.equal(out.get("n1"), "ground");
  assert.equal(out.get("n2"), "ground");
});

check("a building with no board left: the same kind outdoors", () => {
  const out = repinNotes([note("n1", NB, 3, 3, "in-workshop")],
    [board("other-room", NB, 3, 3, "in-canteen"), board("outside", NB, 80, 80, "main")]);
  assert.equal(out.get("n1"), "outside");
});

check("no board of that kind anywhere: the nearest board of any kind, same area first", () => {
  const out = repinNotes([note("n1", HOSTELS, 10, 10, "main")],
    [board("w-far", WELCOME, 90, 90, "main"), board("w-near", WELCOME, 12, 10, "main")]);
  assert.equal(out.get("n1"), "w-near");
});

check("no boards at all: the note has nowhere to go", () => {
  assert.equal(repinNotes([note("n1", NB, 1, 1, "main")], []).size, 0);
});

console.log(`${passed} checks passed`);
