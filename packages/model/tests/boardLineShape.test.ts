/**
 * @module
 * What a board stores about the shape of its new lines (ADR-0504): read leniently from its `meta`
 * map, so a value that is missing or no shape reads as none and is never rewritten by the read, and
 * written only with one of the three shapes, as one value.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { Board } from "../src/board.ts";
import { loroOf } from "../src/crdt.ts";
import {
  LINE_SHAPE_KEY,
  OLD_BOARD_LINE_SHAPE,
  storedLineShape,
  writeLineShape,
} from "../src/boardLineShape.ts";

/**
 * A board whose meta map holds `value` under the line shape key, however odd.
 */
function storing(value: unknown): Board {
  const board = Board.create();
  const meta = loroOf(board.document).getMap("meta");
  // The store takes what a later build or a hostile file put there, so it is set untyped.
  Reflect.apply(meta.set, meta, [LINE_SHAPE_KEY, value]);
  board.commit();
  return board;
}

Deno.test("board line shape: a new board stores none, and its makers fall back to elbowed", () => {
  const board = Board.create();
  assertEquals(storedLineShape(board), null);
  assertEquals(storedLineShape(board) ?? OLD_BOARD_LINE_SHAPE, OLD_BOARD_LINE_SHAPE);
  assertEquals(OLD_BOARD_LINE_SHAPE, "elbowed");
});

Deno.test("board line shape: each of the three shapes is written once and read back", () => {
  for (const shape of ["straight", "elbowed", "curved"] as const) {
    const board = Board.create();
    assertEquals(writeLineShape(board, shape), true);
    assertEquals(storedLineShape(board), shape);
  }
});

Deno.test("board line shape: a stored value that is no shape reads as none and is never rewritten", () => {
  // Only what a document can hold: text, numbers, booleans, nothing, lists and maps.
  const stored = [0, -1, 1e999, true, false, null, {}, [], ["curved"], { shape: "curved" }];
  const hostile = [...stored, ...PROTOTYPE_WORDS, "Curved", "curved ", "curved​", ""];
  for (const [index, value] of hostile.entries()) {
    const board = storing(value);
    assertEquals(storedLineShape(board), null, `edge ${index}`);
  }
  const odd = storing("squiggly");
  storedLineShape(odd);
  assertEquals(loroOf(odd.document).getMap("meta").get(LINE_SHAPE_KEY), "squiggly");
});

Deno.test("board line shape: writing refuses anything but the three shapes and changes nothing", () => {
  const board = Board.create();
  writeLineShape(board, "curved");
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "Curved", "", "wavy", "curved "]) {
    assertEquals(writeLineShape(board, value), false);
  }
  assertEquals(storedLineShape(board), "curved");
});
