// Rebuilding a seeded space keeps the notes pinned on its boards (seed.js rebuild + repin.js).
// Needs a migrated, seeded database: DATABASE_URL=... node packages/db/test/rebuild.test.js
const assert = require("node:assert/strict");
const { rebuild, maps, client } = require("../scripts/seed.js");
const { BOARD_ELEMENT_IDS } = require("../scripts/repin.js");

const campus = maps.find((m) => m.map.id === "gec-bilaspur-campus");
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log(`ok ${name}`); }

(async () => {
  const user = await client.user.create({ data: { username: `rebuild-test-${Date.now()}`, password: "x", role: "User" } });
  const space = await client.space.create({
    data: { name: "rebuild test", width: 1, height: 1, creatorId: user.id, mapId: campus.map.id, mapVersion: "old" },
  });
  try {
    await rebuild(space.id, campus);
    const boards = await client.spaceElements.findMany({ where: { spaceId: space.id, elementId: { in: BOARD_ELEMENT_IDS } } });
    assert.ok(boards.length > 2, "the campus has boards");
    const [first, second] = boards;

    await check("notes survive a rebuild with the same ids, author, text and colour", async () => {
      const n = await client.noticePost.create({ data: { spaceId: space.id, boardId: first.id, authorId: user.id, body: "kept", color: "blue" } });
      await rebuild(space.id, campus);
      const after = await client.noticePost.findUnique({ where: { id: n.id }, include: { board: true } });
      assert.ok(after, "note still there");
      assert.notEqual(after.boardId, first.id, "on the new board row");
      assert.deepEqual([after.board.elementId, after.board.x, after.board.y, after.board.area],
                       [first.elementId, first.x, first.y, first.area]);
      assert.deepEqual([after.authorId, after.body, after.color, +after.createdAt], [user.id, "kept", "blue", +n.createdAt]);
    });

    await check("a note on a board that moved goes to the nearest board of the same kind", async () => {
      const now = await client.spaceElements.findFirst({ where: { spaceId: space.id, elementId: second.elementId, area: second.area, x: second.x, y: second.y } });
      await client.spaceElements.update({ where: { id: now.id }, data: { x: now.x + 1 } });
      const n = await client.noticePost.create({ data: { spaceId: space.id, boardId: now.id, authorId: user.id, body: "moved" } });
      await rebuild(space.id, campus);
      const after = await client.noticePost.findUnique({ where: { id: n.id }, include: { board: true } });
      assert.equal(after.board.elementId, second.elementId);
      assert.equal(after.board.area, second.area);
    });

    await check("a failed rebuild changes nothing", async () => {
      const before = await client.spaceElements.count({ where: { spaceId: space.id } });
      const notes = await client.noticePost.count({ where: { spaceId: space.id } });
      const broken = { ...campus, placements: [...campus.placements, { elementId: "no-such-element", x: 0, y: 0 }] };
      await assert.rejects(rebuild(space.id, broken));
      assert.equal(await client.spaceElements.count({ where: { spaceId: space.id } }), before);
      assert.equal(await client.noticePost.count({ where: { spaceId: space.id } }), notes);
    });

    await check("a note posted on a board while it is being replaced is refused, not lost", async () => {
      const board = await client.spaceElements.findFirst({ where: { spaceId: space.id, elementId: { in: BOARD_ELEMENT_IDS } } });
      const running = rebuild(space.id, campus);
      const post = client.noticePost.create({ data: { spaceId: space.id, boardId: board.id, authorId: user.id, body: "racing" } })
        .then(() => "saved", (e) => e.code);
      const [, outcome] = await Promise.all([running, post]);
      const saved = await client.noticePost.findFirst({ where: { spaceId: space.id, body: "racing" } });
      // either it got in before the rebuild (and was carried over) or it was refused with P2003
      assert.ok((outcome === "saved" && saved) || (outcome === "P2003" && !saved), `outcome ${outcome}, saved ${!!saved}`);
    });
  } finally {
    await client.space.delete({ where: { id: space.id } });
    await client.user.delete({ where: { id: user.id } });
    await client.$disconnect();
  }
  console.log(`${passed} checks passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
