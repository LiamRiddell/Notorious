/**
 * @module
 * Tests for the page-side open in the performance probe (../scripts/openingProbe.ts, #160) and
 * the arithmetic the harness publishes it with (../harness/openingProbe.ts): a run is taken only
 * from a whole reading with its stages in order, the worst and the median of the runs, and a
 * budget that passes only on enough runs of a board as large as named, each opened in stages.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import {
  median,
  OPENING_STORIES,
  openingReport,
  type OpeningRun,
  openingRun,
  RUNS,
  worst,
} from "../scripts/openingProbe.ts";
import { nearestRank } from "../harness/openingProbe.ts";

const ONE_K = OPENING_STORIES[0];
const TEN_K = OPENING_STORIES[1];
const BUDGETS = {
  budgets: [
    { id: "canvas.open.page.1k-blocks", limit: 1_000, kind: "max", unit: "ms" },
    {
      id: "canvas.open.page.10k-blocks",
      limit: 1_000,
      kind: "max",
      unit: "ms",
    },
    {
      id: "canvas.open.first-frame.10k-blocks",
      limit: 100,
      kind: "max",
      unit: "ms",
    },
    {
      id: "canvas.open.longest-frame.10k-blocks",
      limit: 50,
      kind: "max",
      unit: "ms",
    },
  ],
};

/**
 * A whole run of a board of `blocks` blocks, with fields over it.
 */
function run(blocks: number, fields: Partial<OpeningRun> = {}): OpeningRun {
  return {
    blocks,
    firstStage: Math.floor(blocks / 10),
    tilesWaiting: Math.floor(blocks / 2),
    firstFrameMs: 40,
    loadedMs: 300,
    drawnMs: 320,
    frames: 30,
    longestFrameMs: 25,
    longestAt: 0,
    p95FrameMs: 17,
    ...fields,
  };
}

/**
 * The verdicts of a report by budget id.
 */
function verdicts(report: Record<string, unknown>): Map<string, boolean> {
  const list: unknown = report["budgets"];
  const map = new Map<string, boolean>();
  if (!Array.isArray(list)) return map;
  for (const entry of list) map.set(String(entry.id), entry.passes === true);
  return map;
}

Deno.test("opening probe: both stories are named and each budget is on a story", () => {
  assertEquals(ONE_K?.blocks, 1_000);
  assertEquals(TEN_K?.blocks, 10_000);
  assertEquals(ONE_K?.budgets.map((each) => each.id), [
    "canvas.open.page.1k-blocks",
  ]);
  assertEquals(TEN_K?.budgets.map((each) => each.field), [
    "drawnMs",
    "firstFrameMs",
    "longestFrameMs",
  ]);
});

Deno.test("opening probe: a run only from a whole reading with its stages in order", () => {
  const whole = run(10_000);
  assertEquals(openingRun(whole), whole);
  assertEquals(openingRun({ ...whole, drawnMs: "320" }), null);
  assertEquals(openingRun({ ...whole, drawnMs: Number.NaN }), null);
  assertEquals(openingRun({ ...whole, loadedMs: -1 }), null);
  assertEquals(openingRun({ blocks: 1 }), null);
  // The first frame cannot come after the last block, nor the last block after it was drawn.
  assertEquals(openingRun({ ...whole, firstFrameMs: 400 }), null);
  assertEquals(openingRun({ ...whole, drawnMs: 200 }), null);
  for (const value of VALUE_EDGES) assertEquals(openingRun(value), null);
});

Deno.test("opening probe: the worst and the median of the runs", () => {
  const runs = [10, 50, 30, 20, 40].map((drawnMs) => run(1_000, { drawnMs, loadedMs: drawnMs }));
  assertEquals(worst(runs, "drawnMs"), 50);
  assertEquals(median(runs, "drawnMs"), 30);
  assertEquals(worst([], "drawnMs"), Number.POSITIVE_INFINITY);
  assertEquals(median([], "drawnMs"), Number.POSITIVE_INFINITY);
  assertEquals(
    median([
      run(1, { drawnMs: 7, loadedMs: 7 }),
      run(1, { drawnMs: 9, loadedMs: 9 }),
    ], "drawnMs"),
    7,
  );
});

