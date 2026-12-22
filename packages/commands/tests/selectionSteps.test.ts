/**
 * @module
 * Moving the selection from block to block (#190, ADR-0111): Tab's reading order and its wrap,
 * the nearest block in a direction within a quarter turn, into a frame's children and out to its
 * frame, each among the blocks sharing a frame. Hostile: connectors, hidden blocks, broken boxes,
 * a selection of what has left the board, prototype ids and a loop of frames.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  CONNECTOR_KIND,
  EMPTY_FRAME,
  ENTER_GROUP_INPUT,
  NO_LINE_BLOCK,
  NO_LINES,
  NOT_ONE_FRAME,
  NOT_ONE_GROUP,
  NOTHING_TO_STEP,
  NOTHING_TO_WALK,
  nothingToward,
  planChildren,
  planEnterGroup,
  planNearest,
  planParent,
  planStep,
  planWalk,
  readingOrder,
  type SelectionItem,
  type SelectionSource,
  WRONG_WAY,
} from "../module.ts";

/**
 * A block at x, y, w, h inside `parent`.
 */
function block(
  id: string,
  [x, y, w, h]: readonly [number, number, number, number],
  parent: string | null = null,
  fields: Partial<SelectionItem> = {},
): SelectionItem {
  const place = { x, y, w, h, parent, z: id };
  return { id, kind: "note", locked: false, concealed: false, ends: [], place, ...fields };
}

/**
 * A source over `items`.
 */
function sourceOf(items: readonly SelectionItem[]): SelectionSource {
  const byId = new Map(items.map((item) => [item.id, item]));
  return {
    item: (id) => byId.get(id),
    items: () => items,
    descendantsOf: () => [],
    area: () => [],
    lasso: () => [],
  };
}

/**
 * Two rows at the top of the board (a, b, c above d, e, with c a little lower but on a's row), a
 * frame f below them holding g and h side by side, and a line between a and b.
 */
const BOARD = sourceOf([
  block("e", [300, 300, 100, 100]),
  block("c", [600, 30, 100, 100]),
  block("a", [0, 0, 100, 100]),
  block("d", [0, 300, 100, 100]),
  block("b", [300, 0, 100, 100]),
  block("f", [1000, 500, 600, 400], null, { kind: "frame" }),
  block("h", [1300, 600, 100, 100], "f"),
  block("g", [1100, 600, 100, 100], "f"),
  { id: "l1", kind: CONNECTOR_KIND, locked: false, concealed: false, ends: ["a", "b"] },
]);

/**
 * The ids a plan selects.
 */
const picks = (plan: { readonly selection: readonly string[] }) => [...plan.selection];

Deno.test("reading order: rows top to bottom, each left to right, a row by its first block", () => {
  const order = readingOrder([...BOARD.items()].flatMap((item) => {
    const place = item.place;
    return place === undefined || place.parent !== null ? [] : [{ id: item.id, place }];
  }));
  assertEquals(order.map((each) => each.id), ["a", "b", "c", "d", "e", "f"]);
  // The same box twice goes lower first, then by id.
  const twins = readingOrder([
    { id: "y", place: { x: 0, y: 0, w: 10, h: 10, parent: null, z: "b" } },
    { id: "x", place: { x: 0, y: 0, w: 10, h: 10, parent: null, z: "b" } },
    { id: "w", place: { x: 0, y: 0, w: 10, h: 10, parent: null, z: "a" } },
  ]);
  assertEquals(twins.map((each) => each.id), ["w", "x", "y"]);
});

Deno.test("next and previous: Tab's order, wrapping, from nothing to the first or last", () => {
  assertEquals(picks(planStep(BOARD, [], 1)), ["a"]);
  assertEquals(picks(planStep(BOARD, [], -1)), ["f"]);
  assertEquals(picks(planStep(BOARD, ["a"], 1)), ["b"]);
  assertEquals(picks(planStep(BOARD, ["c"], 1)), ["d"]);
  assertEquals(picks(planStep(BOARD, ["f"], 1)), ["a"], "wraps at the end");
  assertEquals(picks(planStep(BOARD, ["a"], -1)), ["f"], "wraps at the start");
  // Inside a frame, Tab stays among its children.
  assertEquals(picks(planStep(BOARD, ["g"], 1)), ["h"]);
  assertEquals(picks(planStep(BOARD, ["h"], 1)), ["g"]);
  // From several selected, it goes on from the last selected.
  assertEquals(picks(planStep(BOARD, ["d", "a"], 1)), ["b"]);
  // Only a line selected: Tab walks the lines of the block it leaves (#1830); a block with this
  // one line comes back to it.
  assertEquals(picks(planStep(BOARD, ["l1"], 1)), ["l1"]);
});

