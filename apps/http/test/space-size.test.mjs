// What a request to create a space may ask for (src/types).
// Run: node --experimental-strip-types apps/http/test/space-size.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { CreateSpaceSchema } from "../src/types/index.ts";

let passed = 0, failed = 0;
function check(name, fn) { try { fn(); passed++; console.log(`ok ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split("\n")[0]}`); } }
const ok = (over) => CreateSpaceSchema.safeParse({ name: "Mine", dimensions: "20x15", ...over }).success;

const dir = new URL("../../../packages/db/prisma/maps/", import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const { map } = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  check(`a space can be made from ${map.name} (${map.width}x${map.height}), as the site asks for it`, () =>
    assert.ok(ok({ dimensions: `${map.width}x${map.height}`, mapId: map.id })));
}
check("an empty space is still at most 200x200", () => {
  assert.ok(ok({ dimensions: "200x200" }) && ok({ dimensions: "1x1", mapId: "" }));
  for (const mapId of [undefined, ""]) for (const dimensions of ["201x10", "10x201", "0x10", "362x383"]) assert.ok(!ok({ dimensions, mapId }), `${dimensions} ${mapId}`);
});
check("a size that isn't one is refused with a map too", () => {
  for (const dimensions of ["", "axb", "20", "1000x20", "-1x5"]) assert.ok(!ok({ dimensions, mapId: "gec-bilaspur-campus" }), dimensions);
});

console.log(`${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
if (failed) process.exitCode = 1;
