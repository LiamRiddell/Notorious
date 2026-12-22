/**
 * Tests for the Activity log half of the performance probe (#1446, ../scripts/activityProbe.ts):
 * a run counts only when the writers' entries were drawn, the log held 10,000 rows, it scrolled
 * and it drew a screenful; its readings are held to `panel.activity-scroll.fps` and
 * `canvas.keystroke`; what the page answers is read without trusting its shape.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import {
  ACTIVITY_BUDGET,
  ACTIVITY_STORY,
  type ActivityMeasurement,
  activityReport,
  activityRunCounts,
  LEAST_ROWS,
  logReadingOf,
  MOST_DRAWN,
  startWritersScript,
} from "../scripts/activityProbe.ts";
import { everyBudgetPasses, scenariosPass } from "../scripts/performanceProbe/performanceProbe.ts";

const BUDGETS = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * A run that counts, at `fps` and `keystrokeMs`, with `over` changed.
 */
function run(fps = 120, keystrokeMs = 6, over: Partial<ActivityMeasurement> = {}) {
  return {
    started: true,
    frames: {
      frames: 360,
      durationMs: 3_000,
      meanFps: fps,
      lowestFps: fps,
      p95FrameMs: 1_000 / fps,
      p99FrameMs: 1_000 / fps,
      longestFrameMs: 1_000 / fps,
    },
    before: { added: 0, published: 0, rows: LEAST_ROWS + 12 },
    after: { added: 900, published: 7, rows: LEAST_ROWS + 12 },
    mostDrawn: 30,
    travel: 4_000,
    typing: { keystrokes: 30, p95Ms: keystrokeMs, longestMs: keystrokeMs + 1 },
    ...over,
  };
}

/**
 * Whether the report's budget `id` passed.
 */
function passed(report: Record<string, unknown>, id: string): boolean {
  const budgets = report["budgets"];
  const entry = Array.isArray(budgets)
    ? budgets.find((one) => Reflect.get(Object(one), "id") === id)
    : undefined;
  return Reflect.get(Object(entry), "passes") === true;
}

Deno.test("activity probe: the scroll is held to its new budget, the keys to canvas.keystroke", () => {
  const budget = BUDGETS.budgets.find((one: { id: string }) => one.id === ACTIVITY_BUDGET);
  assertEquals(budget?.limit, 60);
  assertEquals(budget?.kind, "min");
  assertMatch(budget?.source ?? "", /^docs\/.+\.md$/);
  const report = activityReport(BUDGETS, run());
  assertEquals(report["story"], ACTIVITY_STORY);
  assert(passed(report, ACTIVITY_BUDGET));
  assert(passed(report, "canvas.keystroke"));
  assert(scenariosPass(report));
  assert(!passed(activityReport(BUDGETS, run(59)), ACTIVITY_BUDGET), "under 60 fails");
  assert(!passed(activityReport(BUDGETS, run(120, 17)), "canvas.keystroke"), "over 16 ms fails");
  assert(!scenariosPass(activityReport(BUDGETS, run(59))));
  // A full run with a failed Activity half does not pass, one without it is unchanged.
  assert(!everyBudgetPasses({ activity: activityReport(BUDGETS, run(30)) }));
});

Deno.test("activity probe: a run that did not measure what it says never passes", () => {
  const broken: Partial<ActivityMeasurement>[] = [
    { started: false },
    { after: { added: 0, published: 7, rows: LEAST_ROWS } },
    { after: { added: 900, published: 0, rows: LEAST_ROWS } },
    { after: { added: 900, published: 7, rows: LEAST_ROWS - 1 } },
    { travel: 0 },
    { mostDrawn: 0 },
    { mostDrawn: MOST_DRAWN + 1 },
    { mostDrawn: LEAST_ROWS },
  ];
  for (const over of broken) {
    const measured = run(240, 2, over);
    assert(!activityRunCounts(measured), JSON.stringify(over));
    const report = activityReport(BUDGETS, measured);
    assert(!passed(report, ACTIVITY_BUDGET), JSON.stringify(over));
    assertEquals(report["counts"], false);
  }
  // No frames or no keys read are no readings, never a pass.
  const silent = activityReport(BUDGETS, run(120, 6, { frames: undefined, typing: undefined }));
  assert(!passed(silent, ACTIVITY_BUDGET));
  assert(!passed(silent, "canvas.keystroke"));
});

Deno.test("activity probe: what the page answers is read without trusting its shape", () => {
  assertEquals(logReadingOf({ added: 3, published: 2, rows: 10_001 }), {
    added: 3,
    published: 2,
    rows: 10_001,
  });
  for (const [at, value] of [...VALUE_EDGES, null, "rows", [], { added: "3" }].entries()) {
    const read = logReadingOf(value);
    assert(Number.isFinite(read.added) && Number.isFinite(read.rows), `value ${at}`);
  }
  for (const edge of NUMERIC_EDGES) {
    const read = logReadingOf({ added: edge, published: edge, rows: edge });
    assert(Number.isFinite(read.added) && Number.isFinite(read.rows), String(edge));
  }
  // The writers' count is written as a number into the page's script, never as code.
  assert(startWritersScript(15).includes("feed.startWriters(15)"));
});
