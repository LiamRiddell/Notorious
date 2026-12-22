/**
 * @module
 * The parts that keep a group true to its members (#188, ADR-0126), called directly: the groups
 * around a change (`groupsAround`), the box around members (`membersBounds`), the fitting edits
 * (`groupFits`) and the one run a new group's members are stacked into (`gatherRun`), with
 * ordinary, boundary and hostile arguments.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { BoardOperation } from "@notorious/protocol";
import { Board } from "../module.ts";
import {
  CARD_BAND,
  compareStack,
  FRAME_BAND,
  gatherRun,
  groupFits,
  groupsAround,
  MAX_GROUP_DEPTH,
  membersBounds,
  plainArrangeSource,
  type PlainStackItem,
  type TurnRect,
} from "../blocks.ts";
import { MAX_COORDINATE, MAX_SIZE } from "../src/limits.ts";

/**
 * A board with stickies a and b in group g, sticky c in group h with g, and a loose sticky d.
 */
function grouped(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "c", kind: "sticky", x: 0, y: 400, w: 200, h: 200 });
  board.addBlock({ id: "d", kind: "sticky", x: 900, y: 900, w: 200, h: 200 });
  board.addBlock({ id: "h", kind: "group", x: 0, y: 0, w: 500, h: 600 });
  board.addBlock({ id: "g", kind: "group", x: 0, y: 0, w: 500, h: 200, parent: "h" });
  for (const id of ["a", "b"]) board.setParent(id, "g");
  board.setParent("c", "h");
  board.commit();
  return board;
}

/**
 * Applies `groupFits` the way the collaboration server does, one edit before the next is asked
 * for, and answers the edits.
 */
function fitAll(board: Board, groups: Iterable<string>): BoardOperation[] {
  const applied: BoardOperation[] = [];
  for (const edit of groupFits(board, groups)) {
    applied.push(edit);
    if (edit.action === "move") board.moveBlock(edit.id, edit.x, edit.y);
    else if (edit.action === "resize") board.resizeBlock(edit.id, edit.w, edit.h);
    else if (edit.action === "remove") board.removeBlock(edit.id);
  }
  return applied;
}

/**
 * A box with each side rounded to a millionth, or null.
 */
function rounded(box: TurnRect | null): TurnRect | null {
  if (box === null) return null;
  const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
  return { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) };
}

/**
 * A card of the upper band with key `z`.
 */
function card(id: string, z: string): PlainStackItem {
  return { item: "block", id, band: CARD_BAND, z, rect: { x: 0, y: 0, w: 100, h: 100 } };
}

Deno.test("group fit: the groups around a block are every group it sits in, each once", () => {
  const board = grouped();
  assertEquals([...groupsAround(board, ["a"])].sort(), ["g", "h"]);
  assertEquals([...groupsAround(board, ["c"])], ["h"]);
  // A group named is one of them; a loose block sits in none.
  assertEquals([...groupsAround(board, ["g", "a", "b"])].sort(), ["g", "h"]);
  assertEquals([...groupsAround(board, ["d"])], []);
  assertEquals([...groupsAround(board, [])], []);
});

Deno.test("group fit: a frame around a group ends the walk up", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 2000, h: 2000 });
  board.addBlock({ id: "g", kind: "group", x: 0, y: 0, w: 10, h: 10, parent: "f" });
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200, parent: "g" });
  assertEquals([...groupsAround(board, ["a"])], ["g"]);
});

Deno.test("group fit: the bounds take a turned member's upright box", () => {
  const board = grouped();
  board.addBlock({ id: "s", kind: "textBlock", x: 300, y: 0, w: 200, h: 200 });
  assertEquals(membersBounds(board, ["a", "s"]), { x: 0, y: 0, w: 500, h: 200 });
  board.rotateBlock("s", 90);
  // A 200 square turned a quarter keeps its box, to within the sine of a quarter turn.
  assertEquals(rounded(membersBounds(board, ["a", "s"])), { x: 0, y: 0, w: 500, h: 200 });
  board.resizeBlock("s", 200, 100);
  // Turned upright, s's 200 by 100 stands 100 by 200 about its center (400, 50).
  assertEquals(rounded(membersBounds(board, ["s"])), { x: 350, y: -50, w: 100, h: 200 });
});

Deno.test("group fit: no member the board holds has no bounds", () => {
  const board = grouped();
  assertEquals(membersBounds(board, []), null);
  assertEquals(membersBounds(board, ["missing"]), null);
  // A missing id among real ones is passed over.
  assertEquals(membersBounds(board, ["missing", "d"]), { x: 900, y: 900, w: 200, h: 200 });
});

