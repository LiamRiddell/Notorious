/**
 * @module
 * Fitting frames to what they hold with `board.frame.fit` (#179): each frame's new box (its
 * direct children's bounds plus the margin, rounded out), frames left as they are when they hold
 * nothing or already fit, nested frames fitted to their own children only, and the refusals: a
 * block that is not there, one that is no frame, a box past the board's edge, and prototype words.
 */
import "#sticky-kind";
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import { boardFitSource, CommandError, type FitSource } from "@notorious/commands";
import { planFit, WRAP_PADDING } from "@notorious/plugin-frames/commands";

/**
 * A board with a frame f holding a sticky and a frame g, g holding a note far below, and an
 * empty frame e.
 */
function frames(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 2000, h: 2000 });
  board.addBlock({ id: "s", kind: "sticky", x: 100, y: 100, w: 200, h: 200, parent: "f" });
  board.addBlock({ id: "g", kind: "frame", x: 400, y: 100, w: 300, h: 300, parent: "f" });
  board.addBlock({ id: "n", kind: "note", x: 450, y: 5000, w: 320, h: 180, parent: "g" });
  board.addBlock({ id: "e", kind: "frame", x: 9000, y: 0, w: 720, h: 460 });
  board.commit();
  return board;
}

Deno.test("frame fit: a frame fits its direct children only, 40 out", () => {
  const board = frames();
  assertEquals(WRAP_PADDING, 40);
  // f holds s and g (not g's note): 100 to 700 by 100 to 400.
  assertEquals(planFit(["f"], boardFitSource(board)), [
    { action: "move", id: "f", x: 60, y: 60 },
    { action: "resize", id: "f", w: 680, h: 380 },
  ]);
  // g holds the note far below it.
  assertEquals(planFit(["g"], boardFitSource(board)), [
    { action: "move", id: "g", x: 410, y: 4960 },
    { action: "resize", id: "g", w: 400, h: 260 },
  ]);
  // Both in one change, in the order named.
  assertEquals(planFit(["g", "f"], boardFitSource(board)).length, 4);
});

Deno.test("frame fit: an empty frame, or one that already fits, plans nothing", () => {
  const board = frames();
  assertEquals(planFit(["e"], boardFitSource(board)), []);
  board.moveBlock("f", 60, 60);
  board.resizeBlock("f", 680, 380);
  assertEquals(planFit(["f"], boardFitSource(board)), []);
  // Only the size or only the place changes when only one is off.
  board.resizeBlock("f", 700, 380);
  assertEquals(planFit(["f"], boardFitSource(board)), [
    { action: "resize", id: "f", w: 680, h: 380 },
  ]);
});

Deno.test("hostile: fit refuses a missing block, a block that is no frame and prototype words", () => {
  const board = frames();
  const source = boardFitSource(board);
  const code = (ids: readonly string[]) => {
    const error = assertThrows(() => planFit(ids, source), CommandError);
    return error.reason;
  };
  assertEquals(code(["gone"]), "missing");
  assertEquals(code(["s"]), "bad_block");
  assertEquals(code(["f", "n"]), "bad_block", "refused whole");
  for (const word of PROTOTYPE_WORDS) assertEquals(code([word]), "missing", word);
  assertEquals(Object.hasOwn(Object.prototype, "x"), false);
});

Deno.test("hostile: a fit that would pass the board's edge is refused", () => {
  const source: FitSource = {
    block: (id) =>
      id === "f"
        ? { id, kind: "frame", x: 0, y: 0, w: 10, h: 10, parent: null }
        : { id, kind: "sticky", x: MAX_COORDINATE - 10, y: 0, w: 10, h: 10, parent: "f" },
    childrenOf: (id) => id === "f" ? ["edge"] : [],
  };
  const error = assertThrows(() => planFit(["f"], source), CommandError);
  assertEquals(error.reason, "invalid");
  // A child the board no longer has is left out, not read.
  const gone: FitSource = {
    block: (id) => id === "f" ? source.block(id) : undefined,
    childrenOf: () => ["gone"],
  };
  assertEquals(planFit(["f"], gone), []);
});
