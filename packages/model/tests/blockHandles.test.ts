/**
 * @module
 * Tests of the board's block handles (#199, ADR-0127): each block's map, kind and style fields
 * read once per command while kept, written values read back as written, and nothing kept once
 * the command ends, a block is added or removed under the id, or the board is reverted. A walk
 * over every block keeps what it read (#132). Through the board, a command that removes a block
 * and adds another under its id, styles one block twice, locks and unlocks one, or is reverted
 * part way reads what the document holds, and another replica's unlock is read once the command
 * ends.
 */
import "#sticky-kind";
import { assertEquals, assertThrows } from "@std/assert";
import { LoroDoc, LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BlockHandles, MAX_KEPT_HANDLES } from "../src/blockHandles.ts";
import { Board, BoardError, CrdtDocument } from "../module.ts";

/**
 * A document's root map of blocks holding a note `n1` with a fill, and handles into it.
 */
function handles(): { blocks: LoroMap; handles: BlockHandles; document: LoroDoc } {
  const document = new LoroDoc();
  const blocks = document.getMap("blocks");
  const note = blocks.setContainer("n1", new LoroMap());
  note.set("kind", "note");
  note.set("style.fill", "blue");
  document.commit();
  return { blocks, handles: new BlockHandles(blocks), document };
}

Deno.test("block handles: a block's map, kind and stored value, and nothing for no block", () => {
  const { handles: made } = handles();
  assertEquals(made.map("n1") instanceof LoroMap, true);
  assertEquals(made.kind("n1"), "note");
  assertEquals(made.stored("n1", "style.fill"), "blue");
  assertEquals(made.stored("n1", "style.border"), undefined);
  assertEquals(made.map("missing"), null);
  assertEquals(made.kind("missing"), undefined);
  assertEquals(made.stored("missing", "style.fill"), undefined);
  assertEquals(made.map(""), null);
});

Deno.test("block handles: without keeping, every read sees the document as it is now", () => {
  const { blocks, handles: made } = handles();
  assertEquals(made.kind("n1"), "note");
  blocks.delete("n1");
  assertEquals(made.map("n1"), null);
  assertEquals(made.kind("n1"), undefined);
  // A write reported while nothing is kept changes nothing.
  made.wrote("n1", "style.fill", "red");
  assertEquals(made.stored("n1", "style.fill"), undefined);
});

Deno.test("block handles: while kept, a block is read once until it is forgotten", () => {
  const { blocks, handles: made } = handles();
  made.keep();
  assertEquals(made.kind("n1"), "note");
  assertEquals(made.stored("n1", "style.fill"), "blue");
  // The map changed behind the handles' back: the kept reads stand, as within one command only
  // the board writes, and it reports each write.
  blocks.delete("n1");
  assertEquals(made.kind("n1"), "note");
  made.forget("n1");
  assertEquals(made.map("n1"), null);
  assertEquals(made.kind("n1"), undefined);
});

Deno.test("block handles: a value written reads as written, a deleted one as unset", () => {
  const { handles: made } = handles();
  made.keep();
  assertEquals(made.stored("n1", "style.fill"), "blue");
  made.wrote("n1", "style.fill", "red");
  assertEquals(made.stored("n1", "style.fill"), "red");
  made.wrote("n1", "style.fill", undefined);
  assertEquals(made.stored("n1", "style.fill"), undefined);
  // A key never read before is kept as written too, since the board wrote it to the document.
  made.wrote("n1", "style.border", "green");
  assertEquals(made.stored("n1", "style.border"), "green");
  // A block never read keeps nothing, and is read from the document when first asked.
  made.wrote("other", "style.fill", "green");
  assertEquals(made.stored("other", "style.fill"), undefined);
});

Deno.test("block handles: dropping forgets every handle, and keeping twice keeps the first", () => {
  const { blocks, handles: made } = handles();
  made.keep();
  assertEquals(made.kind("n1"), "note");
  made.keep();
  blocks.delete("n1");
  assertEquals(made.kind("n1"), "note");
  made.drop();
  assertEquals(made.kind("n1"), undefined);
});

