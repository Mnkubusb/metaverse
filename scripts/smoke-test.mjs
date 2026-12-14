// End-to-end smoke test against running API + WebSocket servers and a seeded database.
// Usage: API_URL=http://localhost:3000/api/v1 WS_URL=ws://localhost:3001 node scripts/smoke-test.mjs
import assert from "node:assert/strict";

const API = process.env.API_URL ?? "http://localhost:3000/api/v1";
const WS = process.env.WS_URL ?? "ws://localhost:3001";
// Second player's server. Point it at another instance sharing the same REDIS_URL to check that
// players on different instances share one room (the Vercel / multi-instance setup).
const WS_B = process.env.WS_URL_B ?? WS;

async function call(method, path, body, token) {
    const res = await fetch(API + path, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
}

async function account(prefix) {
    const username = `${prefix}${Date.now() % 1e6}`;
    const signup = await call("POST", "/signup", { username, password: "password123", type: "admin" });
    assert.equal(signup.status, 200, "signup");
    const signin = await call("POST", "/signin", { username, password: "password123" });
    assert.equal(signin.status, 200, "signin");
    return { username, token: signin.body.token };
}

function connect(token, spaceId, url = WS) {
    const ws = new WebSocket(url);
    const inbox = [];
    ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
    const next = (type, timeout = 5000) => new Promise((resolve, reject) => {
        const started = Date.now();
        const timer = setInterval(() => {
            const i = inbox.findIndex((m) => m.type === type);
            if (i >= 0) { clearInterval(timer); resolve(inbox.splice(i, 1)[0]); }
            else if (Date.now() - started > timeout) { clearInterval(timer); reject(new Error(`timed out waiting for ${type}; inbox: ${inbox.map((m) => m.type + (m.payload?.x !== undefined ? `(${m.payload.x},${m.payload.y})` : "")).slice(-6).join(" ")}`)); }
        }, 10);
    });
    const send = (type, payload) => ws.send(JSON.stringify({ type, payload }));
    return new Promise((resolve, reject) => {
        ws.onerror = reject;
        ws.onopen = () => { send("join", { spaceId, token }); resolve({ ws, next, send }); };
    });
}

const steps = [];
const step = async (name, fn) => { await fn(); steps.push(name); console.log(`ok - ${name}`); };

const a = await account("smokeA");
const b = await account("smokeB");
let spaceId;

await step("signup never grants admin", async () => {
    assert.equal(JSON.parse(Buffer.from(a.token.split(".")[1], "base64")).role, "User");
});
await step("protected endpoints reject anonymous callers", async () => {
    assert.equal((await call("GET", "/users")).status, 401);
    assert.equal((await call("GET", "/users", null, a.token)).status, 403);
});
await step("seeded campus map, Bilaspur place maps and avatars exist", async () => {
    const maps = await call("GET", "/maps");
    for (const id of ["gec-bilaspur-campus", "arpa-riverfront", "bilaspur-junction", "kanan-pendari-zoo", "ratanpur-mahamaya", "magneto-mall"]) {
        assert.ok(maps.body.maps.some((m) => m.id === id), id);
    }
    const avatars = await call("GET", "/avatars");
    assert.ok(avatars.body.avatars.length >= 8);
});
await step("create a space from the campus map", async () => {
    const res = await call("POST", "/space", { name: "Smoke", dimensions: "76x54", mapId: "gec-bilaspur-campus" }, a.token);
    assert.equal(res.status, 200);
    spaceId = res.body.spaceId;
    const space = await call("GET", `/space/${spaceId}`, null, a.token);
    assert.ok(space.body.elements.length > 1000);
    // the 3D view picks its scene by the map the space was made from
    assert.equal(space.body.mapId, "gec-bilaspur-campus");
});

// Shortest walk between two tiles of one area, using the game's collision rules
// (wall blocks its footprint, objects block their bottom row). Returns the tiles after `from`.
function walkRoute(space, areaId, from, to) {
    const area = areaId === "main"
        ? { width: Number(space.dimensions.split("x")[0]), height: Number(space.dimensions.split("x")[1]) }
        : space.areas.find((x) => x.id === areaId);
    const blocked = new Set();
    for (const e of space.elements) {
        if ((e.area ?? "main") !== areaId) continue;
        // never walk over another door on the way (it would move us elsewhere)
        if (e.to && !(e.x === to.x && e.y === to.y)) blocked.add(`${e.x},${e.y}`);
        if (!e.element.static) continue;
        const rows = e.element.layer === "wall"
            ? Array.from({ length: e.element.height }, (_, i) => e.y + i)
            : e.element.layer === "objects" ? [e.y + e.element.height - 1] : [];
        for (const y of rows) for (let x = e.x; x < e.x + e.element.width; x++) blocked.add(`${x},${y}`);
    }
    const prev = new Map([[`${from.x},${from.y}`, null]]);
    const queue = [from];
    while (queue.length) {
        const c = queue.shift();
        if (c.x === to.x && c.y === to.y) {
            const route = [];
            for (let k = `${c.x},${c.y}`; prev.get(k); k = prev.get(k)) route.unshift({ x: Number(k.split(",")[0]), y: Number(k.split(",")[1]) });
            return route;
        }
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const n = { x: c.x + dx, y: c.y + dy }, k = `${n.x},${n.y}`;
            if (n.x < 0 || n.y < 0 || n.x >= area.width || n.y >= area.height || blocked.has(k) || prev.has(k)) continue;
            prev.set(k, `${c.x},${c.y}`);
            queue.push(n);
        }
    }
    return null;
}

