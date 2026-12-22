/**
 * @module
 * A block of a kind this build does not know, a later version's (#1570): read for the page as a
 * placeholder at its stored place and size without reading its own fields, moved, locked, put in
 * front or behind and put in a frame as a whole while every other byte it holds is kept, through a
 * save and through a merge with the later version editing it at the same time. Every other edit
 * reads it as missing. Kinds named like inherited properties, look-alikes and script-shaped text
 * are read the same way and never reach anything but the stored map.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap, LoroText } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  CrdtDocument,
  FOREIGN_CARRIER,
  foreignBlock,
  foreignBlocks,
  foreignKindOf,
  isForeignKind,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * Kinds no definition has: a later kind, a look-alike, script-shaped text and inherited names.
 */
const LATER_KINDS: readonly string[] = [
  "hologram",
  "nоte",
  "<img src=x onerror=alert(1)>",
  "x".repeat(10_000),
  ...PROTOTYPE_WORDS,
];

/**
 * Writes block `id` of `kind` as a later version would: its box in `boxes` (ADR-0414), the fields
 * every block keeps, a field of its own and a text, straight into the document.
 */
function writeLater(board: Board, id: string, kind: string): void {
  const block = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  block.set("kind", kind);
  loroOf(board.document).getMap("boxes").set(id, [40, 50]);
  loroOf(board.document).getMap("boxes").set(`${id}.s`, [120, 90]);
  block.set("z", "a0");
  block.set("hologram.depth", 7);
  block.set("title", "a later title");
  block.setContainer("text", new LoroText()).insert(0, "kept text");
  board.commit("a later version");
}

/**
 * What a block's map holds, as plain data.
 */
function storedOf(board: Board, id: string): Record<string, unknown> {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap, `${id} is kept`);
  return stored.toJSON();
}

/**
 * The same document read back from a snapshot, as a save and a load do.
 */
function reloaded(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return Board.open(document);
}

Deno.test("a later version's block reads as a placeholder at its stored place and size", () => {
  for (const kind of LATER_KINDS) {
    const board = Board.create();
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 100, h: 100, text: "mine" });
    writeLater(board, "later", kind);
    const read = foreignBlock(board, "later");
    assertEquals(read?.foreign, true, kind);
    assertEquals(read?.kind, FOREIGN_CARRIER);
    assertEquals([read?.x, read?.y, read?.w, read?.h, read?.z], [40, 50, 120, 90, "a0"]);
    // Nothing of its own reaches the page: no title, text or style.
    assertEquals([read?.title, read?.text, read?.style], ["", "", {}]);
    assertEquals(foreignKindOf(board, "later"), kind);
    assert(isForeignKind(kind));
    // The board's own read is unchanged: only the kinds it knows.
    assertEquals([...board.blocks().keys()], ["n1"]);
    assertEquals(foreignBlocks(board).map((block) => block.id), ["later"]);
    assertEquals(foreignBlock(board, "n1"), undefined, "a known kind is no placeholder");
  }
});

Deno.test("a placeholder's box that does not read is the origin, never its own map's, and a bad lock names nobody", () => {
  const board = Board.create();
  writeLater(board, "later", "hologram");
  const stored = loroOf(board.document).getMap("blocks").get("later");
  assert(stored instanceof LoroMap);
  // A box that does not read in `boxes` reads at the origin and the smallest size; the block's own
  // map is never read for one.
  loroOf(board.document).getMap("boxes").set("later", [Number.MAX_VALUE, "far"]);
  loroOf(board.document).getMap("boxes").set("later.s", [-5, Number.NaN]);
  stored.set("x", 300);
  stored.set("w", 300);
  stored.set("z", "not a key!");
  stored.set("locked", true);
  stored.set("lockedBy", { kind: "robot", name: "<script>" });
  stored.set("parent", "__proto__");
  board.commit();
  const read = foreignBlock(board, "later");
  assertEquals([read?.x, read?.y, read?.w, read?.h], [0, 0, 1, 1]);
  assertEquals(read?.z, "");
  assertEquals([read?.locked, read?.lockedBy], [true, null]);
  assertEquals(read?.parent, null, "a frame that is not there is no frame");
  assert(!isForeignKind(3) && !isForeignKind("note") && !isForeignKind(undefined));
  assertEquals(foreignBlock(board, "__proto__"), undefined);
  assertEquals(foreignBlock(board, "bad id!"), undefined);
});