Deno.test("opening probe: each budget is held to the median of the runs, the worst reported", () => {
  const story = TEN_K?.id ?? "";
  const good = Array.from({ length: RUNS }, () => run(10_000));
  const report = openingReport(BUDGETS, [{ story, runs: good }]);
  assertEquals([...verdicts(report).values()], [true, true, true]);
  // A stall in a run or two does not fail the open, and the report still shows it.
  const stalled = [
    ...good.slice(2),
    run(10_000, { longestFrameMs: 1_400, drawnMs: 1_500 }),
    run(
      10_000,
      { longestFrameMs: 900, drawnMs: 1_100 },
    ),
  ];
  const calm = openingReport(BUDGETS, [{ story, runs: stalled }]);
  assertEquals([...verdicts(calm).values()], [true, true, true]);
  const readings = calm["readings"];
  assert(Array.isArray(readings));
  assertEquals(readings[0].worstMs.longestFrame, 1_400);
  // Slow in the middle of the runs fails the reading it was slow in, and only that one.
  const slow = good.map((each, at) =>
    at < Math.ceil(RUNS / 2) ? run(10_000, { firstFrameMs: 150, loadedMs: 300 }) : each
  );
  const failed = verdicts(openingReport(BUDGETS, [{ story, runs: slow }]));
  assertEquals(failed.get("canvas.open.first-frame.10k-blocks"), false);
  assertEquals(failed.get("canvas.open.page.10k-blocks"), true);
  const jank = good.map((each, at) =>
    at < Math.ceil(RUNS / 2) ? run(10_000, { longestFrameMs: 90 }) : each
  );
  assertEquals(
    verdicts(openingReport(BUDGETS, [{ story, runs: jank }])).get(
      "canvas.open.longest-frame.10k-blocks",
    ),
    false,
  );
});

Deno.test("opening probe: a board smaller than named, too few runs, a board shown whole, or no budget never passes", () => {
  const story = TEN_K?.id ?? "";
  const pass = (runs: OpeningRun[], budgets: unknown = BUDGETS) =>
    [...verdicts(openingReport(budgets, [{ story, runs }])).values()].every(
      Boolean,
    );
  const good = Array.from({ length: RUNS }, () => run(10_000));
  // Each way to measure the wrong thing fails every budget of the story.
  assert(pass(good));
  assert(
    !pass(good.map(() => run(9_999))),
    "a smaller board than the story names",
  );
  assert(!pass(good.slice(1)), "too few runs");
  assert(
    !pass(good.map(() => run(10_000, { firstStage: 10_000 }))),
    "everything in the first frame",
  );
  assert(!pass(good, { budgets: [] }), "no budget in the file");
  assert(!pass([]), "no runs");
  // A time that is not a number, negative or infinite passes no budget.
  for (const value of NUMERIC_EDGES) {
    const edge = Array.from(
      { length: RUNS },
      () => run(10_000, { drawnMs: value, loadedMs: value, firstFrameMs: 0 }),
    );
    const drawn = verdicts(openingReport(BUDGETS, [{ story, runs: edge }])).get(
      "canvas.open.page.10k-blocks",
    );
    assertEquals(
      drawn === true,
      Number.isFinite(value) && value >= 0 && value <= 1_000,
      String(value),
    );
  }
});

Deno.test("opening probe: a story the report does not know is left out", () => {
  const report = openingReport(BUDGETS, [{
    story: "somewhere-else",
    runs: [run(1)],
  }]);
  assertEquals(verdicts(report).size, 0);
});

Deno.test("opening probe: the nearest rank, held to the list", () => {
  assertEquals(nearestRank([], 0.95), 0);
  assertEquals(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assertEquals(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5), 5);
  assertEquals(nearestRank([7], 0), 7);
  for (const share of NUMERIC_EDGES) {
    const value = nearestRank([1, 2, 3], share);
    assert(value >= 1 && value <= 3 || Number.isNaN(share), String(share));
  }
});