Deno.test("nearest: the closest block within a quarter turn, or the selection kept with a note", () => {
  assertEquals(picks(planNearest(BOARD, ["a"], "right", false)), ["b"]);
  assertEquals(picks(planNearest(BOARD, ["a"], "down", false)), ["d"]);
  assertEquals(picks(planNearest(BOARD, ["e"], "up", false)), ["b"]);
  assertEquals(picks(planNearest(BOARD, ["b"], "left", false)), ["a"]);
  // Nothing to the left of a: kept, and said.
  const none = planNearest(BOARD, ["a"], "left", false);
  assertEquals([picks(none), none.note], [["a"], nothingToward("left")]);
  assertEquals(nothingToward("up"), "There is nothing above");
  // With add the block found joins last, so the next step goes on from it.
  assertEquals(picks(planNearest(BOARD, ["a"], "right", true)), ["a", "b"]);
  assertEquals(picks(planNearest(BOARD, ["b", "a"], "right", true)), ["a", "b"]);
  // With nothing selected, the first block.
  assertEquals(picks(planNearest(BOARD, [], "down", false)), ["a"]);
  // Inside a frame, only its children.
  assertEquals(picks(planNearest(BOARD, ["g"], "right", false)), ["h"]);
  assertEquals(planNearest(BOARD, ["h"], "right", false).note, nothingToward("right"));
});

Deno.test("children and parent: into one frame and out to it, one level a step", () => {
  assertEquals(picks(planChildren(BOARD, ["f"])), ["g", "h"]);
  assertEquals(picks(planParent(BOARD, ["h"])), ["f"]);
  assertEquals(picks(planParent(BOARD, ["g", "h"])), ["f"]);
  // At the top of the board, the selection stays and nothing is said.
  const top = planParent(BOARD, ["a"]);
  assertEquals([picks(top), top.note], [["a"], null]);
  // Not one frame, or an empty one: kept, and said why.
  assertEquals(planChildren(BOARD, ["a"]).note, NOT_ONE_FRAME);
  assertEquals(planChildren(BOARD, ["f", "a"]).note, NOT_ONE_FRAME);
  assertEquals(planChildren(BOARD, []).note, NOT_ONE_FRAME);
  const empty = sourceOf([block("f", [0, 0, 100, 100], null, { kind: "frame" })]);
  assertEquals(planChildren(empty, ["f"]).note, EMPTY_FRAME);
  // Nested frames: one level each time.
  const nested = sourceOf([
    block("outer", [0, 0, 1000, 1000], null, { kind: "frame" }),
    block("inner", [100, 100, 500, 500], "outer", { kind: "frame" }),
    block("n", [200, 200, 100, 100], "inner"),
  ]);
  assertEquals(picks(planParent(nested, ["n"])), ["inner"]);
  assertEquals(picks(planParent(nested, ["inner"])), ["outer"]);
  assertEquals(picks(planChildren(nested, ["outer"])), ["inner"]);
});

/**
 * A board with group `g` holding three members out of reading order, a frame, and a lone block.
 */
const GROUPED = sourceOf([
  block("g", [0, 0, 700, 400], null, { kind: "group" }),
  block("right", [400, 10, 100, 100], "g"),
  block("below", [0, 200, 100, 100], "g"),
  block("left", [100, 12, 100, 100], "g"),
  block("f", [1000, 0, 400, 400], null, { kind: "frame" }),
  block("inside", [1100, 100, 100, 100], "f"),
  block("lone", [2000, 0, 100, 100]),
  block("empty", [3000, 0, 100, 100], null, { kind: "group" }),
]);

