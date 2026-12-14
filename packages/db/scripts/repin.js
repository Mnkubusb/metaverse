// Where the notes pinned on a space's boards go when the space is rebuilt from a newer map
// (seed.js rebuild). Boards keep their kind but can move, and a building can lose floors, so a
// note goes to the first of:
//   1. a board of the same kind on the same tile in the same area (the board didn't change)
//   2. the nearest board of the same kind in the same area
//   3. the nearest board of the same kind on the building's ground floor ("in-x-2f" -> "in-x")
//   4. the nearest board of the same kind outdoors ("main")
//   5. the nearest board of any kind, in the same order of areas
// A note is lost only when the new map has no boards at all.

// Must match BOARD_ELEMENT_IDS in apps/http/src/routes/v1/notices.ts.
const BOARD_ELEMENT_IDS = ["campus-notice-board", "campus-sign-welcome", "campus-sign-hostels"];

const groundFloor = (area) => area.replace(/-\d+f$/, "");
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/**
 * notes: [{ id, board: { elementId, x, y, area } }]; boards: [{ id, elementId, x, y, area }].
 * Returns Map(note id -> new board id); notes missing from it had nowhere to go.
 */
function repinNotes(notes, boards) {
    const out = new Map();
    for (const note of notes) {
        const b = note.board;
        const areas = [...new Set([b.area, groundFloor(b.area), "main"])];
        const exact = boards.find((n) => n.elementId === b.elementId && n.x === b.x && n.y === b.y && n.area === b.area);
        let target = exact;
        for (const sameKind of [true, false]) {
            for (const area of areas) {
                if (target) break;
                const candidates = boards.filter((n) => n.area === area && (!sameKind || n.elementId === b.elementId));
                if (candidates.length) target = candidates.reduce((best, n) => (dist2(n, b) < dist2(best, b) ? n : best));
            }
        }
        if (target) out.set(note.id, target.id);
    }
    return out;
}

module.exports = { repinNotes, BOARD_ELEMENT_IDS };
