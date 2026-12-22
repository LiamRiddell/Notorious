/**
 * @module
 * A block of a kind this build does not know, as a newer build, a hand-edited file or a
 * hostile peer could leave in a board this build can still read. It is left out of every read of
 * the board's blocks, its own fields are never rewritten, and it is still in the document for a
 * later build or a person repairing the file (docs/architecture/block-modules.md, Kind names and
 * the board format). The page draws it as a placeholder it can move (foreignBlocks.test.ts).
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap, LoroText } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import { fieldsOf, read, text } from "@notorious/validation";
import { Board, BoardError, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * Kinds no definition has: a later kind, an inherited property name and a look-alike.
 */
const STRANGE_KINDS: readonly string[] = ["hologram", "nоte", ...PROTOTYPE_WORDS];

/**
 * Writes a block of `kind` straight into the document, as another build would.
 */
function writeStranger(board: Board, id: string, kind: string, parent?: string): void {
  const block = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  block.set("kind", kind);
  block.set("x", 5);
  block.set("y", 6);
  block.set("w", 70);
  block.set("h", 80);
  block.set("title", "from a newer build");
  if (parent !== undefined) block.set("parent", parent);
  block.setContainer("text", new LoroText()).insert(0, "kept");
  board.commit("written by another build");
}

/**
 * The kind and parent of a stored block, as the document holds them.
 */
const STORED_FIELDS = fieldsOf({ kind: text({ max: 100 }), parent: text({ max: 64 }) });

/**
 * The stored kind of a block, read from the document itself.
 */
const STORED_KIND = fieldsOf({ kind: text({ max: 100 }) });

/**
 * The stored value of a block, read from the document itself.
 */
function stored(board: Board, id: string): unknown {
  const value = loroOf(board.document).getMap("blocks").get(id);
  return value instanceof LoroMap ? value.toJSON() : undefined;
}

Deno.test("unknown kind: left out of every read, and still in the document", () => {
  for (const kind of STRANGE_KINDS) {
    const board = Board.create();
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    writeStranger(board, "s1", kind);
    assertEquals([...board.blocks().keys()], ["n1"], kind);
    assertEquals(board.block("s1"), undefined, kind);
    assertEquals(board.kindOf("s1"), undefined, kind);
    assertEquals(board.blockCount, 2, "it is still stored");
    assertEquals(read(STORED_KIND, stored(board, "s1")).kind, kind);
  }
});

Deno.test("unknown kind: never rewritten by an edit of its own fields", () => {
  const board = Board.create();
  writeStranger(board, "s1", "hologram");
  const before = stored(board, "s1");
  // Only a move, a lock, a key, a frame or a removal reach it (#1570, foreignBlocks.test.ts).
  const edits: (() => void)[] = [
    () => board.resizeBlock("s1", 10, 10),
    () => board.setTitle("s1", "renamed"),
    () => board.setCollapsed("s1", true),
    () => board.insertText("s1", 0, "x"),
    () => board.deleteText("s1", 0, 1),
  ];
  for (const edit of edits) assertThrows(edit, BoardError, "no block s1");
  // Its id stays taken, so no new block overwrites it.
  assertThrows(
    () => board.addBlock({ id: "s1", kind: "note", x: 0, y: 0, w: 10, h: 10 }),
    BoardError,
    "exists",
  );
  board.commit();
  assertEquals(stored(board, "s1"), before);
});

Deno.test("unknown kind: it is no frame to put a block in, and keeps a frame it names", () => {
  const board = Board.create();
  writeStranger(board, "s1", "hologram");
  assertThrows(
    () => board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10, parent: "s1" }),
    BoardError,
    "holds no blocks",
  );
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 500, h: 500 });
  writeStranger(board, "s2", "hologram", "f1");
  board.removeBlock("f1");
  board.commit();
  assertEquals(read(STORED_FIELDS, stored(board, "s2")).parent, "f1", "not rewritten");
});

Deno.test("unknown kind: replicas keep it and agree on what they read", () => {
  const first = Board.create();
  writeStranger(first, "s1", "hologram");
  first.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 100, text: "a" });
  first.commit();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  assertEquals(second.blocks(), first.blocks());
  assert(stored(second, "s1") !== undefined, "the replica holds it too");
});