const pa = await connect(a.token, spaceId);
const joinedA = await pa.next("space-joined");
// the gate (spawn) comes from the generated map, so read it rather than hard-coding tiles
const GATE = (await call("GET", `/space/${spaceId}`, null, a.token)).body.spawn;
await step("join spawns at the main gate", async () => {
    assert.deepEqual(joinedA.payload.spawn, { area: "main", x: GATE.x, y: GATE.y });
});
await step("movement is validated", async () => {
    pa.send("move", { x: GATE.x - 1, y: GATE.y });
    assert.equal((await pa.next("movement-accepted")).payload.x, GATE.x - 1);
    pa.send("move", { x: GATE.x - 1, y: GATE.y - 8 });
    assert.equal((await pa.next("movement-rejected")).payload.y, GATE.y);
});
await step("walking onto a door leads into the building and the exit mat leads back out", async () => {
    const space = (await call("GET", `/space/${spaceId}`, null, a.token)).body;
    assert.ok(space.areas.length >= 14, "the campus map has building interiors");
    const door = space.elements.find((e) => e.element.id === "campus-door-in" && e.to?.area === "in-visvesvaraya-hall");
    assert.ok(door, "the hall has a door");
    // walk from the gate to the tile below the door, then step onto it
    const route = walkRoute(space, "main", { x: GATE.x - 1, y: GATE.y }, { x: door.x, y: door.y + 1 });
    assert.ok(route, "the door is reachable from the gate");
    await new Promise((r) => setTimeout(r, 65)); // the server allows one step per 60 ms
    for (const tile of route) {
        pa.send("move", tile);
        await pa.next("movement-accepted");
        await new Promise((r) => setTimeout(r, 65));
    }
    pa.send("move", { x: door.x, y: door.y });
    const inside = (await pa.next("teleported")).payload;
    assert.equal(inside.area, "in-visvesvaraya-hall");
    assert.deepEqual({ x: inside.x, y: inside.y }, { x: door.to.x, y: door.to.y });
    // the exit mats are just below the indoor spawn
    const exit = space.elements.find((e) => e.area === "in-visvesvaraya-hall" && e.element.id === "campus-door-out");
    assert.ok(exit, "the room has an exit mat");
    const toExit = walkRoute(space, "in-visvesvaraya-hall", { x: inside.x, y: inside.y }, { x: exit.x, y: exit.y - 1 });
    for (const tile of toExit) {
        pa.send("move", tile);
        await pa.next("movement-accepted");
        await new Promise((r) => setTimeout(r, 65));
    }
    await new Promise((r) => setTimeout(r, 65)); // the server allows one step per 60 ms
    pa.send("move", { x: exit.x, y: exit.y });
    const outside = (await pa.next("teleported")).payload;
    assert.equal(outside.area, "main");
    assert.deepEqual({ x: outside.x, y: outside.y }, { x: exit.to.x, y: exit.to.y });
    // walk back to the gate so the later steps start where they expect
    await new Promise((r) => setTimeout(r, 65));
    const home = walkRoute(space, "main", { x: outside.x, y: outside.y }, { x: GATE.x - 1, y: GATE.y });
    for (const tile of home) {
        pa.send("move", tile);
        await pa.next("movement-accepted");
        await new Promise((r) => setTimeout(r, 65));
    }
});
const pb = await connect(b.token, spaceId, WS_B);
await pb.next("space-joined");
await step("presence reaches other players", async () => {
    assert.equal((await pa.next("user-joined")).payload.username, b.username);
});
await step("chat is saved and broadcast", async () => {
    pb.send("chat", { text: "  hello   campus " });
    assert.equal((await pa.next("chat")).payload.text, "hello campus");
});
await step("emotes are relayed", async () => {
    pa.send("emote", { emote: "wave" });
    assert.equal((await pb.next("emote")).payload.emote, "wave");
});
await step("direct messages reach only the recipient and are saved", async () => {
    const aId = JSON.parse(Buffer.from(a.token.split(".")[1], "base64")).userId;
    const bId = JSON.parse(Buffer.from(b.token.split(".")[1], "base64")).userId;
    pa.send("dm", { to: bId, text: " psst, meet at the canteen " });
    const got = await pb.next("dm");
    assert.equal(got.payload.text, "psst, meet at the canteen");
    assert.equal(got.payload.from, aId);
    assert.equal((await pa.next("dm")).payload.id, got.payload.id); // echoed to the sender
    pa.send("dm", { to: "nobody-with-this-id", text: "hi" });
    assert.equal((await pa.next("dm-rejected")).payload.reason, "no-user");
    const threads = await call("GET", "/dm", null, b.token);
    const t = threads.body.threads.find((x) => x.userId === aId);
    assert.equal(t.unread, 1);
    const history = await call("GET", `/dm/${aId}`, null, b.token);
    assert.equal(history.body.messages.at(-1).text, "psst, meet at the canteen");
    assert.equal((await call("GET", "/dm", null, b.token)).body.threads.find((x) => x.userId === aId).unread, 0);
});
await step("watch parties stay in sync for everyone in the space", async () => {
    pa.send("watch", { screenId: "screen-1", action: "load", url: "https://example.com/not-a-video" });
    assert.equal((await pa.next("watch-rejected")).payload.reason, "invalid");
    pa.send("watch", { screenId: "screen-1", action: "load", url: "https://youtu.be/dQw4w9WgXcQ" });
    const started = await pb.next("watch-state");
    assert.equal(started.payload.state.youtubeId, "dQw4w9WgXcQ");
    assert.equal(started.payload.state.playing, true);
    await pa.next("watch-state"); // the starter gets the same state back
    pb.send("watch", { screenId: "screen-1", action: "pause", position: 42 });
    await pb.next("watch-state");
    const paused = await pa.next("watch-state");
    assert.equal(paused.payload.state.playing, false);
    assert.equal(paused.payload.state.position, 42);
    pa.send("watch", { screenId: "screen-1", action: "stop" });
    assert.equal((await pb.next("watch-state")).payload.state, null);
});

