/**
 * @module
 * Tests for the minimap part of the performance probe (../scripts/minimapProbe.ts) and the board
 * its stories draw (../harness/minimapStory.tsx, #141): a reading is taken only from a whole
 * result, the budget passes only on enough frames of a board as large as named, and the story's
 * board holds exactly the blocks asked for.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import {
  MINIMAP_BUDGET,
  MINIMAP_STORIES,
  minimapReading,
  minimapReport,
} from "../scripts/minimapProbe.ts";
import { minimapBoard } from "../harness/minimapStory.tsx";

const BUDGETS = {
  budgets: [{ id: MINIMAP_BUDGET, limit: 1, kind: "max", unit: "ms" }],
};
const STORY = MINIMAP_STORIES[0]?.id ?? "";

Deno.test("minimap probe: a reading only from a whole result", () => {
  const whole = { blocks: 10_000, frames: 200, p95: 0.2, max: 0.6 };
  assertEquals(minimapReading(STORY, whole), { story: STORY, ...whole });
  assertEquals(minimapReading(STORY, { ...whole, p95: "0.2" }), null);
  assertEquals(minimapReading(STORY, { ...whole, max: Number.NaN }), null);
  assertEquals(minimapReading(STORY, { blocks: 1 }), null);
  for (const value of VALUE_EDGES) {
    assertEquals(minimapReading(STORY, value), null);
  }
});

Deno.test("minimap probe: the budget passes on enough frames of a board as large as named", () => {
  const passing = {
    story: STORY,
    blocks: 10_000,
    frames: 200,
    p95: 0.4,
    max: 3,
  };
  const verdict = (reading: typeof passing) => {
    const report = minimapReport(BUDGETS, [reading]);
    const list: unknown = Reflect.get(report, "budgets");
    const first: unknown = Array.isArray(list) ? list[0] : undefined;
    return typeof first === "object" && first !== null &&
      Reflect.get(first, "passes") === true;
  };
  assert(verdict(passing));
  assert(!verdict({ ...passing, p95: 1.5 }), "over the limit");
  assert(!verdict({ ...passing, frames: 20 }), "too few frames");
  assert(!verdict({ ...passing, blocks: 12 }), "a smaller board than named");
  for (const p95 of NUMERIC_EDGES) {
    const passes = verdict({ ...passing, p95 });
    assertEquals(passes, Number.isFinite(p95) && p95 <= 1, String(p95));
  }
  // No budget in the file fails.
  const none = minimapReport({ budgets: [] }, [passing]);
  const list: unknown = Reflect.get(none, "budgets");
  assert(Array.isArray(list) && Reflect.get(list[0], "passes") === false);
});

Deno.test("minimap story board: exactly the blocks asked for, frames holding cards", () => {
  for (const count of [0, 1, 4, 12, 10_001]) {
    assertEquals(minimapBoard(count).length, count);
  }
  const board = minimapBoard(12);
  assertEquals(board.filter((block) => block.kind === "frame").length, 3);
  assert(board.every((block) => block.w > 0 && block.h > 0));
});
