/**
 * @module
 * What every frame and pointer move asks about a large selection (#1105): the boxes, the box around
 * them, the outermost blocks and the lock and turn flags, the same as walking the selection each
 * time, worked out once for the same board and selection; and again when the board, the selection
 * or an open edit changes it. Nested frames and groups, a lock that arrives mid-selection, a
 * parent loop and ids named like inherited properties.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { boundsOf } from "../src/selectionGeometry.ts";
import {
  markedLines,
  type SelectionSource,
  SelectionSummaries,
  summarizeSelection,
} from "../src/selectionSummary.ts";

/**
 * A board of blocks by id: a box, a frame it is in, whether it is locked and whether it turns.
 */
interface Board {
  readonly boxes: Map<string, Rect>;
  readonly parents: Map<string, string | null>;
  readonly locks: Set<string>;
  readonly turning: Set<string>;
}

/**
 * An empty board.
 */
function empty(): Board {
  return { boxes: new Map(), parents: new Map(), locks: new Set(), turning: new Set() };
}

/**
 * Adds block `id` to the board.
 */
function add(board: Board, id: string, box: Rect, parent: string | null = null): void {
  board.boxes.set(id, box);
  board.parents.set(id, parent);
}

/**
 * The selection of `ids` on a board, read as the scene reads it.
 */
function sourceOf(board: Board, ids: readonly string[]): SelectionSource {
  return {
    selection: ids,
    selected: new Set(ids),
    rect: (id) => board.boxes.get(id),
    parent: (id) => board.parents.get(id) ?? null,
    locked: (id) => board.locks.has(id),
    rotatable: (id) => board.turning.has(id),
  };
}

/**
 * The answers worked out the way the scene did before: a walk over the selection for each, with a
 * set made for every block.
 */
function walked(source: SelectionSource) {
  // With no outline rule every line is on its block's edge with square corners (ADR-0418).
  const rects = source.selection.flatMap((id) => {
    const rect = source.rect(id);
    if (rect === undefined) return [];
    const outline = source.outline?.(id);
    const outset = outline?.offset === "outset";
    const radius = outset || outline === undefined || !(outline.radius > 0) ? 0 : outline.radius;
    return [{ ...rect, outset, radius }];
  });
  const outermost = source.selection.filter((id) => {
    const seen = new Set<string>();
    let parent = source.parent(id);
    while (parent !== null && !seen.has(parent)) {
      if (source.selected.has(parent)) return false;
      seen.add(parent);
      parent = source.parent(parent);
    }
    return true;
  });
  return {
    rects,
    bounds: boundsOf(rects),
    outermost,
    anyFree: source.selection.some((id) => !source.locked(id)),
    outermostLocked: outermost.some((id) => source.locked(id)),
    outermostRotatable: outermost.some((id) => source.rotatable(id)),
    outset: rects.some((rect) => rect.outset),
  };
}

/**
 * A repeatable run of numbers in [0, 1).
 */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

Deno.test("selection summary: boxes, bounds and the outermost blocks of nested frames and groups", () => {
  const board = empty();
  add(board, "frame", { x: 0, y: 0, w: 1000, h: 1000 });
  add(board, "inner", { x: 100, y: 100, w: 400, h: 400 }, "frame");
  add(board, "group", { x: 600, y: 100, w: 200, h: 200 }, "frame");
  add(board, "card", { x: 120, y: 120, w: 100, h: 80 }, "inner");
  add(board, "member", { x: 620, y: 120, w: 100, h: 80 }, "group");
  add(board, "free", { x: 2000, y: 0, w: 50, h: 50 });
  board.turning.add("card");
  // The frame is selected with what it holds: only the frame and the free note are outermost.
  const all = sourceOf(board, ["frame", "inner", "card", "group", "member", "free"]);
  const summary = summarizeSelection(all);
  assertEquals(summary.outermost, ["frame", "free"]);
  assertEquals(summary.rects.length, 6);
  assertEquals(summary.bounds, { x: 0, y: 0, w: 2050, h: 1000 });
  assertEquals(summary.outermostRotatable, false, "the card that turns sits inside a frame");
  assertEquals(summary, walked(all));
  // The frame left out: the inner frame and the group are outermost, and a card turns.
  const part = sourceOf(board, ["inner", "card", "member", "group"]);
  assertEquals(summarizeSelection(part).outermost, ["inner", "group"]);
  assertEquals(summarizeSelection(part), walked(part));
  // A card selected alone in a frame that is not selected is outermost, and it turns.
  const alone = summarizeSelection(sourceOf(board, ["card", "member"]));
  assertEquals(alone.outermost, ["card", "member"]);
  assert(alone.outermostRotatable);
});

