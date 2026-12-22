/**
 * @module
 * Blocks the app does not show are kept, never dropped (ADR-0357): a block of a kind a later
 * version wrote, a field this version does not know and a block of a kind whose plugin is off
 * all load without a crash, are left out of what the board reads or read as they are, and come
 * back out of a save exactly as they went in, so a plugin that is off, or an older build, loses
 * none of the person's work. The model has no plugins: nothing here depends on one. A stamp is a
 * kind this model does not know until the stamps plugin's model part joins (ADR-0368), so a stored
 * stamp is kept the same way, as a process composed without the plugin keeps it, and so are a
 * stored shape (ADR-0385) and a stored drawing (ADR-0390).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { blockDefinition } from "../blocks.ts";
import { Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { KNOWN_KINDS } from "./knownKinds.ts";
import { SAMPLES } from "./kindSamples.ts";

/**
 * A board holding one block of every kind this build knows, each on a row of its own.
 */
function everyKindBoard(): Board {
  const board = Board.create();
  KNOWN_KINDS.forEach((kind, index) => {
    const sample = SAMPLES[kind];
    board.addBlock({
      id: `${kind}-1`,
      kind,
      x: 10,
      y: 300 * index,
      w: sample.w ?? 320,
      h: sample.h ?? 200,
      ...(sample.title === undefined ? {} : { title: sample.title }),
      ...(sample.text === undefined ? {} : { text: sample.text }),
      ...(sample.style === undefined ? {} : { style: sample.style }),
      ...(sample.points === undefined ? {} : { points: sample.points }),
      ...(sample.image === undefined ? {} : { image: sample.image }),
      ...(sample.href === undefined ? {} : { href: sample.href }),
      ...(sample.target === undefined ? {} : { target: sample.target }),
      ...(sample.table === undefined ? {} : { table: sample.table }),
    });
  });
  board.commit("every kind");
  return board;
}

/**
 * The same document, read back from a snapshot as another replica reads it.
 */
function reloaded(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return Board.open(document);
}

/**
 * Plants a block of a kind and a field this build does not know, written as a later version
 * would: the same map every block is, with a kind no table lists.
 */
function plantFuture(board: Board, id: string): void {
  const blocks = loroOf(board.document).getMap("blocks");
  const stored = blocks.setContainer(id, new LoroMap());
  stored.set("kind", "hologram");
  stored.set("x", 40);
  stored.set("y", 50);
  stored.set("w", 120);
  stored.set("h", 90);
  stored.set("hologram.depth", 7);
  board.commit("a later version");
}

/**
 * What a block's map holds, as plain data.
 */
function storedOf(board: Board, id: string): unknown {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap, `${id} is kept`);
  return stored.toJSON();
}

Deno.test("a board of every kind loads and saves as the same bytes", () => {
  const board = everyKindBoard();
  assertEquals(board.blocks().size, KNOWN_KINDS.length);
  const once = board.document.exportCanonicalSnapshot();
  const twice = reloaded(board).document.exportCanonicalSnapshot();
  assertEquals(twice, once, "a load and a save change nothing");
});

Deno.test("a block of a kind from a later version is left out of the board, not dropped", () => {
  const board = everyKindBoard();
  plantFuture(board, "future-1");
  const before = storedOf(board, "future-1");
  const opened = reloaded(board);
  assertEquals(opened.block("future-1"), undefined, "nothing is drawn for a kind no table lists");
  assert(!opened.blocks().has("future-1"));
  assertEquals(opened.blocks().size, KNOWN_KINDS.length, "the known kinds are all still read");
  assertEquals(storedOf(opened, "future-1"), before, "its map is kept as it was written");
});

Deno.test("an edit to another block leaves a block of a later kind, and its unknown fields, as written", () => {
  const board = everyKindBoard();
  plantFuture(board, "future-1");
  const before = storedOf(board, "future-1");
  const opened = reloaded(board);
  opened.moveBlock("note-1", 500, 600);
  opened.commit("move a note");
  const saved = reloaded(opened);
  assertEquals(storedOf(saved, "future-1"), before, "kind, place and the unknown field survive");
  assertEquals(saved.block("note-1")?.x, 500);
});

Deno.test("a block of a kind from a later version survives a move through another replica", () => {
  const board = everyKindBoard();
  plantFuture(board, "future-1");
  const other = CrdtDocument.create();
  other.import(board.document.exportSince(null));
  const replica = Board.open(other);
  replica.moveBlock("sticky-1", 1, 2);
  replica.commit("move");
  board.document.import(replica.document.exportSince(board.document.version()));
  const kept = storedOf(board, "future-1");
  assert(typeof kept === "object" && kept !== null);
  assertEquals(Reflect.get(kept, "hologram.depth"), 7);
  assertEquals(board.block("sticky-1")?.x, 1);
});

/**
 * Plants a stamp as the stamps plugin's definition writes one: its place, its size, its stamp in
 * its style and who placed it.
 */
