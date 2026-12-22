/**
 * Frames nested in frames (#144, ADR-0102): any depth up to MAX_FRAME_DEPTH, counting the frames
 * above the new parent and what the moved frame holds below it, refused past it by name; a frame
 * never goes inside itself or its own contents; and two replicas nesting two frames in each other
 * at once settle on the same frames.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { type BlockInput, Board, BoardError, CrdtDocument } from "../module.ts";
import { MAX_FRAME_DEPTH } from "../src/limits.ts";

const frame = (id: string, parent?: string): BlockInput => ({
  id,
  kind: "frame",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  ...(parent === undefined ? {} : { parent }),
});

/**
 * A chain of `count` frames, each inside the one before: c0 on the board, c1 in c0, and so on.
 */
function chain(board: Board, count: number, prefix = "c"): void {
  for (let at = 0; at < count; at++) {
    board.addBlock(frame(`${prefix}${at}`, at === 0 ? undefined : `${prefix}${at - 1}`));
  }
}

Deno.test("frame nesting: a chain of three nests and moves to another frame whole", () => {
  const board = Board.create();
  chain(board, 3);
  board.addBlock(frame("other"));
  board.setParent("c0", "other");
  assertEquals(
    ["c0", "c1", "c2"].map((id) => board.block(id)?.parent),
    ["other", "c0", "c1"],
  );
});

Deno.test("frame nesting: frames nest as deep as the limit and no deeper, refused by name", () => {
  const board = Board.create();
  // c0 on the board has no frame above it; c64 sits 64 frames deep.
  chain(board, MAX_FRAME_DEPTH + 1);
  assertEquals(board.block(`c${MAX_FRAME_DEPTH}`)?.parent, `c${MAX_FRAME_DEPTH - 1}`);
  const deeper = assertThrows(
    () => board.addBlock(frame("too-deep", `c${MAX_FRAME_DEPTH}`)),
    BoardError,
  );
  assertEquals(deeper.problem, "bad_parent");
  assertEquals(deeper.message, `frames can be nested at most ${MAX_FRAME_DEPTH} deep`);
});

Deno.test("frame nesting: what a frame holds counts, so a deep frame cannot nest under a deep one", () => {
  const board = Board.create();
  chain(board, 40, "a");
  chain(board, 30, "b");
  // b0 holds 29 levels below it; under a39 (39 frames above it) the deepest would sit 69 down.
  const refused = assertThrows(() => board.setParent("b0", "a39"), BoardError);
  assertEquals(refused.message, `frames can be nested at most ${MAX_FRAME_DEPTH} deep`);
  assertEquals(board.block("b0")?.parent, null, "nothing changed");
  // Under a30 the deepest sits 31 + 29 = 60 down, which fits.
  board.setParent("b0", "a30");
  assertEquals(board.block("b0")?.parent, "a30");
});

Deno.test("frame nesting: a frame never goes inside itself or what it holds", () => {
  const board = Board.create();
  chain(board, 3);
  for (const target of ["c0", "c1", "c2"]) {
    const refused = assertThrows(() => board.setParent("c0", target), BoardError);
    assertEquals(refused.problem, "bad_parent", target);
  }
});

Deno.test("frame nesting: two replicas nesting two frames in each other settle the same", () => {
  const first = Board.create();
  first.addBlock(frame("f1"));
  first.addBlock(frame("f2"));
  first.commit();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  // At once: one replica nests f1 in f2, the other f2 in f1.
  first.setParent("f1", "f2");
  second.setParent("f2", "f1");
  first.commit();
  second.commit();
  second.document.import(first.document.exportSince(null));
  first.document.import(second.document.exportSince(null));
  const parents = (board: Board) => ["f1", "f2"].map((id) => board.block(id)?.parent ?? null);
  assertEquals(parents(first), parents(second));
  // The loop is broken: at most one of them is inside the other.
  assertEquals(parents(first).filter((parent) => parent !== null).length <= 1, true);
});