Deno.test("enter group: the first member in reading order, alone, from the selection or a named id", () => {
  assertEquals(picks(planEnterGroup(GROUPED, ["g"])), ["left"]);
  assertEquals(planEnterGroup(GROUPED, ["g"]).note, null);
  // A named group is entered whatever is selected.
  assertEquals(picks(planEnterGroup(GROUPED, ["lone"], "g")), ["left"]);
  assertEquals(picks(planEnterGroup(GROUPED, [], "g")), ["left"]);
});

Deno.test("enter group: anything but one group is kept and said why", () => {
  for (const current of [[], ["lone"], ["f"], ["g", "lone"], ["right"]]) {
    const plan = planEnterGroup(GROUPED, current);
    assertEquals([picks(plan), plan.note], [picks({ selection: current }), NOT_ONE_GROUP]);
  }
  // A group with no member is not entered.
  assertEquals(planEnterGroup(GROUPED, ["empty"]).note, EMPTY_FRAME);
  // A named block that is no group, or is gone, is refused whatever the selection holds.
  for (const group of ["f", "lone", "gone", ...PROTOTYPE_WORDS]) {
    assertEquals(planEnterGroup(GROUPED, ["g"], group).note, NOT_ONE_GROUP, group);
  }
});

Deno.test("enter group: the input refuses a look-alike, oversized or script-shaped id by name", () => {
  assertEquals(ENTER_GROUP_INPUT.read({}, "input"), {});
  assertEquals(ENTER_GROUP_INPUT.read({ group: "b01JB8Q" }, "input"), { group: "b01JB8Q" });
  const hostile = [
    "b01​JB",
    "аbc",
    "a".repeat(65),
    "<script>alert(1)</script>",
    "../../etc",
    7,
    "",
  ];
  for (const group of hostile) {
    let refused = false;
    try {
      ENTER_GROUP_INPUT.read({ group }, "input");
    } catch (error) {
      refused = String(error).includes("group");
    }
    assert(refused, `group ${JSON.stringify(group)} is refused by name`);
  }
});

Deno.test("locked blocks are stepped to, so the keyboard reaches everything", () => {
  const board = sourceOf([
    block("a", [0, 0, 10, 10]),
    block("b", [50, 0, 10, 10], null, { locked: true }),
  ]);
  assertEquals(picks(planStep(board, ["a"], 1)), ["b"]);
});

Deno.test("hostile: hidden blocks, lines, broken boxes, lost ids and loops are passed over", () => {
  const board = sourceOf([
    block("a", [0, 0, 10, 10]),
    block("hidden", [20, 0, 10, 10], null, { concealed: true }),
    block("nan", [Number.NaN, 0, 10, 10]),
    block("inf", [40, Number.POSITIVE_INFINITY, 10, 10]),
    block("b", [60, 0, 10, 10]),
    // A loop of frames: each the other's parent.
    block("x", [0, 100, 10, 10], "y", { kind: "frame" }),
    block("y", [0, 200, 10, 10], "x", { kind: "frame" }),
  ]);
  assertEquals(picks(planStep(board, ["a"], 1)), ["b"]);
  assertEquals(picks(planStep(board, ["b"], 1)), ["a"]);
  assertEquals(picks(planNearest(board, ["a"], "right", false)), ["b"]);
  // A loop walks one level a step and never hangs.
  assertEquals(picks(planParent(board, ["x"])), ["y"]);
  assertEquals(picks(planParent(board, ["y"])), ["x"]);
  // Ids the board does not have, or prototype names, step as from nothing.
  for (const id of [...PROTOTYPE_WORDS, "gone", ""]) {
    assertEquals(picks(planStep(board, [id], 1)), ["a"], id);
    assertEquals(picks(planParent(board, [id])), [], id);
  }
  // An empty board: nothing to move to, said.
  const nothing = planStep(sourceOf([]), [], 1);
  assertEquals([picks(nothing), nothing.note], [[], NOTHING_TO_STEP]);
  assertEquals(planNearest(sourceOf([]), [], "up", false).note, NOTHING_TO_STEP);
});

Deno.test("steps stay quick on a 10,000 block board", () => {
  const many = sourceOf(
    Array.from(
      { length: 10_000 },
      (_, at) => block(`b${at}`, [(at % 100) * 120, Math.floor(at / 100) * 120, 100, 100]),
    ),
  );
  const started = performance.now();
  assertEquals(picks(planStep(many, ["b99"], 1)), ["b100"]);
  assertEquals(picks(planNearest(many, ["b0"], "down", false)), ["b100"]);
  const spent = performance.now() - started;
  assertFasterThan(spent, 200, `${spent} ms`);
});