Deno.test("selection summary: the same as walking the selection, on random boards", () => {
  const random = seeded(11);
  for (let round = 0; round < 40; round++) {
    const board = empty();
    const ids = Array.from({ length: 200 }, (_, at) => `b${at}`);
    for (const [at, id] of ids.entries()) {
      const parent = at > 0 && random() < 0.5 ? `b${Math.floor(random() * at)}` : null;
      add(board, id, { x: random() * 5000, y: random() * 5000, w: 100, h: 80 }, parent);
      if (random() < 0.1) board.locks.add(id);
      if (random() < 0.2) board.turning.add(id);
    }
    const chosen = ids.filter(() => random() < 0.4);
    const source = sourceOf(board, chosen);
    assertEquals(summarizeSelection(source), walked(source));
  }
});

Deno.test("selection summary: a lock arriving, a new selection or an open edit works it out again", () => {
  const board = empty();
  add(board, "a", { x: 0, y: 0, w: 10, h: 10 });
  add(board, "b", { x: 20, y: 0, w: 10, h: 10 });
  const ids = ["a", "b"];
  const summaries = new SelectionSummaries();
  const first = summaries.read(1, sourceOf(board, ids), false);
  assert(first.anyFree);
  // The same version and the same selection: the summary kept, nothing worked out.
  assert(summaries.read(1, sourceOf(board, ids), false) === first);
  assertEquals(summaries.worked, 1);
  // A lock arrives with a patch, which is a new version.
  board.locks.add("a");
  board.locks.add("b");
  const locked = summaries.read(2, sourceOf(board, ids), false);
  assertFalse(locked.anyFree);
  assert(locked.outermostLocked);
  assertEquals(summaries.worked, 2);
  // The same ids in a new array are a new selection.
  summaries.read(2, sourceOf(board, [...ids]), false);
  assertEquals(summaries.worked, 3);
  // An open edit is always worked out afresh, and nothing is kept for after it.
  const editing = sourceOf(board, ids);
  summaries.read(2, editing, true);
  summaries.read(2, editing, true);
  assertEquals(summaries.worked, 5);
  summaries.read(2, editing, false);
  summaries.read(2, editing, false);
  assertEquals(summaries.worked, 6);
  summaries.clear();
  summaries.read(2, editing, false);
  assertEquals(summaries.worked, 7);
});

Deno.test("selection summary: select all on 10,000 blocks is worked out once, not for each frame", () => {
  const board = empty();
  const ids: string[] = [];
  for (let at = 0; at < 10_000; at++) {
    const id = `b${at}`;
    ids.push(id);
    add(board, id, { x: (at % 100) * 150, y: Math.floor(at / 100) * 120, w: 100, h: 80 });
  }
  const source = sourceOf(board, ids);
  const summaries = new SelectionSummaries();
  let asked = 0;
  const counting: SelectionSource = {
    ...source,
    rect: (id) => {
      asked++;
      return source.rect(id);
    },
  };
  for (let frame = 0; frame < 600; frame++) summaries.read(7, counting, false);
  assertEquals(summaries.worked, 1);
  assertEquals(asked, 10_000, "each box was asked for once in 600 frames");
  assertEquals(summaries.read(7, counting, false).outermost.length, 10_000);
});

