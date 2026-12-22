/**
 * @module
 * Ordering frames through the commands (#139, ADR-0205): `board.frame.reorder` puts frames before
 * or after another on its level, giving keys to the unkeyed frames it passes so they keep their
 * places, writes nothing when the order is already that, and refuses a frame on another level, the
 * frame itself, a block that is not a frame and a missing one; `board.frame.organize` takes every
 * key away; undo sets each key back. Hostile: oversized and repeated id lists, a place that is no
 * side, prototype words as frame ids, and keys with no room between them.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { FRAME, inFrameOrder } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError, inverseOf } from "@notorious/commands";
import {
  FRAMES_COMMANDS,
  MAX_REORDERED_FRAMES,
  planOrganize,
  planReorder,
} from "@notorious/plugin-frames/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with frames a to d down the page, frames i1 and i2 inside a, and a note n.
 */
function framesBoard(): Board {
  const board = Board.create();
  for (const [at, id] of ["a", "b", "c", "d"].entries()) {
    board.addBlock({ id, kind: "frame", x: 0, y: at * 2_000, w: 1_000, h: 1_000 });
  }
  board.addBlock({ id: "i1", kind: "frame", x: 10, y: 10, w: 100, h: 100, parent: "a" });
  board.addBlock({ id: "i2", kind: "frame", x: 10, y: 500, w: 100, h: 100, parent: "a" });
  board.addBlock({ id: "n", kind: "note", x: 0, y: 9_000, w: 300, h: 200 });
  board.commit();
  return board;
}

/**
 * The plan of a command on `board`, read through its input.
 */
function plan(name: string, input: unknown, board: Board): readonly BoardOperation[] {
  const command = createRegistry([FRAMES_COMMANDS]).edit(name);
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * Applies frameOrder edits to `board`.
 */
function apply(board: Board, edits: readonly BoardOperation[]): void {
  for (const edit of edits) {
    if (edit.action === "frameOrder") board.setFrameOrder(edit.id, edit.frameOrder);
  }
  board.commit();
}

/**
 * The frames on the board's level, in the order of frames.
 */
function topOrder(board: Board): string[] {
  const top = [...board.blocks().values()].filter((block) =>
    block.kind === FRAME.kind && block.parent === null
  );
  return inFrameOrder(top).map((block) => block.id);
}

Deno.test("reorder: the third frame goes to the top, and the frames it passes keep their places", () => {
  const board = framesBoard();
  const edits = plan("board.frame.reorder", { ids: ["c"], frame: "a", place: "before" }, board);
  // c is keyed ahead of every frame; a and b need no key, since c alone moves above them.
  assertEquals(edits.map((edit) => edit.action === "frameOrder" ? edit.id : ""), ["c"]);
  apply(board, edits);
  assertEquals(topOrder(board), ["c", "a", "b", "d"]);
  // Now d after a: a is passed while unkeyed, so it is keyed too, ahead of d.
  apply(board, plan("board.frame.reorder", { ids: ["d"], frame: "a", place: "after" }, board));
  assertEquals(topOrder(board), ["c", "a", "d", "b"]);
});

Deno.test("reorder: several frames move together in the order given", () => {
  const board = framesBoard();
  apply(
    board,
    plan("board.frame.reorder", { ids: ["d", "b"], frame: "a", place: "before" }, board),
  );
  assertEquals(topOrder(board), ["d", "b", "a", "c"]);
  apply(board, plan("board.frame.reorder", { ids: ["a", "d"], frame: "c", place: "after" }, board));
  assertEquals(topOrder(board), ["b", "c", "a", "d"]);
});

Deno.test("reorder: an order that is already so changes nothing", () => {
  const board = framesBoard();
  assertEquals(plan("board.frame.reorder", { ids: ["b"], frame: "a", place: "after" }, board), []);
  assertEquals(planOrganize(board), [], "nothing to organize on a board in reading order");
});

Deno.test("reorder: frames inside a frame are ordered among themselves", () => {
  const board = framesBoard();
  apply(board, plan("board.frame.reorder", { ids: ["i2"], frame: "i1", place: "before" }, board));
  assertEquals(board.block("i2")?.frameOrder !== undefined, true);
  assertEquals(topOrder(board), ["a", "b", "c", "d"], "the board's level is as it was");
});

Deno.test("reorder: refused for another level, itself, a non-frame and a missing block", () => {
  const board = framesBoard();
  const refused = (input: unknown) =>
    assertThrows(() => plan("board.frame.reorder", input, board), CommandError);
  assertEquals(refused({ ids: ["i1"], frame: "b", place: "before" }).reason, "invalid");
  assertEquals(refused({ ids: ["a"], frame: "a", place: "before" }).reason, "invalid");
  assertEquals(refused({ ids: ["n"], frame: "a", place: "before" }).reason, "bad_block");
  assertEquals(refused({ ids: ["a"], frame: "n", place: "before" }).reason, "bad_block");
  assertEquals(refused({ ids: ["gone"], frame: "a", place: "before" }).reason, "missing");
  assertEquals(refused({ ids: ["a"], frame: "gone", place: "after" }).reason, "missing");
});

Deno.test("reorder: hostile: the input is one to 10,000 frames, none twice, before or after", () => {
  const command = createRegistry([FRAMES_COMMANDS]).edit("board.frame.reorder");
  assert(command !== undefined);
  assertEquals(command.effect, "write");
  const many = Array.from({ length: MAX_REORDERED_FRAMES + 1 }, (_, at) => `f${at}`);
  for (const ids of [[], ["a", "a"], many, "a", [""], ["a".repeat(65)]]) {
    assertThrows(
      () => command.input.read({ ids, frame: "b", place: "before" }, "input"),
      InputError,
    );
  }
  for (const place of ["above", "", null, 1, "__proto__"]) {
    assertThrows(() => command.input.read({ ids: ["a"], frame: "b", place }, "input"), InputError);
  }
});

Deno.test("reorder: hostile: prototype words as frame ids reorder as any other", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const [at, word] of words.entries()) {
      board.addBlock({ id: word, kind: "frame", x: 0, y: at * 2_000, w: 100, h: 100 });
    }
    const last = words.at(-1) ?? "";
    const first = words[0] ?? "";
    apply(board, planReorder(board, { ids: [last], frame: first, place: "before" }));
    assertEquals(topOrder(board)[0], last);
  });
});

Deno.test("reorder: two frames with one key make room by giving their neighbors new keys", () => {
  const board = framesBoard();
  board.setFrameOrder("a", "V1");
  board.setFrameOrder("b", "V1");
  board.commit();
  apply(board, planReorder(board, { ids: ["c"], frame: "b", place: "before" }));
  assertEquals(topOrder(board).slice(0, 3), ["a", "c", "b"]);
});

Deno.test("organize: every key is taken away, and undo sets each back", () => {
  const board = framesBoard();
  apply(board, plan("board.frame.reorder", { ids: ["d"], frame: "a", place: "before" }, board));
  apply(board, plan("board.frame.reorder", { ids: ["i2"], frame: "i1", place: "before" }, board));
  const keyed = ["d", "i2"].map((id) => board.block(id)?.frameOrder);
  const edits = plan("board.frame.organize", {}, board);
  assertEquals(edits.length, 2);
  const undo = edits.flatMap((edit) => inverseOf(board, edit));
  apply(board, edits);
  assertEquals(topOrder(board), ["a", "b", "c", "d"]);
  apply(board, undo);
  assertEquals(["d", "i2"].map((id) => board.block(id)?.frameOrder), keyed);
});
