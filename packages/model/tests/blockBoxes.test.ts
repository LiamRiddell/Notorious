/**
 * @module
 * Every block's box in the board index's `boxes` root (ADR-0414 §1, #1663): `<id>` is `[x, y]`
 * and `<id>.s` is `[w, h]`, the only place a box is stored. A move and a resize made at once on two
 * replicas both stay; a hostile value reads as missing and is never rewritten; a block added and
 * removed leaves no key; first paint reads the root once and culls to the view.
 */
import "#sticky-kind";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { boxesInView, readBoxes, readPlace, readSize } from "../src/blockBoxes.ts";

/**
 * A board holding sticky `a` at (10, 20), 200 by 100.
 */
function boardWithSticky(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 10, y: 20, w: 200, h: 100 });
  board.commit("add a");
  return board;
}

/**
 * The `boxes` root of `board`'s document.
 */
function boxesOf(board: Board): LoroMap {
  return loroOf(board.document).getMap("boxes");
}

Deno.test("boxes: an added block's box is two keys of boxes, and its own map holds no x, y, w or h", () => {
  const board = boardWithSticky();
  assertEquals(boxesOf(board).get("a"), [10, 20]);
  assertEquals(boxesOf(board).get("a.s"), [200, 100]);
  const own = loroOf(board.document).getMap("blocks").get("a");
  assert(own instanceof LoroMap);
  for (const field of ["x", "y", "w", "h"]) assertEquals(own.get(field), undefined, field);
  const block = board.block("a");
  assertEquals([block?.x, block?.y, block?.w, block?.h], [10, 20, 200, 100]);
  // A move writes the place alone, and a resize the size alone.
  board.moveBlock("a", 5, 6);
  board.resizeBlock("a", 300, 150);
  board.commit("move and resize");
  assertEquals([boxesOf(board).get("a"), boxesOf(board).get("a.s")], [[5, 6], [300, 150]]);
  assertEquals(board.placeOf("a"), { x: 5, y: 6 });
  assertEquals([board.fieldOf("a", "x"), board.fieldOf("a", "w")], [5, 300]);
});

Deno.test("boxes: a move on one replica and a resize on another at once keep both", () => {
  const here = boardWithSticky();
  const there = CrdtDocument.create();
  there.import(here.document.exportSince(null));
  const other = Board.open(there);
  here.moveBlock("a", 400, 500);
  here.commit("moved here");
  other.resizeBlock("a", 640, 320);
  other.commit("resized there");
  here.document.import(there.exportSince(here.document.version()));
  there.import(here.document.exportSince(there.version()));
  for (const board of [here, other]) {
    const block = board.block("a");
    assertEquals([block?.x, block?.y, block?.w, block?.h], [400, 500, 640, 320]);
  }
});

Deno.test("boxes: a hostile value reads as missing, is never rewritten, and the block still reads", () => {
  const hostile: unknown[] = ["10,20", [Number.NaN, 1], [1e12, 0], [1, 2, 3], [1], null, { x: 1 }];
  for (const value of hostile) {
    const board = boardWithSticky();
    boxesOf(board).set("a", value);
    boxesOf(board).set("a.s", value);
    board.commit("hostile");
    const before = board.document.version();
    const block = board.block("a");
    assert(block !== undefined, JSON.stringify(value));
    // Out of the first frame's cull, and read from its full read with the defaults.
    assertEquals(
      boxesInView(readBoxes(loroOf(board.document)), { x: -1e9, y: -1e9, w: 2e9, h: 2e9 }),
      [],
    );
    assertEquals(board.blocks().has("a"), true);
    board.commit("read only");
    assertEquals(board.document.version(), before, "a read writes nothing");
    assertEquals(boxesOf(board).get("a"), value);
  }
  assertEquals(readPlace([0, 0]), { x: 0, y: 0 });
  assertEquals(readSize([0, 5]), null, "a side is at least 1");
  assertEquals(readSize([1e6, 1e6]), { w: 1e6, h: 1e6 });
  assertEquals(readSize([1e6 + 1, 1]), null);
  assertEquals(readPlace([-1e9, 1e9]), { x: -1e9, y: 1e9 });
  assertEquals(readPlace([Infinity, 0]), null);
});

Deno.test("boxes: a key of a prototype name, of no block, or of a block that is gone is never read as a box", () => {
  const board = boardWithSticky();
  for (const word of PROTOTYPE_WORDS) {
    boxesOf(board).set(word, [1, 1]);
    boxesOf(board).set(`${word}.s`, [1, 1]);
  }
  boxesOf(board).set("gone", [0, 0]);
  boxesOf(board).set("gone.s", [10, 10]);
  boxesOf(board).set("a.b.s", [10, 10]);
  board.commit("keys");
  const boxes = readBoxes(loroOf(board.document));
  assertFalse(boxes.has("a.b"));
  assertEquals(boxes.get("a"), { place: { x: 10, y: 20 }, size: { w: 200, h: 100 } });
  // The board reads only the blocks it holds: a box with no block is ignored.
  assertEquals([...board.blocks().keys()], ["a"]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype, "nothing was polluted");
});

Deno.test("boxes: a block added and removed leaves no key", () => {
  const board = boardWithSticky();
  board.addBlock({ id: "b", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  board.removeBlock("b");
  board.removeBlock("a");
  board.commit("gone");
  assertEquals(boxesOf(board).keys(), []);
});

Deno.test("boxes: the view's cull keeps only boxes that meet it", () => {
  const board = Board.create();
  board.addBlock({ id: "in", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "edge", kind: "sticky", x: 990, y: 990, w: 100, h: 100 });
  board.addBlock({ id: "out", kind: "sticky", x: 5_000, y: 0, w: 100, h: 100 });
  board.commit();
  const view = { x: 0, y: 0, w: 1_000, h: 1_000 };
  assertEquals(boxesInView(readBoxes(loroOf(board.document)), view).sort(), ["edge", "in"]);
});