Deno.test("group fit: members spread past the largest size keep a box the board can hold", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: -MAX_COORDINATE, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: MAX_COORDINATE - 200, y: 0, w: 200, h: 200 });
  assertEquals(membersBounds(board, ["a", "b"]), {
    x: -MAX_COORDINATE,
    y: 0,
    w: MAX_SIZE,
    h: 200,
  });
});

Deno.test("group fit: a moved member fits its group, then the group around it", () => {
  const board = grouped();
  board.moveBlock("b", 300, 1000);
  assertEquals(fitAll(board, groupsAround(board, ["b"])), [
    { action: "resize", id: "g", w: 500, h: 1200 },
    { action: "resize", id: "h", w: 500, h: 1200 },
  ]);
  // Fitted, nothing more is asked for.
  assertEquals(fitAll(board, ["g", "h"]), []);
});

Deno.test("group fit: a group left with one member dissolves, and its own group is fitted", () => {
  const board = grouped();
  board.removeBlock("b");
  assertEquals(fitAll(board, ["g"]), [
    { action: "remove", id: "g" },
    { action: "resize", id: "h", w: 200, h: 600 },
  ]);
  // The last member goes up a level, to the group around the dissolved one.
  assertEquals(board.parentOf("a"), "h");
  assertEquals(board.hasBlock("g"), false);
});

Deno.test("group fit: a box out of place moves back to its members", () => {
  const board = grouped();
  board.moveBlock("g", 40, 40);
  assertEquals(fitAll(board, ["g"]), [{ action: "move", id: "g", x: 0, y: 0 }]);
});

Deno.test("hostile: fitting passes over missing ids, blocks that are no group and prototype words", async () => {
  const board = grouped();
  await expectPrototypeUntouched(() => {
    assertEquals(fitAll(board, [...PROTOTYPE_WORDS, "d", "a", "missing", ""]), []);
    assertEquals([...groupsAround(board, [...PROTOTYPE_WORDS])], []);
    assertEquals(membersBounds(board, [...PROTOTYPE_WORDS]), null);
  });
});

Deno.test("hostile: groups nested to the deepest are fitted innermost first", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  // Groups g0 (outermost) to g31, each holding the next; the innermost holds a and b.
  for (let depth = 0; depth < MAX_GROUP_DEPTH; depth++) {
    const parent = depth === 0 ? {} : { parent: `g${depth - 1}` };
    board.addBlock({ id: `g${depth}`, kind: "group", x: 0, y: 0, w: 500, h: 200, ...parent });
  }
  // Each outer group holds the next and a sticky of its own, so none dissolves.
  for (let depth = 0; depth < MAX_GROUP_DEPTH - 1; depth++) {
    board.addBlock({
      id: `s${depth}`,
      kind: "sticky",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      parent: `g${depth}`,
    });
  }
  for (const id of ["a", "b"]) board.setParent(id, `g${MAX_GROUP_DEPTH - 1}`);
  board.moveBlock("b", 300, 800);
  const around = groupsAround(board, ["b"]);
  assertEquals(around.size, MAX_GROUP_DEPTH);
  const fits = fitAll(board, around);
  assertEquals(fits.map((fit) => fit.action === "resize" ? fit.id : "?"), [
    ...Array.from({ length: MAX_GROUP_DEPTH }, (_, at) => `g${MAX_GROUP_DEPTH - 1 - at}`),
  ]);
});

Deno.test("group fit: gathering stacks the members as one run where the topmost was", () => {
  const items = [card("a", "1V"), card("x", "2V"), card("b", "3V"), card("y", "4V")];
  const run = gatherRun(plainArrangeSource(items), ["b", "a"], 1);
  assert(run !== null);
  const keys = new Map(run.changes.map((change) => [change.id, change.z]));
  const after = items
    .map((item) => ({ ...item, z: keys.get(item.id) ?? item.z }))
    .concat(run.added.map((z) => card("group", z)))
    .sort(compareStack)
    .map((item) => item.id);
  // x stays under the run; a and b keep their order; the group sits directly above b; y on top.
  assertEquals(after, ["x", "a", "b", "group", "y"]);
  // Every change names its key before, so an undo restores it.
  for (const change of run.changes) assert(change.before !== change.z);
});

Deno.test("group fit: gathering refuses a frame, a missing block and an empty list", () => {
  const items = [card("a", "1V"), {
    item: "block" as const,
    id: "f",
    band: FRAME_BAND,
    z: "1V",
    rect: { x: 0, y: 0, w: 400, h: 400 },
  }];
  const source = plainArrangeSource(items);
  assertEquals(gatherRun(source, ["a", "f"], 1), null);
  assertEquals(gatherRun(source, ["a", "missing"], 1), null);
  assertEquals(gatherRun(source, [], 1), null);
  assertEquals(gatherRun(source, [...PROTOTYPE_WORDS], 1), null);
});
