// Rebuilding a seeded space keeps the notes pinned on its boards (seed.js rebuild + repin.js).
// Needs a migrated, seeded database: DATABASE_URL=... node packages/db/test/rebuild.test.js
const assert = require("node:assert/strict");
const { rebuild, maps, client } = require("../scripts/seed.js");
const { BOARD_ELEMENT_IDS } = require("../scripts/repin.js");
const { deleteNote, isMissingBoardError } = require("../notes.js");

const campus = maps.find((m) => m.map.id === "gec-bilaspur-campus");
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log(`ok ${name}`); }

(async () => {
  let user, space;
  try {
    user = await client.user.create({ data: { username: `rebuild-test-${Date.now()}`, password: "x", role: "User" } });
    space = await client.space.create({
      data: { name: "rebuild test", width: 1, height: 1, creatorId: user.id, mapId: campus.map.id, mapVersion: "old" },
    });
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
        .then(() => "saved", (e) => (isMissingBoardError(e) ? "P2003" : `other: ${e.code} ${JSON.stringify(e.meta)}`));
      const [, outcome] = await Promise.all([running, post]);
      const saved = await client.noticePost.findFirst({ where: { spaceId: space.id, body: "racing" } });
      // either it got in before the rebuild (and was carried over) or it was refused with P2003
      assert.ok((outcome === "saved" && saved) || (outcome === "P2003" && !saved), `outcome ${outcome}, saved ${!!saved}`);
    });
    await check("isMissingBoardError tells a missing board from a missing author", async () => {
      const board = await client.spaceElements.findFirst({ where: { spaceId: space.id, elementId: { in: BOARD_ELEMENT_IDS } } });
      const err = (data) => client.noticePost.create({ data }).then(() => null, (e) => e);
      const noBoard = await err({ spaceId: space.id, boardId: "missing", authorId: user.id, body: "x" });
      const noAuthor = await err({ spaceId: space.id, boardId: board.id, authorId: "missing", body: "x" });
      assert.equal(noBoard?.code, "P2003");
      assert.equal(noAuthor?.code, "P2003");
      assert.ok(isMissingBoardError(noBoard), JSON.stringify(noBoard.meta));
      assert.ok(!isMissingBoardError(noAuthor), JSON.stringify(noAuthor.meta));
    });

    await check("a note deleted while the space is being rebuilt stays deleted", async () => {
      for (const delay of [0, 30, 100]) {
        const board = await client.spaceElements.findFirst({ where: { spaceId: space.id, elementId: { in: BOARD_ELEMENT_IDS } } });
        const n = await client.noticePost.create({ data: { spaceId: space.id, boardId: board.id, authorId: user.id, body: "delete me" } });
        const running = rebuild(space.id, campus);
        await new Promise((r) => setTimeout(r, delay));
        const [, removed] = await Promise.all([running, deleteNote(client, n.id, space.id)]);
        assert.equal(removed, true, `delay ${delay}`);
        assert.equal(await client.noticePost.findUnique({ where: { id: n.id } }), null, `delay ${delay}: note came back`);
      }
    });
  } finally {
    if (space) await client.space.delete({ where: { id: space.id } });
    if (user) await client.user.delete({ where: { id: user.id } });
    await client.$disconnect();
  }
  console.log(`${passed} checks passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