Deno.test("hostile: a parent loop in the frames ends the walk and agrees with the old answer", () => {
  const board = empty();
  add(board, "a", { x: 0, y: 0, w: 10, h: 10 }, "b");
  add(board, "b", { x: 0, y: 0, w: 10, h: 10 }, "a");
  add(board, "self", { x: 0, y: 0, w: 10, h: 10 }, "self");
  add(board, "c", { x: 0, y: 0, w: 10, h: 10 }, "a");
  for (const ids of [["a"], ["a", "b"], ["self"], ["c"], ["c", "a"], ["a", "b", "c", "self"]]) {
    const source = sourceOf(board, ids);
    assertEquals(summarizeSelection(source), walked(source), ids.join());
  }
});

Deno.test("hostile: ids named like inherited properties, blocks not on the board and boxes that are no number", () => {
  const board = empty();
  for (const word of PROTOTYPE_WORDS) add(board, word, { x: 0, y: 0, w: 10, h: 10 });
  const summary = summarizeSelection(sourceOf(board, [...PROTOTYPE_WORDS, "ghost"]));
  assertEquals(summary.outermost, [...PROTOTYPE_WORDS, "ghost"]);
  assertEquals(summary.rects.length, PROTOTYPE_WORDS.length, "a block not on the board has no box");
  for (const value of NUMERIC_EDGES) {
    add(board, "odd", { x: value, y: value, w: value, h: value });
    const source = sourceOf(board, ["odd", ...PROTOTYPE_WORDS]);
    assertEquals(summarizeSelection(source), walked(source), String(value));
  }
  const none = summarizeSelection(sourceOf(board, []));
  assertEquals([none.rects, none.bounds, none.outermost, none.anyFree], [[], undefined, [], false]);
});

Deno.test("selection summary: a large selection of lines marks only those on screen, a small one all", () => {
  const lines = Array.from({ length: 5_000 }, (_, at) => `c${at}`);
  const on = new Set(["c3", "c4000"]);
  let asked = 0;
  const near = () => {
    asked++;
    return on;
  };
  assertEquals(markedLines(lines, near, 64), ["c3", "c4000"]);
  assertEquals(asked, 1);
  const few = lines.slice(0, 10);
  assertEquals(markedLines(few, near, 64), few);
  assertEquals(asked, 1, "a small selection is not tested");
  assertEquals(markedLines([], near, 0), []);
  assertEquals(markedLines(PROTOTYPE_WORDS, () => new Set(), 0), []);
  assertEquals(markedLines(PROTOTYPE_WORDS, () => new Set(PROTOTYPE_WORDS), 0), PROTOTYPE_WORDS);
});