Deno.test("a move writes only its place, and a save keeps every other byte", () => {
  for (const kind of LATER_KINDS) {
    const board = Board.create();
    writeLater(board, "later", kind);
    const before = storedOf(board, "later");
    board.moveBlock("later", 300, -20);
    board.commit("move it");
    const saved = reloaded(board);
    // The place is `boxes`' (ADR-0414 section 1): the block's own map is left as it was stored.
    assertEquals(storedOf(saved, "later"), before, kind);
    assertEquals(loroOf(saved.document).getMap("boxes").get("later"), [300, -20]);
    assertEquals(foreignBlock(saved, "later")?.x, 300);
  }
});

Deno.test("a lock, a key and a frame write only their own fields", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 1_000, h: 1_000 });
  writeLater(board, "later", "hologram");
  const before = storedOf(board, "later");
  board.setLocked("later", true, { kind: "person", name: "Sam" });
  board.setZ("block", "later", "b0");
  board.setParent("later", "f1");
  board.commit();
  const after = storedOf(board, "later");
  assertEquals(after, {
    ...before,
    locked: true,
    lockedBy: { kind: "person", name: "Sam" },
    z: "b0",
    parent: "f1",
  });
  assertEquals(board.lockOf("later"), { locked: true, by: { kind: "person", name: "Sam" } });
  assertEquals(foreignBlock(board, "later")?.parent, "f1");
});

Deno.test("every other edit reads a later version's block as missing and changes nothing", () => {
  const board = Board.create();
  writeLater(board, "later", "__proto__");
  const before = storedOf(board, "later");
  const edits: (() => void)[] = [
    () => board.resizeBlock("later", 10, 10),
    () => board.setTitle("later", "renamed"),
    () => board.setCollapsed("later", true),
    () => board.insertText("later", 0, "x"),
    () => board.deleteText("later", 0, 1),
    () => board.setStyle("later", { fill: "#ff0000" }),
    () => board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10, parent: "later" }),
  ];
  for (const edit of edits) assertThrows(edit, BoardError);
  board.commit();
  assertEquals(storedOf(board, "later"), before);
});

Deno.test("a move here and the later version's own edit merge, each kept", () => {
  const board = Board.create();
  writeLater(board, "later", "hologram");
  // The later version holds the same board and edits its own field while this build moves it.
  const other = CrdtDocument.create();
  other.import(board.document.exportSince(null));
  const theirs = loroOf(other).getMap("blocks").get("later");
  assert(theirs instanceof LoroMap);
  theirs.set("hologram.depth", 9);
  other.commit("deeper");
  board.moveBlock("later", 1, 2);
  board.commit("moved here");
  board.document.import(other.exportSince(board.document.version()));
  other.import(board.document.exportSince(other.version()));
  const here = storedOf(board, "later");
  const place = foreignBlock(board, "later");
  assertEquals([place?.x, place?.y, here["hologram.depth"]], [1, 2, 9]);
  assertEquals(storedOf(Board.open(other), "later"), here, "the replicas agree");
});

Deno.test("removing a frame leaves a later version's block in it as stored", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 1_000, h: 1_000 });
  writeLater(board, "later", "hologram");
  board.setParent("later", "f1");
  board.removeBlock("f1");
  board.commit();
  assertEquals(storedOf(board, "later")["parent"], "f1", "not rewritten");
  assertEquals(foreignBlock(board, "later")?.parent, null, "but read as on the board");
});