/**
 * A line from `from` to `to`, with an id.
 */
function line(id: string, ...ends: string[]): SelectionItem {
  return { id, kind: CONNECTOR_KIND, locked: false, concealed: false, ends };
}

/**
 * A block with three lines leaving it: s in the middle, n above it, e to its right, w to its left
 * (which also has a line to n), and a line back to itself.
 */
const STAR = sourceOf([
  block("s", [500, 500, 100, 100]),
  block("n", [500, 100, 100, 100]),
  block("e", [900, 500, 100, 100]),
  block("w", [100, 500, 100, 100]),
  block("lonely", [2000, 2000, 100, 100]),
  line("to-w", "s", "w"),
  line("to-e", "s", "e"),
  line("to-n", "s", "n"),
  line("w-to-n", "w", "n"),
  line("loop", "s", "s"),
  line("free", "s"),
]);

Deno.test("walk: from a block the lines leaving it go clockwise from the top, then the free ones", () => {
  // n (top), e (right), w (left), then the loop and the free end by id.
  const order: string[] = [];
  let selection: readonly string[] = ["s"];
  for (let step = 0; step < 5; step++) {
    selection = picks(planWalk(STAR, selection, "line", "next"));
    order.push(...selection);
    // Tab walks on from a line as the next line of the same block does.
    selection = [selection[0] ?? ""];
  }
  assertEquals(order, ["to-n", "to-e", "to-w", "free", "loop"]);
  // Previous from a block selects the last, and walks back round, wrapping.
  assertEquals(picks(planWalk(STAR, ["s"], "line", "previous")), ["loop"]);
  assertEquals(picks(planWalk(STAR, ["loop"], "line", "next")), ["to-n"]);
  assertEquals(picks(planWalk(STAR, ["to-n"], "line", "previous")), ["loop"]);
});

Deno.test("walk: Tab, Ctrl and an arrow and the parent key go along a selected line", () => {
  // Tab and Shift+Tab are the next and previous line of the block the line leaves.
  assertEquals(picks(planStep(STAR, ["to-n"], 1)), ["to-e"]);
  assertEquals(picks(planStep(STAR, ["to-n"], -1)), ["loop"]);
  // Ctrl and an arrow goes to the block at the line's end that way.
  assertEquals(picks(planNearest(STAR, ["to-e"], "right", false)), ["e"]);
  assertEquals(picks(planNearest(STAR, ["to-w"], "left", false)), ["w"]);
  assertEquals(picks(planNearest(STAR, ["to-n"], "up", false)), ["n"]);
  assertEquals(picks(planNearest(STAR, ["to-n"], "down", false)), ["s"]);
  // The parent key goes back to the block the line leaves.
  assertEquals(picks(planParent(STAR, ["to-e"])), ["s"]);
  assertEquals(picks(planParent(STAR, ["w-to-n"])), ["w"]);
});

Deno.test("walk: along blocks from a block is the nearest block, and from a line its far end", () => {
  assertEquals(picks(planWalk(STAR, ["s"], "block", "right")), ["e"]);
  assertEquals(picks(planWalk(STAR, ["to-e"], "block", "left")), ["s"]);
});

Deno.test("walk: a block with no lines, nothing selected and the wrong way say why and change nothing", () => {
  const none = planWalk(STAR, ["lonely"], "line", "next");
  assertEquals([picks(none), none.note], [["lonely"], NO_LINES]);
  const nothing = planWalk(STAR, [], "line", "next");
  assertEquals([picks(nothing), nothing.note], [[], NOTHING_TO_WALK]);
  assertEquals(planWalk(STAR, ["s"], "line", "left").note, WRONG_WAY);
  assertEquals(planWalk(STAR, ["s"], "block", "next").note, WRONG_WAY);
  // A line joining no block, a concealed line and a line the board lost.
  const orphan = sourceOf([line("o")]);
  assertEquals(planWalk(orphan, ["o"], "line", "next").note, NO_LINE_BLOCK);
  assertEquals(planWalk(orphan, ["o"], "block", "up").note, NO_LINE_BLOCK);
  const hidden = sourceOf([block("a", [0, 0, 10, 10]), line("h", "a"), {
    ...line("c", "a"),
    concealed: true,
  }]);
  assertEquals(picks(planWalk(hidden, ["a"], "line", "next")), ["h"]);
  assertEquals(planWalk(hidden, ["c"], "line", "next").note, NOTHING_TO_WALK);
  assertEquals(picks(planWalk(STAR, ["gone"], "line", "next")), []);
});