Deno.test("block handles: a value that is no map reads as no block, its kind as stored", () => {
  const { blocks, handles: made } = handles();
  blocks.set("plain", "not a map");
  const odd = blocks.setContainer("odd", new LoroMap());
  odd.set("kind", { not: "a kind" });
  made.keep();
  assertEquals(made.map("plain"), null);
  assertEquals(made.kind("plain"), undefined);
  assertEquals(made.kind("odd"), { not: "a kind" });
});

Deno.test("block handles: prototype words are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const { blocks, handles: made } = handles();
    made.keep();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(made.map(word), null);
      assertEquals(made.kind(word), undefined);
      assertEquals(made.stored("n1", word), undefined);
      made.wrote(word, word, "x");
    }
    const tricky = blocks.setContainer("constructor", new LoroMap());
    tricky.set("kind", "sticky");
    made.forget("constructor");
    assertEquals(made.kind("constructor"), "sticky");
  });
});

Deno.test("block handles: a board removing a block and adding another under its id reads the new one", () => {
  const board = Board.create();
  board.addBlock({ id: "b1", kind: "note", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  board.indexed(() => {
    assertEquals(board.kindOf("b1"), "note");
    board.removeBlock("b1");
    assertEquals(board.kindOf("b1"), undefined);
    assertEquals(board.hasBlock("b1"), false);
    board.addBlock({ id: "b1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
    assertEquals(board.kindOf("b1"), "sticky");
    assertEquals(board.styleBefore("b1", ["fill"]), { fill: null });
  });
  assertEquals(board.kindOf("b1"), "sticky");
});

Deno.test("block handles: a board styling one block twice in a command reads each write back", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit();
  board.indexed(() => {
    assertEquals(board.styleBefore("s1", ["fill"]), { fill: null });
    board.setStyle("s1", { fill: "blue" });
    assertEquals(board.styleBefore("s1", ["fill"]), { fill: "blue" });
    board.setStyle("s1", { fill: "pink" });
    assertEquals(board.styleBefore("s1", ["fill"]), { fill: "pink" });
    board.setStyle("s1", { fill: null });
    assertEquals(board.styleBefore("s1", ["fill"]), { fill: null });
  });
});

Deno.test("block handles: a board reverted part way through a command reads the document again", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, style: { fill: "red" } });
  board.commit();
  board.indexed(() => {
    const mark = board.document.mark();
    board.setStyle("s1", { fill: "blue" });
    board.removeBlock("s1");
    board.revertTo(mark, "reverted");
    assertEquals(board.kindOf("s1"), "sticky");
    assertEquals(board.styleBefore("s1", ["fill"]), { fill: "red" });
  });
  assertEquals(board.block("s1")?.style.fill, "red");
});

Deno.test("block handles: a refused edit inside a command leaves the kept reads true", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit();
  board.indexed(() => {
    // White is no sticky color, so the edit is refused (a custom hex is taken, #1800).
    assertThrows(() => board.setStyle("s1", { fill: "white" }), BoardError);
    assertEquals(board.styleBefore("s1", ["fill"]), { fill: null });
    assertThrows(() => board.setStyle("missing", { fill: "blue" }), BoardError, "no block");
  });
});

Deno.test("block handles: a block a walk saw is kept with what the walk read", () => {
  const { blocks, handles: made } = handles();
  const note = blocks.get("n1");
  if (!(note instanceof LoroMap)) throw new TypeError("the note is a map");
  // Seen while nothing is kept: nothing is kept, and the reads go to the document.
  made.seen("n1", note, "locked", "stale", { kind: "stale kind" });
  assertEquals(made.stored("n1", "locked"), undefined);
  assertEquals(made.kind("n1"), "note");
  made.keep();
  made.seen("n1", note, "locked", true, { kind: "note" });
  note.set("locked", false);
  note.set("kind", "sticky");
  assertEquals(made.stored("n1", "locked"), true);
  assertEquals(made.kind("n1"), "note");
  assertEquals(made.map("n1"), note);
});

