// Where pinned notes go when a space is rebuilt from a newer map (scripts/repin.js).
// Run: node packages/db/test/repin.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
const { repinNotes, BOARD_ELEMENT_IDS, MAX_NOTES_PER_BOARD } = createRequire(import.meta.url)("../scripts/repin.js");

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

check("a floor that no longer exists: the nearest floor below that has a board", () => {
  // Visvesvaraya Hall: the board is on 1f only, and there is no ground-floor area
  const out = repinNotes([note("n1", NB, 4, 4, "in-visvesvaraya-hall-2f"), note("n2", NB, 4, 4, "in-civil-dept-2f")],
    [board("hostels", HOSTELS, 4, 4, "main"), board("hall-1f", NB, 9, 9, "in-visvesvaraya-hall-1f"),
     board("civil", NB, 4, 4, "in-civil-dept"), board("civil-1f", NB, 9, 9, "in-civil-dept-1f"),
     board("civil-3f", NB, 4, 4, "in-civil-dept-3f")]);
  assert.equal(out.get("n1"), "hall-1f");
  assert.equal(out.get("n2"), "civil-1f"); // below before above, nearest before farther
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

check("a board never gets more than the cap; extra notes spill over, the oldest dropped last", () => {
  const notes = [];
  for (let i = 0; i < 5; i++) notes.push({ ...note(`a${i}`, NB, 1, 1, "in-x-1f"), createdAt: new Date(2026, 0, i + 1) });
  for (let i = 0; i < 5; i++) notes.push({ ...note(`b${i}`, NB, 1, 1, "in-x-2f"), createdAt: new Date(2026, 1, i + 1) });
  const out = repinNotes(notes, [board("ground", NB, 1, 1, "in-x"), board("outside", NB, 50, 50, "main")], 4);
  const on = (id) => [...out].filter(([, b]) => b === id).map(([n]) => n);
  assert.deepEqual(on("ground").sort(), ["b1", "b2", "b3", "b4"]); // the newest
  assert.equal(on("outside").length, 4);
  assert.equal(out.size, 8);
  assert.ok(!out.has("a0") && !out.has("a1"));  // the two oldest had nowhere left
});

check("a board's own notes keep their place ahead of newer notes moved onto it", () => {
  const notes = [
    { ...note("own-old", NB, 1, 1, "in-x"), createdAt: new Date(2025, 0, 1) },
    { ...note("moved-new", NB, 1, 1, "in-x-1f"), createdAt: new Date(2026, 0, 1) },
  ];
  const out = repinNotes(notes, [board("ground", NB, 1, 1, "in-x"), board("outside", NB, 9, 9, "main")], 1);
  assert.equal(out.get("own-old"), "ground");
  assert.equal(out.get("moved-new"), "outside");
});

check("board ids and the per-board cap match the API and the web client", () => {
  const api = fs.readFileSync(new URL("../../../apps/http/src/routes/v1/notices.ts", import.meta.url), "utf8");
  const web = fs.readFileSync(new URL("../../../apps/web/lib/interactions.ts", import.meta.url), "utf8");
  const ids = JSON.parse(/BOARD_ELEMENT_IDS = (\[[^\]]*\])/.exec(api)[1]);
  assert.deepEqual(ids, BOARD_ELEMENT_IDS);
  assert.equal(Number(/MAX_NOTES_PER_BOARD = (\d+)/.exec(api)[1]), MAX_NOTES_PER_BOARD);
  for (const id of ids) assert.ok(web.includes(`"${id}"`) || web.includes(`'${id}'`), `${id} missing in interactions.ts`);
});

console.log(`${passed} checks passed`);
