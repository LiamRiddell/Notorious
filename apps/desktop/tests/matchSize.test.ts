/**
 * @module
 * Match size (#1737, design specification 4.21): every block after the first takes the first's
 * width, height or both, as `board.block.resize` resizes it, one change; a block already that size
 * is left out; a block that is not there is refused by name. Hostile: ids named like inherited
 * properties, and a first block that is missing.
 */
import "../plugins/modelJoin.ts";
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError } from "@notorious/commands";
import { planMatchSize } from "@notorious/plugin-arranging/commands";

/**
 * A board with a 300 by 200 sticky a, a 100 by 50 shape b and a 300 by 80 shape c.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "a", kind: "shape", x: 0, y: 0, w: 300, h: 200 });
  made.addBlock({ id: "b", kind: "shape", x: 400, y: 0, w: 100, h: 50 });
  made.addBlock({ id: "c", kind: "shape", x: 800, y: 0, w: 300, h: 80 });
  return made;
}

Deno.test("match size: width, height or both from the first block", () => {
  assertEquals(planMatchSize(["a", "b"], "width", board()), [
    { action: "resize", id: "b", w: 300, h: 50 },
  ]);
  assertEquals(planMatchSize(["a", "b"], "height", board()), [
    { action: "resize", id: "b", w: 100, h: 200 },
  ]);
  assertEquals(planMatchSize(["a", "b", "c"], "both", board()), [
    { action: "resize", id: "b", w: 300, h: 200 },
    { action: "resize", id: "c", w: 300, h: 200 },
  ]);
});

Deno.test("match size: a block already that size is left out, so nothing may change", () => {
  assertEquals(planMatchSize(["a", "c"], "width", board()), []);
});

Deno.test("match size: a block that is not there is refused by name", () => {
  assertThrows(() => planMatchSize(["a", "gone"], "width", board()), CommandError, "gone");
  assertThrows(() => planMatchSize(["gone", "a"], "width", board()), CommandError, "gone");
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => planMatchSize(["a", word], "both", board()), CommandError);
  }
});
