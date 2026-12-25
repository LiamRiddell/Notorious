/**
 * @module
 * Folding through the commands (#550, ADR-0139): `board.block.fold` plans one `fold` per block
 * that changes, leaves a block already folded that way alone, refuses folding a block no flow
 * leaves for another block (a connector to itself or to a free point included) while unfolding one
 * is allowed, and keeps a missing block for the board to refuse. Hostile: oversized and repeated
 * id lists, a fold that is not true or false, blocks named like inherited properties, and 10,000
 * blocks folded in one change reading the flows once.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, createRegistry, InputError } from "../module.ts";
import { foldEdits, leadsNowhere, MAX_FOLDED_BLOCKS } from "../src/foldPlans.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The plan of `board.block.fold` for `ids` and `folded` on `board`.
 */
function fold(ids: readonly string[], folded: boolean, board: Board) {
  const command = createRegistry().edit("board.block.fold");
  assert(command !== undefined);
  return command.plan(command.input.read({ ids, folded }, "input"), board, { board: BOARD });
}

/**
 * A board where a leads to b, b to c, l loops to itself, p has a line to a point, and z is alone.
 */
function flowBoard(): Board {
  const board = Board.create();
  for (const id of ["a", "b", "c", "l", "p", "z"]) {
    board.addBlock({ id, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  }
  board.addConnector("c1", "a", "b");
  board.addConnector("c2", "b", "c");
  board.addConnector("c3", "l", "l");
  board.addConnector("c4", "p", { x: 900, y: 900 });
  board.commit();
  return board;
}

Deno.test("fold command: one fold per block that changes, as one change", () => {
  const board = flowBoard();
  assertEquals(fold(["a", "b"], true, board), [
    { action: "fold", id: "a", folded: true },
    { action: "fold", id: "b", folded: true },
  ]);
  board.setFolded("a", true);
  // a is folded already: only b changes; unfolding touches only a.
  assertEquals(fold(["a", "b"], true, board), [{ action: "fold", id: "b", folded: true }]);
  assertEquals(fold(["a", "b"], false, board), [{ action: "fold", id: "a", folded: false }]);
  assertEquals(fold(["c"], false, board), []);
});

Deno.test("fold command: folding a block no flow leaves is refused; unfolding it is not", () => {
  const board = flowBoard();
  for (const id of ["c", "l", "p", "z"]) {
    const refused = assertThrows(() => fold(["a", id], true, board), CommandError);
    assertEquals([refused.reason, refused.message], ["invalid", leadsNowhere(id)]);
  }
  // A fold left behind when its connectors went can still be cleared.
  board.setFolded("z", true);
  assertEquals(fold(["z"], false, board), [{ action: "fold", id: "z", folded: false }]);
  // A missing block is kept, for the board to refuse by name.
  assertEquals(fold(["gone"], true, board), [{ action: "fold", id: "gone", folded: true }]);
});

Deno.test("fold command: a connector the run drew before the fold counts as a flow", () => {
  const board = flowBoard();
  const folded = [{ action: "fold" as const, id: "z", folded: true }];
  assertEquals(foldEdits(board, ["z"], true, [{ id: "n", from: "z", to: "a" }]), folded);
  // A loop, a free end and another block's connector still lead nowhere.
  for (
    const drawn of [
      { id: "n", from: "z", to: "z" },
      { id: "n", from: "z", to: { x: 0, y: 0 } },
      { id: "n", from: "a", to: "z" },
    ]
  ) {
    assertThrows(() => foldEdits(board, ["z"], true, [drawn]), CommandError, leadsNowhere("z"));
  }
  // One drawn again under its id is read as drawn, not as the board still holds it.
  const again = [{ id: "c2", from: "a", to: "c" }];
  assertThrows(() => foldEdits(board, ["b"], true, again), CommandError, leadsNowhere("b"));
});

Deno.test("fold command: hostile: the input is one to 10,000 blocks, none twice, and a boolean", () => {
  const command = createRegistry().edit("board.block.fold");
  assert(command !== undefined);
  assertEquals(command.effect, "write");
  const many = Array.from({ length: MAX_FOLDED_BLOCKS + 1 }, (_, at) => `b${at}`);
  for (const ids of [[], ["a", "a"], many, "a", [""], ["a".repeat(65)]]) {
    assertThrows(() => command.input.read({ ids, folded: true }, "input"), InputError);
  }
  for (const folded of [1, "true", null, undefined, {}]) {
    assertThrows(() => command.input.read({ ids: ["a"], folded }, "input"), InputError);
  }
});

Deno.test("fold command: hostile: blocks named like inherited properties fold as any other", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of words) {
      board.addBlock({ id: word, kind: "note", x: 0, y: 0, w: 300, h: 200 });
    }
    words.slice(1).forEach((word, at) => board.addConnector(`c${at}`, words[at] ?? "", word));
    const leading = words.slice(0, -1);
    assertEquals(foldEdits(board, leading, true).length, leading.length);
    const last = words[words.length - 1] ?? "";
    assertThrows(() => foldEdits(board, [last], true), CommandError, leadsNowhere(last));
  });
});

Deno.test("fold command: hostile: 10,000 blocks fold in one change", () => {
  const board = Board.create();
  const ids = Array.from({ length: MAX_FOLDED_BLOCKS }, (_, at) => `b${at}`);
  for (const id of ids) board.addBlock({ id, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "end", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  ids.forEach((id, at) => board.addConnector(`c${at}`, id, ids[at + 1] ?? "end"));
  board.commit();
  const started = performance.now();
  assertEquals(fold(ids, true, board).length, MAX_FOLDED_BLOCKS);
  const took = performance.now() - started;
  assertFasterThan(took, 5_000, `took ${took} ms`);
});
