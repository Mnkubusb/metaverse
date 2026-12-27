// Notice-board writes that have to cope with a space being rebuilt at the same moment
// (scripts/seed.js rebuild replaces the board rows and re-inserts their notes with the same ids).

/** True for the error Prisma throws when a note's board row no longer exists. */
function isMissingBoardError(err) {
    if (err?.code !== "P2003") return false;
    // Prisma 6 names the constraint ("NoticePost_boardId_fkey"); older versions the field
    const where = String(err.meta?.constraint ?? err.meta?.field_name ?? "");
    return where.includes("boardId");
}

/**
 * Deletes a note; true if it was there. A delete that waited on a rebuild finds its row gone
 * while the rebuild has put the same note back as a new row, so it looks once more, after the
 * rebuild has committed.
 */
async function deleteNote(client, id, spaceId) {
    const { count } = await client.noticePost.deleteMany({ where: { id, spaceId } });
    if (count) return true;
    const again = await client.noticePost.deleteMany({ where: { id, spaceId } });
    return again.count > 0;
}

module.exports = { isMissingBoardError, deleteNote };