Deno.test("block handles: boundary: a walk that read no kind leaves it to be read, and a kept block is not seen again", () => {
  const { blocks, handles: made } = handles();
  const note = blocks.get("n1");
  if (!(note instanceof LoroMap)) throw new TypeError("the note is a map");
  made.keep();
  made.seen("n1", note, "locked", undefined, null);
  assertEquals(made.stored("n1", "locked"), undefined);
  assertEquals(made.kind("n1"), "note");
  // A write since the walk stands: seeing the block again keeps what was written.
  made.wrote("n1", "locked", true);
  made.seen("n1", note, "locked", false, { kind: "sticky" });
  assertEquals(made.stored("n1", "locked"), true);
  assertEquals(made.kind("n1"), "note");
  // The other keys of a seen block are read from the map once.
  assertEquals(made.stored("n1", "style.fill"), "blue");
  // An undefined kind read by the walk is a kind read, as it is for a block of no kind.
  made.drop();
  made.keep();
  made.seen("n1", note, "locked", false, { kind: undefined });
  assertEquals(made.kind("n1"), undefined);
});

Deno.test("block handles: hostile: prototype words seen by a walk are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const { blocks, handles: made } = handles();
    made.keep();
    for (const word of PROTOTYPE_WORDS) {
      const map = blocks.setContainer(word, new LoroMap());
      made.seen(word, map, word, word, { kind: word });
      assertEquals(made.stored(word, word), word);
      assertEquals(made.kind(word), word);
      assertEquals(made.stored(word, "locked"), undefined);
    }
  });
});

Deno.test("block handles: a board locking and unlocking in one command reads each lock back", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit();
  const sam = { kind: "person", name: "Sam" } as const;
  board.indexed(() => {
    assertEquals(board.lockOf("s1"), { locked: false, by: null });
    assertEquals(board.isLocked("s1"), false);
    board.setLocked("s1", true, sam);
    assertEquals(board.lockOf("s1"), { locked: true, by: sam });
    assertEquals(board.isLocked("s1"), true);
    assertEquals(board.lockedBlocks(), ["s1"]);
    board.setLocked("s1", false, null);
    assertEquals(board.lockOf("s1"), { locked: false, by: null });
    assertEquals(board.lockedBlocks(), []);
  });
  assertEquals(board.lockOf("s1"), { locked: false, by: null });
  assertEquals(board.block("s1")?.locked, false);
});

Deno.test("block handles: a board's walk of the locked blocks serves the reads after it in the command", () => {
  const board = Board.create();
  const sam = { kind: "person", name: "Sam" } as const;
  for (const id of ["a1", "a2", "a3"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 100, h: 100 });
  }
  board.setLocked("a1", true, sam);
  board.setLocked("a3", true, null);
  board.commit();
  board.indexed(() => {
    assertEquals(board.lockedBlocks(), ["a1", "a3"]);
    assertEquals(board.isLocked("a2"), false);
    assertEquals(board.lockOf("a1"), { locked: true, by: sam });
    assertEquals(board.lockOf("a3"), { locked: true, by: null });
    assertEquals(board.kindOf("a2"), "note");
    for (const id of board.lockedBlocks()) board.setLocked(id, false, null);
    assertEquals(board.lockedBlocks(), []);
  });
  board.commit();
  assertEquals(board.lockedBlocks(), []);
});

Deno.test("block handles: realistic: another replica's unlock after a command is read, not the kept lock", () => {
  const board = Board.create();
  board.addBlock({ id: "a1", kind: "note", x: 0, y: 0, w: 100, h: 100 });
  board.setLocked("a1", true, null);
  board.commit();
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  const other = Board.open(document);
  other.setLocked("a1", false, null);
  other.commit();
  board.indexed(() => assertEquals(board.lockedBlocks(), ["a1"]));
  board.document.import(other.document.exportSince(null));
  assertEquals(board.isLocked("a1"), false);
  assertEquals(board.lockedBlocks(), []);
});

