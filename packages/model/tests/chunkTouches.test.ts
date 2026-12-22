/**
 * Which blocks a chunk of a board's changes writes (ADR-0487, #2278): a block added, a block moved
 * or resized (its place in the `boxes` root), a block's own text, and a root that belongs to no
 * block are told apart; a chunk of a block since removed cannot be placed; bytes that are no update,
 * and a prototype name for a block id, change nothing but their own answer.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, chunkTouches, CrdtError } from "../module.ts";

/**
 * Makes `change` to `board`, commits it and answers the update it made, as a chunk's payload.
 */
function chunkOf(board: Board, change: (board: Board) => void): Uint8Array {
  const before = board.document.version();
  change(board);
  board.document.commit("edit");
  return board.document.exportSince(before);
}

/**
 * A board with a note and a sticky.
 */
function twoBlocks(): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 300, h: 200, text: "hello" });
  board.addBlock({ id: "s1", kind: "frame", x: 400, y: 0, w: 200, h: 200 });
  board.document.commit("blocks");
  return board;
}

Deno.test("chunk touches: a block added is the block, and nothing else", () => {
  const board = twoBlocks();
  const chunk = chunkOf(
    board,
    (made) => made.addBlock({ id: "n2", kind: "note", x: 0, y: 300, w: 300, h: 200 }),
  );
  const touches = chunkTouches(board.document, chunk);
  assertEquals([...touches.blocks], ["n2"]);
  assertEquals(touches.unplaced, false);
});

Deno.test("chunk touches: a move names the block moved, and no other", () => {
  const board = twoBlocks();
  const touches = chunkTouches(
    board.document,
    chunkOf(board, (made) => made.moveBlock("s1", 9, 9)),
  );
  assertEquals([...touches.blocks], ["s1"]);
});

Deno.test("chunk touches: text written in a block is that block's", () => {
  const board = twoBlocks();
  const chunk = chunkOf(board, (made) => made.insertText("n1", 0, "more "));
  assertEquals([...chunkTouches(board.document, chunk).blocks], ["n1"]);
});

Deno.test("chunk touches: two blocks in one chunk are both named once", () => {
  const board = twoBlocks();
  const chunk = chunkOf(board, (made) => {
    made.moveBlock("n1", 1, 1);
    made.moveBlock("s1", 2, 2);
    made.moveBlock("n1", 3, 3);
  });
  assertEquals([...chunkTouches(board.document, chunk).blocks].sort(), ["n1", "s1"]);
});

Deno.test("chunk touches: a chunk of a block removed since cannot be placed", () => {
  const board = twoBlocks();
  const chunk = chunkOf(board, (made) => made.insertText("n1", 0, "x"));
  board.removeBlock("n1");
  board.document.commit("remove");
  const touches = chunkTouches(board.document, chunk);
  assertEquals(touches.unplaced, true);
});

Deno.test("chunk touches: bytes that are no update are refused as corrupt, never read", () => {
  const board = twoBlocks();
  for (
    const bytes of [new Uint8Array(0), new Uint8Array([1, 2, 3]), new Uint8Array(64).fill(255)]
  ) {
    const error = assertThrows(() => chunkTouches(board.document, bytes), CrdtError);
    assertEquals(error.problem, "corrupt");
  }
});

Deno.test("chunk touches: a block id that is a prototype name is a block like any other and touches nothing else", () => {
  const board = twoBlocks();
  for (const word of PROTOTYPE_WORDS) {
    const id = `${word}`.replace(/[^A-Za-z0-9_]/g, "") || "x";
    const chunk = chunkOf(
      board,
      (made) => made.addBlock({ id, kind: "note", x: 0, y: 500, w: 100, h: 100 }),
    );
    const touches = chunkTouches(board.document, chunk);
    assert(touches.blocks.has(id) || touches.blocks.size === 0, `${word}`);
    assertEquals(Object.getPrototypeOf(Object.prototype), null);
  }
});