Deno.test("selection summary: each block's line sits where its kind says (ADR-0418)", () => {
  const board = empty();
  add(board, "sticky", { x: 0, y: 0, w: 100, h: 100 });
  add(board, "note", { x: 200, y: 0, w: 100, h: 100 });
  const kinds = new Map([
    ["sticky", { offset: "outset" as const, radius: 14 }],
    ["note", { offset: "inset" as const, radius: 14 }],
  ]);
  const source = {
    ...sourceOf(board, ["sticky", "note"]),
    outline: (id: string) => kinds.get(id) ?? { offset: "inset" as const, radius: 0 },
  };
  const summary = summarizeSelection(source);
  assertEquals(
    summary.rects.map((rect) => [rect.outset, rect.radius]),
    [[true, 0], [false, 14]],
    "an outset line keeps square corners; a card's follows its own",
  );
  assert(summary.outset, "the box rounds the sticky's line");
  assertEquals(summary, walked(source));
  const notes = summarizeSelection({ ...source, selection: ["note"], selected: new Set(["note"]) });
  assert(!notes.outset);
  // Hostile radii are square corners.
  for (const radius of [Number.NaN, -1, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    const odd = summarizeSelection({
      ...source,
      selection: ["note"],
      selected: new Set(["note"]),
      outline: () => ({ offset: "inset", radius }),
    });
    assertEquals(odd.rects[0]?.radius, 0, String(radius));
  }
});

Deno.test("selection summary: a hover reads the summary as last drawn, a draw and a press read the board as it is", () => {
  const board = empty();
  add(board, "a", { x: 0, y: 0, w: 10, h: 10 });
  const ids = ["a"];
  const summaries = new SelectionSummaries();
  // Nothing kept yet: a hover works it out like any read.
  const first = summaries.read(1, sourceOf(board, ids), false, true);
  assertEquals(summaries.worked, 1);
  // The board changed (a new version) and the box grew: the hover still hit tests the drawn one.
  board.boxes.set("a", { x: 0, y: 0, w: 99, h: 99 });
  assert(summaries.read(2, sourceOf(board, ids), false, true) === first);
  assertEquals(summaries.worked, 1);
  // The frame's own read, and a press, see the board as it is, and a hover then sees that.
  const fresh = summaries.read(2, sourceOf(board, ids), false);
  assertEquals(fresh.bounds?.w, 99);
  assert(summaries.read(2, sourceOf(board, ids), false, true) === fresh);
  // Another selection, or an open edit, is never answered from what was kept for another.
  const other = summaries.read(2, sourceOf(board, [...ids]), false, true);
  assert(other !== fresh);
  assertEquals(summaries.worked, 3);
  summaries.read(2, sourceOf(board, ids), true, true);
  assertEquals(summaries.worked, 4);
});

Deno.test("selection summary: a hover over a selection that was cleared works out an empty summary", () => {
  const summaries = new SelectionSummaries();
  const empties = summaries.read(1, sourceOf(empty(), []), false, true);
  assertEquals(empties.rects, []);
  assertEquals(empties.bounds, undefined);
});

Deno.test("selection summary: undo in the middle of a drag, a hover sees the drawn box and the next draw the restored one", () => {
  const board = empty();
  add(board, "a", { x: 0, y: 0, w: 10, h: 10 });
  const ids = ["a"];
  const summaries = new SelectionSummaries();
  assertEquals(summaries.read(1, sourceOf(board, ids), false).bounds?.x, 0);
  // The drag moves the block (version 2), the pointer hovers, then undo puts it back (version 3).
  board.boxes.set("a", { x: 50, y: 0, w: 10, h: 10 });
  assertEquals(summaries.read(2, sourceOf(board, ids), false).bounds?.x, 50);
  board.boxes.set("a", { x: 0, y: 0, w: 10, h: 10 });
  assertEquals(summaries.read(3, sourceOf(board, ids), false, true).bounds?.x, 50);
  assertEquals(summaries.read(3, sourceOf(board, ids), false).bounds?.x, 0);
  assertEquals(summaries.read(3, sourceOf(board, ids), false, true).bounds?.x, 0);
});

Deno.test("selection summary: a selected block deleted by another writer during a hover is never hit tested", () => {
  const board = empty();
  add(board, "a", { x: 0, y: 0, w: 10, h: 10 });
  add(board, "b", { x: 500, y: 0, w: 10, h: 10 });
  const summaries = new SelectionSummaries();
  const both = summaries.read(1, sourceOf(board, ["a", "b"]), false);
  assertEquals(both.bounds?.w, 510);
  // The scene drops the id from its selection (a new array), so the kept summary is not the one.
  board.boxes.delete("b");
  const remaining = summaries.read(2, sourceOf(board, ["a"]), false, true);
  assertEquals(remaining.bounds?.w, 10);
});

Deno.test("selection summary: a selection cleared during a hover reads empty, and a hover before any draw works it out", () => {
  const board = empty();
  add(board, "a", { x: 0, y: 0, w: 10, h: 10 });
  const summaries = new SelectionSummaries();
  summaries.read(1, sourceOf(board, ["a"]), false);
  assertEquals(summaries.read(1, sourceOf(board, []), false, true).bounds, undefined);
  const fresh = new SelectionSummaries();
  assertEquals(fresh.read(1, sourceOf(board, ["a"]), false, true).bounds?.w, 10);
  assertEquals(fresh.worked, 1);
});