await step("sitting needs an adjacent seat", async () => {
    pa.send("sit", { seat: { x: 10, y: 10 } }); // far away: ignored
    await assert.rejects(pb.next("pose", 600));
});
await step("notice boards: pin, read, and only author/owner can remove", async () => {
    const space = await call("GET", `/space/${spaceId}`, null, a.token);
    const board = space.body.elements.find((e) => e.element.id === "campus-notice-board");
    assert.ok(board, "campus map has notice boards");
    const url = `/space/${spaceId}/boards/${board.id}/notices`;
    assert.equal((await call("POST", url, { body: "   " }, b.token)).status, 400);
    const pinned = await call("POST", url, { body: "Study group at 5", color: "blue" }, b.token);
    assert.equal(pinned.status, 200);
    const list = await call("GET", url, null, a.token);
    const note = list.body.notices.find((n) => n.id === pinned.body.id);
    assert.equal(note.body, "Study group at 5");
    assert.equal(note.canDelete, true, "the space owner can remove any note");
    const notABoard = space.body.elements.find((e) => e.element.id === "campus-bench");
    assert.equal((await call("GET", `/space/${spaceId}/boards/${notABoard.id}/notices`, null, a.token)).status, 404);
    const c2 = await account("smokeD");
    assert.equal((await call("DELETE", `/space/${spaceId}/notices/${note.id}`, null, c2.token)).status, 403);
    assert.equal((await call("DELETE", `/space/${spaceId}/notices/${note.id}`, null, b.token)).status, 200);
});

