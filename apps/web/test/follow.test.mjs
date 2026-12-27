// Plain-node test for apps/web/lib/follow.ts (the glide's tile-follow step).
// Node 22.18+ runs the TypeScript module directly (type stripping).
//
// Run with:  node apps/web/test/follow.test.mjs
import assert from "node:assert/strict";
import { FOLLOW_STEP_MS, followStep, moveBody } from "../lib/follow.ts";

const grid = (rows) => {
    const at = (x, y) => rows[y]?.[x];
    return {
        walkable: (x, y) => at(x, y) !== undefined && at(x, y) !== "#",
        isDoor: (x, y) => at(x, y) === "D",
    };
};
const still = { x: 0, y: 0 };
let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };

test("steps stay clear of the server's 60 ms move limit", () => {
    assert.ok(FOLLOW_STEP_MS >= 90);
});

test("nothing to do while the body is over its tile", () => {
    const g = grid(["...", "...", "..."]);
    assert.equal(followStep({ x: 1, y: 1 }, { x: 1.4, y: 0.6 }, { x: 1, y: -1 }, g.walkable, g.isDoor), null);
});

test("one tile along the axis the body moved on", () => {
    const g = grid(["...", "...", "..."]);
    assert.deepEqual(followStep({ x: 1, y: 1 }, { x: 1.6, y: 1 }, { x: 2, y: 0 }, g.walkable, g.isDoor), { x: 2, y: 1 });
    assert.deepEqual(followStep({ x: 1, y: 1 }, { x: 1, y: 0.4 }, { x: 0, y: -2 }, g.walkable, g.isDoor), { x: 1, y: 0 });
});

test("every result is a single four-way step", () => {
    const g = grid(["....", "....", "....", "...."]);
    for (let i = 0; i < 400; i++) {
        const tile = { x: 1 + (i % 2), y: 1 + ((i >> 1) % 2) };
        const body = { x: tile.x + ((i * 37) % 160) / 100 - 0.8, y: tile.y + ((i * 53) % 160) / 100 - 0.8 };
        const r = followStep(tile, body, { x: Math.cos(i), y: Math.sin(i) }, g.walkable, g.isDoor);
        if (r === null || r === "stuck") continue;
        assert.equal(Math.abs(r.x - tile.x) + Math.abs(r.y - tile.y), 1, JSON.stringify({ tile, body, r }));
        assert.ok(g.walkable(r.x, r.y));
    }
});

test("diagonal: the axis crossed first goes first", () => {
    const g = grid(["...", "...", "..."]);
    // far past the x edge, just over the y edge, same speed: x was crossed first
    assert.deepEqual(followStep({ x: 0, y: 0 }, { x: 0.9, y: 0.55 }, { x: 1, y: 1 }, g.walkable, g.isDoor), { x: 1, y: 0 });
    assert.deepEqual(followStep({ x: 0, y: 0 }, { x: 0.55, y: 0.9 }, { x: 1, y: 1 }, g.walkable, g.isDoor), { x: 0, y: 1 });
});

test("diagonal past a door: goes round it instead of through it", () => {
    // tile (0,1), body cutting down-right to (1,2); (1,1) is a door, (0,2) is open
    const g = grid(["...", ".D.", "..."]);
    const r = followStep({ x: 0, y: 1 }, { x: 0.8, y: 1.8 }, { x: 1, y: 1 }, g.walkable, g.isDoor);
    assert.deepEqual(r, { x: 0, y: 2 });
});

test("a door is stepped on when the body walks onto it", () => {
    const g = grid(["...", ".D.", "..."]);
    assert.deepEqual(followStep({ x: 0, y: 1 }, { x: 0.7, y: 1 }, { x: 2, y: 0 }, g.walkable, g.isDoor), { x: 1, y: 1 });
});

test("no legal step (corner cut past a wall and a door): stuck", () => {
    const g = grid(["...", ".D.", "#.."]);
    assert.equal(followStep({ x: 0, y: 1 }, { x: 0.8, y: 1.8 }, { x: 1, y: 1 }, g.walkable, g.isDoor), "stuck");
});

test("diagonal next to a wall: steps by the open side", () => {
    const g = grid(["..", "#."]);
    assert.deepEqual(followStep({ x: 0, y: 0 }, { x: 0.6, y: 0.9 }, { x: 1, y: 1 }, g.walkable, g.isDoor), { x: 1, y: 0 });
});

test("moveBody: moves freely where it's open", () => {
    const g = grid(["...", "...", "..."]);
    const r = moveBody({ x: 1, y: 1 }, { x: 2, y: -1 }, 0.1, g.walkable, 0.22);
    assert.ok(Math.abs(r.rx - 1.2) < 1e-9 && Math.abs(r.ry - 0.9) < 1e-9);
    assert.deepEqual([r.vx, r.vy], [2, -1]);
});

test("moveBody: stops short of a wall and loses that axis's speed", () => {
    const g = grid(["..#", "..#", "..#"]);
    let b = { x: 1, y: 1 }, v = { x: 3, y: 0 };
    for (let i = 0; i < 20; i++) { const r = moveBody(b, v, 1 / 60, g.walkable, 0.22); b = { x: r.rx, y: r.ry }; v = { x: r.vx, y: r.vy }; }
    assert.ok(Math.abs(b.x - 1.22) < 1e-9, String(b.x));
    assert.equal(v.x, 0);
});

test("moveBody: slides along a wall when moving diagonally into it", () => {
    const g = grid(["###", "...", "..."]);
    const r = moveBody({ x: 1, y: 1 }, { x: 2, y: -2 }, 0.2, g.walkable, 0.22);
    assert.ok(r.rx > 1.3, "kept moving along x");
    assert.ok(Math.abs(r.ry - 0.78) < 1e-9, String(r.ry));
    assert.equal(r.vy, 0);
});

test("moveBody: a body already leaning past reach isn't pushed back through", () => {
    const g = grid(["..#"]);
    const r = moveBody({ x: 1.3, y: 0 }, { x: 1, y: 0 }, 0.1, g.walkable, 0.22);
    assert.ok(Math.abs(r.rx - 1.3) < 1e-9);
});

console.log(`\n${n} checks passed`);
