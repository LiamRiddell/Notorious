/**
 * Removing a frame hands what it holds to the frame it sits in, or to the board (ADR-0093).
 */
import { assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { type BlockInput, Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const frame = (id: string, extra: Partial<BlockInput> = {}): BlockInput => ({
  id,
  kind: "frame",
  x: 0,
  y: 0,
  w: 640,
  h: 400,
  ...extra,
});

const note = (id: string, extra: Partial<BlockInput> = {}): BlockInput => ({
  id,
  kind: "note",
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  ...extra,
});

/**
 * Two replicas of one board, and a way to exchange everything between them.
 */
function pair(): { first: Board; second: Board; sync: () => void } {
  const first = Board.create();
  first.commit();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  const sync = () => {
    first.commit();
    second.commit();
    second.document.import(first.document.exportSince(null));
    first.document.import(second.document.exportSince(null));
  };
  return { first, second, sync };
}

/**
 * Writes a field straight into a block's map, as a hostile or newer document might.
 */
function writeRaw(board: Board, id: string, key: string, value: unknown): void {
  const block = loroOf(board.document).getMap("blocks").get(id);
  if (block instanceof LoroMap) Reflect.apply(block.set, block, [key, value]);
}

Deno.test("frame removal: a frame inside a frame hands what it holds to the outer frame", () => {
  const board = Board.create();
  board.addBlock(frame("f1"));
  board.addBlock(frame("f2", { x: 10, y: 10, w: 300, h: 300, parent: "f1" }));
  board.addBlock(note("n1", { parent: "f2", x: 40, y: 50 }));
  board.addBlock(frame("f3", { x: 20, y: 20, w: 100, h: 100, parent: "f2" }));
  board.removeBlock("f2");
  assertEquals(board.block("n1")?.parent, "f1");
  assertEquals(board.block("f3")?.parent, "f1");
  // Removing a frame moves nothing.
  assertEquals([board.block("n1")?.x, board.block("n1")?.y], [40, 50]);
  board.removeBlock("f1");
  assertEquals(board.block("n1")?.parent, null);
  assertEquals(board.block("f3")?.parent, null);
});

Deno.test("frame removal: a frame on the board leaves its contents on the board", () => {
  const board = Board.create();
  board.addBlock(frame("f1"));
  board.addBlock(note("n1", { parent: "f1" }));
  board.addBlock(note("n2"));
  board.addConnector("c1", "n1", "n2");
  board.addConnector("c2", "f1", "n2");
  board.removeBlock("f1");
  assertEquals(board.block("n1")?.parent, null);
  // Only the connector touching the frame goes.
  assertEquals([...board.connectors().keys()], ["c1"]);
});

Deno.test("frame removal: two frames a merge left holding each other never hold themselves", () => {
  const { first, second, sync } = pair();
  first.addBlock(frame("f1"));
  first.addBlock(frame("f2"));
  sync();
  first.setParent("f1", "f2");
  second.setParent("f2", "f1");
  sync();
  first.removeBlock("f1");
  assertEquals(first.parentOf("f2"), null);
  assertEquals(first.block("f2")?.parent, null);
});

Deno.test("frame removal: a hostile parent reads as the board for what the frame held", () => {
  for (const parent of ["n9", "gone", "__proto__", "constructor", 7, null, { id: "f1" }]) {
    const board = Board.create();
    board.addBlock(frame("f1"));
    board.addBlock(note("n9"));
    board.addBlock(frame("f2", { parent: "f1" }));
    board.addBlock(note("n1", { parent: "f2" }));
    // A note, a missing block, a prototype word or a value that is no id as the frame's parent.
    writeRaw(board, "f2", "parent", parent);
    board.removeBlock("f2");
    assertEquals(board.parentOf("n1"), null, `parent ${String(parent)}`);
    assertEquals(board.block("n1")?.parent, null);
  }
});

Deno.test("frame removal: a block of a kind this build does not know keeps its stored parent", () => {
  const board = Board.create();
  board.addBlock(frame("f1"));
  board.addBlock(frame("f2", { parent: "f1" }));
  board.addBlock(note("n1", { parent: "f2" }));
  writeRaw(board, "n1", "kind", "hologram");
  board.removeBlock("f2");
  assertEquals(board.parentOf("n1"), "f2");
});

Deno.test("frame removal: both replicas settle on the same frames after a removal", () => {
  const { first, second, sync } = pair();
  first.addBlock(frame("f1"));
  first.addBlock(frame("f2", { parent: "f1" }));
  first.addBlock(note("n1", { parent: "f2" }));
  sync();
  // One replica removes the inner frame while the other takes the card out of it.
  first.removeBlock("f2");
  second.setParent("n1", null);
  sync();
  assertEquals(first.block("n1")?.parent, second.block("n1")?.parent);
  assertEquals(first.blockCount, second.blockCount);
});