pa.ws.close();
pb.ws.close();

// --- space permissions -------------------------------------------------------
const c = await account("smokeC");
let privateId, inviteCode;
await step("owner creates a private space", async () => {
    const res = await call("POST", "/space", { name: "Private", dimensions: "20x15", visibility: "Private" }, a.token);
    assert.equal(res.status, 200);
    privateId = res.body.spaceId;
    const space = await call("GET", `/space/${privateId}`, null, a.token);
    assert.equal(space.body.role, "Owner");
    assert.equal(space.body.visibility, "Private");
    inviteCode = space.body.inviteCode;
    assert.ok(inviteCode);
});
await step("outsiders can't see or join a private space", async () => {
    assert.equal((await call("GET", `/space/${privateId}`, null, b.token)).status, 403);
    assert.equal((await call("POST", `/space/${privateId}/join`, {}, b.token)).status, 403);
    assert.equal((await call("POST", `/space/${privateId}/join`, { inviteCode: "wrong" }, b.token)).status, 403);
    const outsider = await connect(b.token, privateId);
    assert.equal((await outsider.next("join-rejected")).payload.reason, "private");
});
await step("the invite link lets a player in", async () => {
    const join = await call("POST", `/space/${privateId}/join`, { inviteCode }, b.token);
    assert.equal(join.status, 200);
    assert.equal(join.body.role, "Member");
    const space = await call("GET", `/space/${privateId}`, null, b.token);
    assert.equal(space.status, 200);
    assert.equal(space.body.inviteCode, null, "members don't get the invite code");
    const member = await connect(b.token, privateId);
    await member.next("space-joined");
    member.ws.close();
});
await step("only the owner can change settings", async () => {
    assert.equal((await call("PATCH", `/space/${privateId}`, { visibility: "Public" }, b.token)).status, 403);
    assert.equal((await call("POST", `/space/${privateId}/invite/reset`, {}, b.token)).status, 403);
});
await step("resetting the invite link revokes the old one", async () => {
    const reset = await call("POST", `/space/${privateId}/invite/reset`, {}, a.token);
    assert.equal(reset.status, 200);
    assert.notEqual(reset.body.inviteCode, inviteCode);
    assert.equal((await call("POST", `/space/${privateId}/join`, { inviteCode }, c.token)).status, 403);
    assert.equal((await call("GET", `/space/${privateId}`, null, b.token)).status, 200, "existing members keep access");
});
await step("members list and removal", async () => {
    const members = await call("GET", `/space/${privateId}/members`, null, b.token);
    assert.deepEqual(members.body.members.map((m) => m.role).sort(), ["Member", "Owner"]);
    assert.equal((await call("DELETE", `/space/${privateId}/members/${members.body.members.find((m) => m.role === "Member").userId}`, null, a.token)).status, 200);
    assert.equal((await call("GET", `/space/${privateId}`, null, b.token)).status, 403);
});
await step("public spaces show up on Explore, joined spaces on the dashboard", async () => {
    assert.equal((await call("PATCH", `/space/${privateId}`, { visibility: "Public", name: "Open Lab" }, a.token)).status, 200);
    const explore = await call("GET", "/space/explore", null, c.token);
    assert.ok(explore.body.spaces.some((s) => s.id === privateId && s.name === "Open Lab"));
    assert.equal((await call("POST", `/space/${privateId}/join`, {}, c.token)).status, 200);
    const joined = await call("GET", "/space/joined", null, c.token);
    assert.ok(joined.body.spaces.some((s) => s.id === privateId));
});
console.log(`\n${steps.length} checks passed`);
