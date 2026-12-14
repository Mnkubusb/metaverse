// Where the notes pinned on a space's boards go when the space is rebuilt from a newer map
// (seed.js rebuild). Boards keep their kind but can move, and a building can lose floors, so a
// note goes to the first of these that has room (a board holds at most MAX_NOTES_PER_BOARD):
//   1. a board of the same kind on the same tile in the same area (the board didn't change)
//   2. the nearest board of the same kind in the same area
//   3. the same kind on another floor of the building: the floors below first, nearest first,
//      then those above ("in-x-2f" -> "in-x-1f" -> "in-x" -> "in-x-3f")
//   4. the nearest board of the same kind outdoors ("main")
//   5. the nearest board of any kind, in the same order of areas
// Notes whose board didn't change are placed first (so notes from elsewhere can't push them off),
// newer before older, so if every board is full it's the oldest that are dropped.

// Must match BOARD_ELEMENT_IDS in apps/http/src/routes/v1/notices.ts (a test checks).
const BOARD_ELEMENT_IDS = ["campus-notice-board", "campus-sign-welcome", "campus-sign-hostels"];
// Must match MAX_NOTES_PER_BOARD in notices.ts (a test checks).
const MAX_NOTES_PER_BOARD = 60;

const floorOf = (area) => {
    const m = /^(.*)-(\d+)f$/.exec(area);
    return m ? { building: m[1], floor: Number(m[2]) } : { building: area, floor: 0 };
};
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** The areas to look in for a note from `area`, best first (see the list above). */
function areaOrder(area, boardAreas) {
    const { building, floor } = floorOf(area);
    const others = [...boardAreas]
        .filter((a) => a !== area && a !== "main" && floorOf(a).building === building)
        .sort((a, b) => {
            const fa = floorOf(a).floor, fb = floorOf(b).floor;
            const above = (f) => (f <= floor ? 0 : 1);
            return above(fa) - above(fb) || Math.abs(fa - floor) - Math.abs(fb - floor);
        });
    return [...new Set([area, ...others, "main"])];
}

/**
 * notes: [{ id, createdAt, board: { elementId, x, y, area } }];
 * boards: [{ id, elementId, x, y, area }] (the new map's, all empty).
 * Returns Map(note id -> new board id); notes missing from it had nowhere to go.
 */
function repinNotes(notes, boards, cap = MAX_NOTES_PER_BOARD) {
    const out = new Map();
    const count = new Map();
    const boardAreas = new Set(boards.map((n) => n.area));
    const hasRoom = (n) => (count.get(n.id) ?? 0) < cap;
    const newestFirst = [...notes].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
    const same = (n, b) => n.elementId === b.elementId && n.x === b.x && n.y === b.y && n.area === b.area;
    const unchanged = (note) => boards.some((n) => same(n, note.board));
    const order = [...newestFirst.filter(unchanged), ...newestFirst.filter((n) => !unchanged(n))];
    for (const note of order) {
        const b = note.board;
        let target = boards.find((n) => hasRoom(n) && same(n, b));
        const areas = areaOrder(b.area, boardAreas);
        for (const sameKind of [true, false]) {
            for (const area of areas) {
                if (target) break;
                const candidates = boards.filter((n) => n.area === area && hasRoom(n) && (!sameKind || n.elementId === b.elementId));
                if (candidates.length) target = candidates.reduce((best, n) => (dist2(n, b) < dist2(best, b) ? n : best));
            }
        }
        if (target) {
            out.set(note.id, target.id);
            count.set(target.id, (count.get(target.id) ?? 0) + 1);
        }
    }
    return out;
}

module.exports = { repinNotes, BOARD_ELEMENT_IDS, MAX_NOTES_PER_BOARD };