Deno.test("walk: hostile ids, broken boxes and a selection of several lines never throw or walk", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(picks(planWalk(STAR, [word], "line", "next")), []);
    // No block and no line selected: the first block in reading order, as from nothing.
    assertEquals(picks(planWalk(STAR, [word], "block", "up")), ["n"]);
  }
  // Two lines selected is not one line: the walk begins from no line, no block.
  assertEquals(planWalk(STAR, ["to-n", "to-e"], "line", "next").note, NOTHING_TO_WALK);
  // A far end with a broken box counts as no block: its line goes last.
  const broken = sourceOf([
    block("a", [0, 0, 10, 10]),
    block("b", [100, Number.NaN, 10, 10]),
    block("c", [0, -100, 10, 10]),
    line("to-b", "a", "b"),
    line("to-c", "a", "c"),
  ]);
  assertEquals(picks(planWalk(broken, ["a"], "line", "next")), ["to-c"]);
  assertEquals(picks(planWalk(broken, ["to-c"], "line", "next")), ["to-b"]);
});

Deno.test("walk: ten thousand lines walk in one pass", () => {
  const items: SelectionItem[] = [block("hub", [0, 0, 10, 10])];
  for (let at = 0; at < 10_000; at++) {
    items.push(block(`n${at}`, [100 + at, 100, 10, 10]), line(`l${at}`, "hub", `n${at}`));
  }
  const started = performance.now();
  const plan = planWalk(sourceOf(items), ["hub"], "line", "next");
  const spent = performance.now() - started;
  assertEquals(plan.selection.length, 1);
  assertFasterThan(spent, 500, `${spent} ms`);
});

/**
 * `STAR` with an index of line ends, which counts how often every item was read.
 */
function indexedStar(): { source: SelectionSource; scans: () => number; lookups: () => number } {
  let scanned = 0;
  let looked = 0;
  const items = [...STAR.items()];
  const byBlock = new Map<string, SelectionItem[]>();
  for (const item of items) {
    if (item.kind !== CONNECTOR_KIND) continue;
    for (const end of new Set(item.ends)) byBlock.set(end, [...(byBlock.get(end) ?? []), item]);
  }
  return {
    scans: () => scanned,
    lookups: () => looked,
    source: {
      ...STAR,
      items: () => {
        scanned++;
        return STAR.items();
      },
      linesAt: (id) => {
        looked++;
        return byBlock.get(id) ?? [];
      },
    },
  };
}

Deno.test("walk: with an index of line ends no item is scanned and every step is the same answer", () => {
  const { source, scans, lookups } = indexedStar();
  for (const from of ["s", "n", "w", "lonely", "to-e", "loop"]) {
    for (const way of ["next", "previous"] as const) {
      assertEquals(
        planWalk(source, [from], "line", way),
        planWalk(STAR, [from], "line", way),
        `${way} from ${from}`,
      );
    }
  }
  assertEquals(scans(), 0);
  assert(lookups() > 0);
});

Deno.test("hostile: an index that holds a line not at the block, or a block, is ignored by the walk", () => {
  const stray = line("stray", "w", "n");
  const index = {
    ...STAR,
    linesAt: () => [stray, ...STAR.items()],
  };
  // Only lines with an end on the block count, so the walk from s is what it was.
  assertEquals(
    picks(planWalk(index, ["s"], "line", "next")),
    picks(planWalk(STAR, ["s"], "line", "next")),
  );
});

Deno.test("hostile: ids named like inherited properties walk like any other", () => {
  for (const word of PROTOTYPE_WORDS) {
    const source = sourceOf([
      block(word, [0, 0, 100, 100]),
      block("far", [300, 0, 100, 100]),
      line(`line-${word}`, word, "far"),
    ]);
    assertEquals(picks(planWalk(source, [word], "line", "next")), [`line-${word}`]);
  }
});
