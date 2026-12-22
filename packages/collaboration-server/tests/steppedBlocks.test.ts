/**
 * @module
 * The blocks an undo or redo reports and needs (#196): the blocks it changed that are still on
 * the board, which the writer selects; the first block it needs that someone removed; and the
 * blocks its edits name, for asking who changed them.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { blocksNamed } from "../src/applyOperations.ts";
import { missingBlock, steppedBlocks } from "../src/operationBlocks.ts";

/**
 * A board with frame f holding note a, and sticky b on the board, joined by connector c.
 */
function sampleBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 500, h: 500 });
  board.addBlock({ id: "a", kind: "note", x: 1, y: 1, w: 10, h: 10, text: "hi", parent: "f" });
  board.addBlock({ id: "b", kind: "sticky", x: 2, y: 2, w: 10, h: 10 });
  board.addConnector("c", "a", "b");
  board.commit();
  return board;
}

Deno.test("stepped blocks: each block an edit names, once, in order", () => {
  const board = sampleBoard();
  assertEquals(
    steppedBlocks(board, [
      { action: "move", id: "b", x: 0, y: 0 },
      { action: "resize", id: "a", w: 5, h: 5 },
      { action: "move", id: "b", x: 1, y: 1 },
    ]),
    ["b", "a"],
  );
});

Deno.test("stepped blocks: a frame a block moves into is not named", () => {
  const board = sampleBoard();
  assertEquals(steppedBlocks(board, [{ action: "parent", id: "b", parent: "f" }]), ["b"]);
});

Deno.test("stepped blocks: blocks put back are named by the top-level ones", () => {
  const board = Board.create();
  board.addBlock({ id: "g", kind: "frame", x: 0, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 10, h: 10, parent: "g" });
  board.commit();
  assertEquals(
    steppedBlocks(board, [
      { action: "add", block: { id: "g", kind: "frame", x: 0, y: 0, w: 100, h: 100 } },
      { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 10, h: 10, parent: "g" } },
    ]),
    ["g"],
  );
});

Deno.test("stepped blocks: removed blocks and connectors are not named", () => {
  const board = sampleBoard();
  assertEquals(
    steppedBlocks(board, [
      { action: "remove", id: "gone" },
      { action: "disconnect", id: "c" },
      { action: "z", item: "connector", id: "c", z: "a0" },
      { action: "style", id: "b", style: { fill: "#ffd02f" } },
    ]),
    ["b"],
  );
  assertEquals(steppedBlocks(board, []), []);
});

Deno.test("missing block: the first block an edit needs that is gone", () => {
  const board = sampleBoard();
  assertEquals(missingBlock(board, [{ action: "move", id: "b", x: 0, y: 0 }]), undefined);
  assertEquals(
    missingBlock(board, [
      { action: "move", id: "b", x: 0, y: 0 },
      { action: "move", id: "gone", x: 0, y: 0 },
    ]),
    "gone",
  );
  assertEquals(missingBlock(board, [{ action: "parent", id: "b", parent: "gone" }]), "gone");
  assertEquals(
    missingBlock(board, [
      { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1, parent: "gone" } },
    ]),
    "gone",
    "a block put back into a frame someone removed",
  );
});

Deno.test("missing block: blocks the edits add themselves are not missing", () => {
  const board = sampleBoard();
  assertEquals(
    missingBlock(board, [
      { action: "add", block: { id: "g", kind: "frame", x: 0, y: 0, w: 1, h: 1 } },
      { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1, parent: "g" } },
      { action: "insert", id: "n", at: 0, text: "x" },
    ]),
    undefined,
  );
  assertEquals(missingBlock(board, [{ action: "disconnect", id: "gone" }]), undefined);
});

Deno.test("blocks named: added and edited blocks, once each, never connectors", () => {
  assertEquals(
    blocksNamed([
      { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1 } },
      { action: "insert", id: "n", at: 0, text: "x" },
      { action: "connect", id: "c", from: "n", to: "b" },
      { action: "title", id: "b", title: "t" },
    ]),
    ["n", "b"],
  );
});

Deno.test("stepped blocks: hostile: prototype names are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const words = PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each));
    for (const word of words) board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 1, h: 1 });
    board.commit();
    const moves = words.map((id) => ({ action: "move" as const, id, x: 1, y: 1 }));
    assertEquals(steppedBlocks(board, moves), words);
    assertEquals(missingBlock(board, moves), undefined);
    assertEquals(blocksNamed(moves), words);
  });
});

Deno.test("stepped blocks: a reconnect is a connector's edit, and needs the block it joins", () => {
  const board = sampleBoard();
  const to = (block: string) => ({
    action: "reconnect" as const,
    id: "c",
    end: "to" as const,
    block,
    anchor: "auto" as const,
  });
  assertEquals(steppedBlocks(board, [to("b")]), []);
  assertEquals(missingBlock(board, [to("b")]), undefined);
  assertEquals(missingBlock(board, [to("gone")]), "gone");
  assertEquals(blocksNamed([to("b")]), []);
});

Deno.test("missing block: a connector drawn again needs the block at each end (#839)", () => {
  const board = sampleBoard();
  const connect = (from: string | { x: number; y: number }, to: string) => ({
    action: "connect" as const,
    id: "d",
    from,
    to,
  });
  assertEquals(missingBlock(board, [connect("a", "b")]), undefined);
  assertEquals(missingBlock(board, [connect("a", "gone")]), "gone");
  assertEquals(missingBlock(board, [connect("gone", "b")]), "gone");
  assertEquals(missingBlock(board, [connect({ x: 5, y: 5 }, "b")]), undefined, "a free end");
  assertEquals(
    missingBlock(board, [
      { action: "add", block: { id: "n", kind: "note", x: 0, y: 0, w: 1, h: 1 } },
      connect("n", "b"),
    ]),
    undefined,
    "a block the edits put back",
  );
});

Deno.test("missing block: hostile: a connector drawn to a gone end with a prototype name", async () => {
  await expectPrototypeUntouched(() => {
    const board = sampleBoard();
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      assertEquals(
        missingBlock(board, [{ action: "connect", id: "d", from: "a", to: word }]),
        word,
      );
    }
  });
});
