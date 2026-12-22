/**
 * @module
 * `board.selection.lasso` (#169, ADR-0140), planned against a real board as the board actor plans
 * an agent's: a loop takes the blocks it holds whole, whatever their kind, and the lines whose
 * every end is inside; never a block locked in place or hidden by a frame; add and remove change
 * the selection as Shift and Alt do; a loop that holds nothing keeps it and says so. Hostile:
 * more points than a loop keeps, numbers past the limit, a change that is not one, prototype
 * names, and a loop round 10,000 blocks.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_LASSO_POINTS } from "@notorious/model/blocks";
import {
  boardSelectionSource,
  createRegistry,
  EMPTY_LASSO,
  InputError,
  LASSO_CHANGES,
  planLasso,
  type SelectionPlan,
} from "../module.ts";

const REGISTRY = createRegistry();

/**
 * Runs `board.selection.lasso` against `board` from the selection `current`, its input read
 * through the command's own schema.
 */
function lasso(board: Board, input: unknown, current: readonly string[] = []): SelectionPlan {
  const command = REGISTRY.selection("board.selection.lasso");
  assert(command !== undefined, "board.selection.lasso is a selection command");
  return command.select(command.input.read(input, "input"), boardSelectionSource(board), current);
}

/**
 * A square loop with its top left at (`x`, `y`), `size` across.
 */
function square(x: number, y: number, size: number): { x: number; y: number }[] {
  return [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
}

/**
 * Three notes in a row, a locked sticky, a frame hiding a note, a line from the first note to
 * the second and one from the first note to a free point.
 */
function rowBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 20, y: 20, w: 80, h: 80 });
  board.addBlock({ id: "b", kind: "note", x: 150, y: 20, w: 80, h: 80 });
  board.addBlock({ id: "c", kind: "note", x: 400, y: 20, w: 80, h: 80 });
  board.addBlock({ id: "s", kind: "sticky", x: 30, y: 150, w: 60, h: 60 });
  board.setLocked("s", true, null);
  board.addBlock({ id: "f", kind: "frame", x: 600, y: 0, w: 300, h: 300 });
  board.addBlock({ id: "h", kind: "note", x: 650, y: 50, w: 80, h: 80, parent: "f" });
  board.setFrameOptions("f", { contentHidden: true });
  board.addConnector("ab", "a", "b", "");
  board.addConnector("ap", "a", { x: 500, y: 200 }, "");
  board.commit();
  return board;
}

Deno.test("lasso: a loop round two of three notes takes those two and the line between", () => {
  const plan = lasso(rowBoard(), { points: square(0, 0, 300) });
  assertEquals(plan, { selection: ["a", "b", "ab"], dropped: [], note: null });
  // The locked sticky inside the loop is never taken, as the pointer's lasso leaves it.
  assert(!plan.selection.includes("s"));
  assertEquals(REGISTRY.get("board.selection.lasso")?.effect, "read");
});

Deno.test("lasso: a loop through a note's corner leaves it out, and a line to it", () => {
  const plan = lasso(rowBoard(), { points: square(0, 0, 200) });
  assertEquals(plan.selection, ["a"]);
});

Deno.test("lasso: a frame is taken only held whole, and what it hides never", () => {
  const board = rowBoard();
  assertEquals(lasso(board, { points: square(610, 10, 200) }).selection, []);
  assertEquals(lasso(board, { points: square(590, -10, 330) }).selection, ["f"]);
});

Deno.test("lasso: add and remove change the selection as Shift and Alt do", () => {
  const board = rowBoard();
  assertEquals(LASSO_CHANGES, ["replace", "add", "remove"]);
  const added = lasso(board, { points: square(0, 0, 120), change: "add" }, ["c"]);
  assertEquals(added.selection, ["c", "a"]);
  const removed = lasso(board, { points: square(0, 0, 120), change: "remove" }, ["c", "a"]);
  assertEquals(removed.selection, ["c"]);
  const replaced = lasso(board, { points: square(0, 0, 120), change: "replace" }, ["c"]);
  assertEquals(replaced.selection, ["a"]);
});

Deno.test("lasso: a loop that holds nothing keeps the selection and says so", () => {
  const board = rowBoard();
  for (
    const points of [
      [],
      [{ x: 0, y: 0 }, { x: 300, y: 300 }],
      [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 300, y: 0 }],
    ]
  ) {
    assertEquals(lasso(board, { points }, ["c"]), {
      selection: ["c"],
      dropped: [],
      note: EMPTY_LASSO,
    });
  }
});

Deno.test("lasso: hostile: points past the limit, too many, or a change that is not one", () => {
  const board = rowBoard();
  for (const point of [{ x: Number.NaN, y: 0 }, { x: 2e9, y: 0 }, { x: "0", y: 0 }, { x: 0 }]) {
    assertThrows(() => lasso(board, { points: [...square(0, 0, 10), point] }), InputError);
  }
  const many = Array.from({ length: MAX_LASSO_POINTS + 1 }, (_, at) => ({ x: at, y: at % 7 }));
  assertThrows(() => lasso(board, { points: many }), InputError);
  for (const change of ["Add", "toggle", "__proto__", 1]) {
    assertThrows(() => lasso(board, { points: square(0, 0, 10), change }), InputError);
  }
  assertThrows(() => lasso(board, {}), InputError);
});

Deno.test("lasso: hostile: prototype names on the board stay ordinary blocks", async () => {
  const board = Board.create();
  PROTOTYPE_WORDS.forEach((word, at) =>
    board.addBlock({ id: word, kind: "note", x: at * 100, y: 0, w: 50, h: 50 })
  );
  board.commit();
  await expectPrototypeUntouched(() => {
    const plan = lasso(board, { points: square(-10, -10, PROTOTYPE_WORDS.length * 100 + 20) });
    assertEquals([...plan.selection].sort(), [...PROTOTYPE_WORDS].sort());
  });
});

Deno.test("lasso: hostile: a loop round 10,000 blocks takes them all", () => {
  const board = Board.create();
  for (let at = 0; at < 10_000; at++) {
    board.addBlock({
      id: `n${at}`,
      kind: "note",
      x: (at % 100) * 60,
      y: Math.floor(at / 100) * 60,
      w: 40,
      h: 40,
    });
  }
  board.commit();
  const plan = planLasso(boardSelectionSource(board), [], square(-10, -10, 6_100), "replace");
  assertEquals(plan.selection.length, 10_000);
});

Deno.test("lasso: what a collapsed frame holds is never taken, as with hidden contents (#3511)", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 300, h: 300, collapsed: true });
  board.addBlock({ id: "h", kind: "note", x: 50, y: 50, w: 80, h: 80, parent: "f" });
  board.commit();
  assertEquals(lasso(board, { points: square(40, 40, 100) }).selection, []);
});
