/**
 * @module
 * Collapse and expand as commands (#771, ADR-0159): each plans one `collapse` edit per block, in
 * the order given, with the value the command means; the input is a list of one to 10,000 ids, none
 * twice, and the old one-block shape is refused; ids named like inherited properties pass as plain
 * text; and 10,000 blocks plan well inside the 16 ms budget of `cards.collapse.10k`. Only a kind that
 * folds collapses (#1506): the board refuses the rest with `bad_block` (tested through the board
 * actor), expanding one an older board left folded is planned, and its undo plans nothing.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { createRegistry, InputError } from "../module.ts";
import { inverseOf } from "../src/inverse.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board of notes `ids`, those in `collapsed` collapsed.
 */
function boardOf(ids: readonly string[], collapsed: readonly string[] = []): Board {
  const board = Board.create();
  for (const id of ids) {
    board.addBlock({
      id,
      kind: "note",
      x: 0,
      y: 0,
      w: 320,
      h: 240,
      collapsed: collapsed.includes(id),
    });
  }
  return board;
}

/**
 * The plan of `name` for `input` on `board`, an empty board when none is given.
 */
function plan(
  name: "board.block.collapse" | "board.block.expand",
  input: unknown,
  board: Board = Board.create(),
) {
  const command = createRegistry().edit(name);
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

Deno.test("collapse commands: one edit per block, collapsing or expanding, in order", () => {
  const board = boardOf(["a", "b"], ["a"]);
  assertEquals(plan("board.block.collapse", { ids: ["b"] }, board), [
    { action: "collapse", id: "b", collapsed: true },
  ]);
  assertEquals(plan("board.block.expand", { ids: ["a"] }, board), [
    { action: "collapse", id: "a", collapsed: false },
  ]);
  assertEquals(plan("board.block.collapse", { ids: ["b", "a"] }, boardOf(["a", "b"])), [
    { action: "collapse", id: "b", collapsed: true },
    { action: "collapse", id: "a", collapsed: true },
  ]);
});

Deno.test("collapse commands: a block already that way plans nothing, and a missing one is kept to be refused", () => {
  const board = boardOf(["a", "b"], ["a"]);
  assertEquals(plan("board.block.collapse", { ids: ["a"] }, board), []);
  assertEquals(plan("board.block.expand", { ids: ["b"] }, board), []);
  assertEquals(plan("board.block.collapse", { ids: ["gone", "a", "b"] }, board), [
    { action: "collapse", id: "gone", collapsed: true },
    { action: "collapse", id: "b", collapsed: true },
  ]);
});

Deno.test("collapse commands: the input is one to 10,000 distinct ids, nothing else", () => {
  for (const name of ["board.block.collapse", "board.block.expand"] as const) {
    const bad: unknown[] = [
      {},
      { ids: [] },
      { ids: ["a", "a"] },
      { ids: "a" },
      { ids: [""] },
      { ids: [7] },
      { ids: Array.from({ length: 10_001 }, (_, index) => `b${index}`) },
      { id: "a", collapsed: true },
      { ids: ["a"], collapsed: true },
      null,
      "a",
    ];
    for (const input of bad) assertThrows(() => plan(name, input), InputError);
    assertEquals(plan(name, { ids: ["a".repeat(64)] }).length, 1);
  }
});

Deno.test("collapse commands: hostile: ids named like inherited properties are plain ids", async () => {
  await expectPrototypeUntouched(() => {
    const ids = [...PROTOTYPE_WORDS];
    const edits = plan("board.block.collapse", { ids });
    assertEquals(edits.map((edit) => "id" in edit ? edit.id : ""), ids);
    assertEquals(plan("board.block.collapse", { ids }, boardOf(ids)).length, ids.length);
    return Promise.resolve();
  });
});

Deno.test("collapse commands: 10,000 blocks plan in one pass, well inside the budget", () => {
  const ids = Array.from({ length: 10_000 }, (_, index) => `b${index}`);
  const board = boardOf(ids, ids);
  const open = boardOf(ids);
  for (
    const [name, held] of [["board.block.collapse", open], ["board.block.expand", board]] as const
  ) {
    plan(name, { ids }, held);
    const started = performance.now();
    const edits = plan(name, { ids }, held);
    const took = performance.now() - started;
    assertEquals(edits.length, 10_000);
    // Generous against the 16 ms budget: a loaded test run, not the benchmark, measures this.
    assertFasterThan(took, 100, `${name} took ${took} ms`);
  }
});

/**
 * A board of the notes `notes` and the pictures, shapes and text blocks `others`, those in
 * `collapsed` stored folded as an older board or agent could leave them.
 */
function mixedBoard(
  notes: readonly string[],
  others: readonly string[] = [],
  collapsed: readonly string[] = [],
): Board {
  const board = boardOf(notes, collapsed);
  for (const id of others) {
    // A text block does not fold, as an image, a shape or a diagram does not (whose kinds are
    // plugins').
    const kind = "textBlock";
    board.addBlock({
      id,
      kind,
      x: 0,
      y: 0,
      w: 200,
      h: 120,
      collapsed: collapsed.includes(id),
    });
  }
  return board;
}

Deno.test("collapse commands: expanding a block that does not fold plans the unfold, and its undo plans nothing", () => {
  const board = mixedBoard(["a"], ["pic"], ["pic"]);
  const [edit] = plan("board.block.expand", { ids: ["pic"] }, board);
  assertEquals(edit, { action: "collapse", id: "pic", collapsed: false });
  assert(edit !== undefined);
  // The inverse would fold it again, which the board refuses; it is drawn open either way.
  assertEquals(inverseOf(board, edit), []);
  // A note's unfold undoes by folding it again.
  const folded = mixedBoard(["a"], [], ["a"]);
  const [unfold] = plan("board.block.expand", { ids: ["a"] }, folded);
  assert(unfold !== undefined);
  assertEquals(inverseOf(folded, unfold), [{ action: "collapse", id: "a", collapsed: true }]);
  // Open and unknown blocks undo as they always did.
  assertEquals(inverseOf(board, { action: "collapse", id: "gone", collapsed: false }), []);
});

Deno.test("collapse commands: a block of a kind that does not fold is planned like any other, for the board to refuse by name", () => {
  // The board refuses folding it with bad_block (setCollapsed); the plan does not read each kind a
  // second time, which the 10,000 card collapse could not afford.
  const board = mixedBoard(["a"], ["pic", "s1"]);
  assertEquals(plan("board.block.collapse", { ids: ["a", "pic", "s1"] }, board).length, 3);
  const words = [...PROTOTYPE_WORDS];
  assertEquals(
    plan("board.block.collapse", { ids: words }, mixedBoard([], [])).length,
    words.length,
  );
});
