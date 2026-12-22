/**
 * @module
 * The plan of `board.background.set` (#222, ADR-0254): one `background` edit for a change, none
 * when the board already has that background, and the inverse puts back the one before, or none.
 */
import { assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { BOARD_BACKGROUND_NAMES } from "@notorious/protocol";
import { planBackground } from "../src/backgroundPlans.ts";
import { inverseOf } from "../src/inverse.ts";

Deno.test("background plan: a change is one edit, and the same background again is none", () => {
  const board = Board.create();
  assertEquals(planBackground(null, board), [], "a board with none, cleared");
  for (const name of BOARD_BACKGROUND_NAMES) {
    assertEquals(planBackground(name, board), [{ action: "background", name }]);
  }
  board.setBackground("black");
  assertEquals(planBackground("black", board), []);
  assertEquals(planBackground(null, board), [{ action: "background", name: null }]);
  assertEquals(planBackground("white", board), [{ action: "background", name: "white" }]);
});

Deno.test("background plan: the inverse sets back the background before, or none", () => {
  const board = Board.create();
  const edit = { action: "background", name: "gray" } as const;
  assertEquals(inverseOf(board, edit), [{ action: "background", name: null }]);
  board.setBackground("light_pink");
  assertEquals(inverseOf(board, edit), [{ action: "background", name: "light_pink" }]);
});