function plantStamp(board: Board, id: string): void {
  const stored = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  stored.set("kind", "stamp");
  stored.set("x", 70);
  stored.set("y", 80);
  stored.set("w", 48);
  stored.set("h", 48);
  stored.set("style.stamp", "heart");
  stored.set("created.kind", "person");
  stored.set("created.name", "Ana");
  board.commit("a stamp");
}

Deno.test("a stamp is kept byte for byte by a model its plugin's part never joined", () => {
  assertEquals(blockDefinition("stamp"), undefined, "the stamp's definition is its plugin's");
  const board = everyKindBoard();
  plantStamp(board, "stamp-1");
  const before = storedOf(board, "stamp-1");
  const once = board.document.exportCanonicalSnapshot();
  const opened = reloaded(board);
  assertEquals(opened.block("stamp-1"), undefined, "left out of what the board reads");
  assertEquals(opened.document.exportCanonicalSnapshot(), once, "a load and a save change nothing");
  // An edit to another block, and a merge with a replica that moved one, keep it as it was.
  opened.moveBlock("note-1", 500, 600);
  opened.commit("move a note");
  const other = CrdtDocument.create();
  other.import(opened.document.exportSince(null));
  const replica = Board.open(other);
  replica.moveBlock("sticky-1", 1, 2);
  replica.commit("move");
  opened.document.import(replica.document.exportSince(opened.document.version()));
  assertEquals(storedOf(reloaded(opened), "stamp-1"), before, "kind, place and stamp survive");
  assertEquals(opened.block("sticky-1")?.x, 1);
});

/**
 * Plants a drawing as the drawings plugin's definition writes one: its place, its size, its ink in
 * its style and its points.
 */
function plantDrawing(board: Board, id: string): void {
  const stored = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  stored.set("kind", "stroke");
  stored.set("x", 30);
  stored.set("y", 40);
  stored.set("w", 44);
  stored.set("h", 14);
  stored.set("style.pen", "highlighter");
  stored.set("style.borderWidth", 16);
  stored.set("points", [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5]);
  board.commit("a drawing");
}

Deno.test("a drawing is kept byte for byte by a model its plugin's part never joined", () => {
  assertEquals(blockDefinition("stroke"), undefined, "the drawing's definition is its plugin's");
  const board = everyKindBoard();
  plantDrawing(board, "stroke-1");
  const before = storedOf(board, "stroke-1");
  const once = board.document.exportCanonicalSnapshot();
  const opened = reloaded(board);
  assertEquals(opened.block("stroke-1"), undefined, "left out of what the board reads");
  assertEquals(opened.document.exportCanonicalSnapshot(), once, "a load and a save change nothing");
  // An edit to another block, and a merge with a replica that moved one, keep it as it was.
  opened.moveBlock("note-1", 500, 600);
  opened.commit("move a note");
  const other = CrdtDocument.create();
  other.import(opened.document.exportSince(null));
  const replica = Board.open(other);
  replica.moveBlock("sticky-1", 1, 2);
  replica.commit("move");
  opened.document.import(replica.document.exportSince(opened.document.version()));
  assertEquals(
    storedOf(reloaded(opened), "stroke-1"),
    before,
    "kind, place, ink and points survive",
  );
  assertEquals(opened.block("sticky-1")?.x, 1);
});

/**
 * Plants a shape as the shapes plugin's definition writes one: its place, its size, its outline and
 * fill in its style, and its turn.
 */
function plantShape(board: Board, id: string): void {
  const stored = loroOf(board.document).getMap("blocks").setContainer(id, new LoroMap());
  stored.set("kind", "shape");
  stored.set("x", 300);
  stored.set("y", 40);
  stored.set("w", 200);
  stored.set("h", 120);
  stored.set("style.shape", "hexagon");
  stored.set("style.fill", "#ff8800");
  stored.set("rotation", 30);
  board.commit("a shape");
}

Deno.test("a shape is kept byte for byte by a model its plugin's part never joined", () => {
  assertEquals(blockDefinition("shape"), undefined, "the shape's definition is its plugin's");
  const board = everyKindBoard();
  plantShape(board, "shape-1");
  const before = storedOf(board, "shape-1");
  const once = board.document.exportCanonicalSnapshot();
  const opened = reloaded(board);
  assertEquals(opened.block("shape-1"), undefined, "left out of what the board reads");
  assertEquals(opened.document.exportCanonicalSnapshot(), once, "a load and a save change nothing");
  // An edit to another block, and a merge with a replica that moved one, keep it as it was.
  opened.moveBlock("note-1", 500, 600);
  opened.commit("move a note");
  const other = CrdtDocument.create();
  other.import(opened.document.exportSince(null));
  const replica = Board.open(other);
  replica.moveBlock("sticky-1", 1, 2);
  replica.commit("move");
  opened.document.import(replica.document.exportSince(opened.document.version()));
  assertEquals(
    storedOf(reloaded(opened), "shape-1"),
    before,
    "kind, place, outline and turn survive",
  );
  assertEquals(opened.block("sticky-1")?.x, 1);
});
