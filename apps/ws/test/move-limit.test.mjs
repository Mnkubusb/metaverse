// Plain-node test for the move rate limit in src/rateLimit.ts.
// Run with:  node apps/ws/test/move-limit.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = mkdtempSync(path.join(tmpdir(), "ratelimit-test-"));
const out = path.join(outDir, "rateLimit.mjs");
execFileSync(
    path.join(here, "..", "node_modules", ".bin", "esbuild"),
    [path.join(here, "..", "src", "rateLimit.ts"), "--bundle", "--format=esm", "--platform=node", `--outfile=${out}`],
    { stdio: ["ignore", "ignore", "inherit"] }
);
const { RateLimiter } = await import(pathToFileURL(out).href);
rmSync(outDir, { recursive: true, force: true });

// same settings as moveRateLimiter(), on a clock we control
const limiter = (t0 = 0) => new RateLimiter(3, 60, t0);
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`); };

check("two moves sent 100 ms apart but arriving together are both taken", () => {
    const l = limiter();
    assert.equal(l.take(1000), true);
    assert.equal(l.take(1000), true);
});

check("steady glide steps (one per 100 ms) are never refused", () => {
    const l = limiter();
    for (let t = 1000; t < 11000; t += 100) assert.equal(l.take(t), true, `at ${t}`);
});

check("a delayed burst after steady steps is taken", () => {
    const l = limiter();
    for (let t = 1000; t < 2000; t += 100) l.take(t);
    // a 150 ms stall: three moves then arrive at once
    assert.equal(l.take(2150), true);
    assert.equal(l.take(2150), true);
    assert.equal(l.take(2150), true);
});

check("a flood is cut to one move per 60 ms", () => {
    const l = limiter();
    let taken = 0;
    for (let t = 1000; t < 2000; t += 5) if (l.take(t)) taken++;
    // the burst of 3, then about 1000 / 60 more
    assert.ok(taken <= 3 + Math.ceil(1000 / 60), `took ${taken}`);
    assert.ok(taken >= 15, `took ${taken}`);
});

check("a clock going backwards does not mint moves", () => {
    const l = limiter(1000);
    l.take(1000); l.take(1000); l.take(1000);
    assert.equal(l.take(500), false);
});

console.log(`\n${passed}/${passed} checks passed`);
