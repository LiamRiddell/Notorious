import "#sticky-kind";
import { assertEquals, assertNotEquals } from "@std/assert";
import { Board, boardVersion, copyOf, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const note = (id: string) => ({ id, kind: "note" as const, x: 0, y: 0, w: 10, h: 10, text: id });

/**
 * A board of four notes, one change a note.
 */
function fourNotes(): Board {
  const board = Board.create();
  for (const id of ["a", "b", "c", "d"]) {
    board.addBlock(note(id));
    board.commit(`add ${id}`);
  }
  return board;
}

/**
 * The document of four notes with its history kept only after the first `kept` of them.
 */
function thinnedAfter(kept: number): CrdtDocument {
  const board = Board.create();
  let cut = boardVersion(board.document);
  for (const [index, id] of ["a", "b", "c", "d"].entries()) {
    board.addBlock(note(id));
    board.commit(`add ${id}`);
    if (index + 1 === kept) cut = boardVersion(board.document);
  }
  const thinned = CrdtDocument.create();
  assertEquals(thinned.import(board.document.exportThinnedSnapshot(cut)), { pending: false });
  return thinned;
}

const DOCUMENTS: ReadonlyMap<string, () => CrdtDocument> = new Map([
  ["whole", () => fourNotes().document],
  ["thinned", () => thinnedAfter(2)],
  ["thinned at its newest version", () => thinnedAfter(4)],
]);

Deno.test("document copy: a copy of an empty document is empty", () => {
  assertEquals(copyOf(CrdtDocument.create()).changeCount(), 0);
});

for (const [name, make] of DOCUMENTS) {
  Deno.test(`document copy: a ${name} document's copy holds everything, and its edits go back`, () => {
    const document = make();
    const copy = copyOf(document);
    assertEquals(copy.version(), document.version());
    assertEquals(copy.historyStart(), document.historyStart());
    assertNotEquals(loroOf(copy).peerIdStr, loroOf(document).peerIdStr);
    const board = Board.open(copy);
    assertEquals(board.blockIds().toSorted(), ["a", "b", "c", "d"]);

    board.addBlock(note("e"));
    board.commit("on the copy");
    // The document knows nothing of the edit until it takes it in.
    assertEquals(Board.open(document).hasBlock("e"), false);
    assertEquals(document.import(copy.exportSince(document.version())), { pending: false });
    assertEquals(Board.open(document).block("e")?.text, "e");
  });
}

Deno.test("document copy: an edit not committed yet is in the copy", () => {
  const board = fourNotes();
  board.addBlock(note("open"));
  assertEquals(Board.open(copyOf(board.document)).hasBlock("open"), true);
});