Deno.test("block handles: a lock, its owner and a fold flag are held between commands, and a style field is not", () => {
  const { blocks, handles: made } = handles();
  const note = blocks.get("n1");
  if (!(note instanceof LoroMap)) throw new Error("the note is there");
  note.set("locked", true);
  note.set("collapsed", false);
  note.set("style.fill", "blue");
  made.keep();
  assertEquals(made.stored("n1", "locked"), true);
  assertEquals(made.stored("n1", "collapsed"), false);
  assertEquals(made.stored("n1", "style.fill"), "blue");
  made.release();
  // Between commands only the board writes, and it reports each write; a write it did not report
  // is not seen by the lasting keys, and is by the others.
  note.set("locked", false);
  note.set("style.fill", "red");
  made.keep();
  assertEquals(made.stored("n1", "locked"), true, "held from the command before");
  assertEquals(made.stored("n1", "style.fill"), "red", "read again");
  made.wrote("n1", "locked", false);
  assertEquals(made.stored("n1", "locked"), false);
});

Deno.test("block handles: a block's map and kind are held between commands until dropped", () => {
  const { blocks, handles: made } = handles();
  made.keep();
  assertEquals(made.kind("n1"), "note");
  made.release();
  blocks.delete("n1");
  made.keep();
  assertEquals(made.kind("n1"), "note", "held");
  made.drop();
  made.keep();
  assertEquals(made.kind("n1"), undefined, "dropped, so read again");
});

Deno.test("block handles: between commands nothing is read from what was held", () => {
  const { blocks, handles: made } = handles();
  made.keep();
  assertEquals(made.kind("n1"), "note");
  made.release();
  blocks.delete("n1");
  // Not in a command: every read sees the document as it is.
  assertEquals(made.map("n1"), null);
  assertEquals(made.kind("n1"), undefined);
});

Deno.test("block handles: hostile: ids that are not blocks are held no further than the limit", () => {
  const { handles: made } = handles();
  made.keep();
  for (let index = 0; index <= MAX_KEPT_HANDLES; index++) made.map(`x${index}`);
  made.release();
  made.keep();
  assertEquals(made.map("n1") instanceof LoroMap, true);
  assertEquals(made.kind("n1"), "note");
});

Deno.test("block handles: reading ahead holds a block's map, kind, lock and fold flag for the next command", () => {
  const { blocks, handles: made } = handles();
  const note = blocks.get("n1");
  if (note instanceof LoroMap) note.set("locked", true);
  assertEquals(made.size, 0);
  made.readAhead("n1");
  assertEquals(made.size, 1);
  // Read ahead, then the document changes behind the handles' back: the command that keeps them
  // reads what was read ahead, as the board has checked the document is as it was.
  blocks.delete("n1");
  made.keep();
  assertEquals(made.kind("n1"), "note");
  assertEquals(made.stored("n1", "locked"), true);
  assertEquals(made.stored("n1", "collapsed"), undefined);
  assertEquals(made.map("n1") instanceof LoroMap, true);
});

Deno.test("block handles: reading ahead leaves a held block alone, and a missing or hostile id unheld", () => {
  const { handles: made } = handles();
  made.keep();
  made.wrote("n1", "locked", true);
  made.map("n1");
  made.stored("n1", "locked");
  made.wrote("n1", "locked", false);
  made.release();
  made.readAhead("n1");
  made.readAhead("missing");
  made.readAhead("");
  made.readAhead("__proto__");
  assertEquals(made.size, 1);
  made.keep();
  assertEquals(made.stored("n1", "locked"), false);
});

Deno.test("block handles: reading ahead and then dropping holds nothing", () => {
  const { handles: made } = handles();
  made.readAhead("n1");
  made.drop();
  assertEquals(made.size, 0);
});
