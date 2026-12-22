/**
 * Tests for what a performance probe run says about a failing row (#3097, ../scripts/probeVerdict.ts):
 * the failing rows are found and named whatever the report's shape, the run fails by default,
 * `--report-only` keeps the old exit, and a hostile report never throws.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { everyBudgetPasses, scenariosPass } from "../scripts/performanceProbe/performanceProbe.ts";
import {
  checkFlags,
  failingLines,
  failingRows,
  failsTheRun,
  MAX_NAMED_ROWS,
  MAX_REPORT_DEPTH,
  reportFailures,
} from "../scripts/probeVerdict.ts";

Deno.test("failingRows finds each row with passes false and its case", () => {
  const report = {
    budget: { id: "canvas.pan-zoom.fps", passes: true },
    dock: {
      budgets: [
        { id: "chat.dock.pan.fps", scenario: "dock", passes: false },
        { id: "chat.dock.resize", passes: true },
        { id: "canvas.keystroke", zoom: 400, passes: false },
      ],
    },
    styled: { budget: { id: "canvas.pan-zoom.fps", passes: false } },
  };
  assertEquals(failingRows(report), [
    { id: "chat.dock.pan.fps", case: "dock" },
    { id: "canvas.keystroke", case: "400" },
    { id: "canvas.pan-zoom.fps", case: null },
  ]);
});

Deno.test("failingRows finds none in a report that passed or is not a report", () => {
  for (const report of [null, undefined, 1, "passes", [], {}, { passes: true }, { passes: "no" }]) {
    assertEquals(failingRows(report), []);
  }
});

Deno.test("failingRows names a row with no usable id and cuts a long one", () => {
  const rows = failingRows([{ passes: false }, { id: 7, passes: false }, {
    id: "x".repeat(500),
    scenario: "y".repeat(500),
    passes: false,
  }]);
  assertEquals(rows[0], { id: "unnamed", case: null });
  assertEquals(rows[1], { id: "unnamed", case: null });
  assertEquals(rows[2]?.id.length, 120);
  assertEquals(rows[2]?.case?.length, 80);
});

Deno.test("failingRows stops at the depth limit and reads own prototype words as data", () => {
  let deep: Record<string, unknown> = { id: "deep", passes: false };
  for (let level = 0; level < MAX_REPORT_DEPTH + 2; level++) deep = { inner: deep };
  assertEquals(failingRows(deep), []);
  const hostile = JSON.parse('{"__proto__": {"id": "p", "passes": false}, "constructor": 1}');
  assertEquals(failingRows(hostile).length, 1);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "passes"), false);
});

Deno.test("failingLines names each row and counts the ones left out", () => {
  assertEquals(failingLines([]), []);
  assertEquals(failingLines([{ id: "a", case: "pan" }, { id: "b", case: null }]), [
    "FAILED a (pan)",
    "FAILED b",
  ]);
  const many = Array.from({ length: MAX_NAMED_ROWS + 3 }, (_, index) => ({
    id: `row${index}`,
    case: null,
  }));
  const lines = failingLines(many);
  assertEquals(lines.length, MAX_NAMED_ROWS + 1);
  assertEquals(lines.at(-1), "and 3 more failing rows");
});

Deno.test("a run that did not pass fails by default, with or without --enforce", () => {
  assert(failsTheRun([], false));
  assert(failsTheRun(["--dock"], false));
  assert(failsTheRun(["--dock", "--enforce"], false));
});

Deno.test("a run that passed never fails", () => {
  assert(!failsTheRun([], true));
  assert(!failsTheRun(["--enforce"], true));
  assert(!failsTheRun(["--report-only"], true));
});

Deno.test("--report-only keeps the old exit, and cannot be combined with --enforce", () => {
  assert(!failsTheRun(["--dock", "--report-only"], false));
  assertThrows(() => failsTheRun(["--enforce", "--report-only"], false), ArgumentError);
  assertThrows(() => failsTheRun(["--enforce", "--report-only"], true), ArgumentError);
});

Deno.test("a named failing row fails the run even when the caller says it passed, and a hung stage fails with none named", () => {
  assert(failsTheRun([], true, 1));
  assert(failsTheRun(["--enforce"], true, 3));
  assert(failsTheRun([], false, 0));
  assert(!failsTheRun([], true, 0));
  assert(!failsTheRun(["--report-only"], true, 2));
});

Deno.test("the flags are checked up front: --enforce with --report-only is refused before any run", () => {
  assertThrows(() => checkFlags(["--dock", "--enforce", "--report-only"]), ArgumentError);
  checkFlags(["--dock", "--enforce"]);
  checkFlags(["--report-only"]);
});

Deno.test("an empty list of budgets, a missing or NaN reading never reads green", () => {
  assert(scenariosPass(undefined));
  assert(scenariosPass(null));
  assert(!scenariosPass({ budgets: [] }));
  assert(!scenariosPass({}));
  assert(!scenariosPass({ budgets: [{ id: "a", passes: Number.NaN }] }));
  assert(!scenariosPass({ budgets: [{ id: "a" }] }));
  assert(!scenariosPass({ budgets: [{ id: "a", passes: true }, { id: "b", passes: "yes" }] }));
  assert(scenariosPass({ budgets: [{ id: "a", passes: true }] }));
  assert(!everyBudgetPasses({}));
  assert(!everyBudgetPasses({ budget: { passes: true }, blocksMeasured: { budgets: [] } }));
});

Deno.test("a plain run reads the dock part and fails when it misses (#3093)", () => {
  const green = { budget: { passes: true }, blocksMeasured: { budgets: [{ passes: true }] } };
  assert(everyBudgetPasses(green), "a run with no dock reading is as before");
  assert(
    everyBudgetPasses({ ...green, dock: { budgets: [{ id: "chat.dock.fps", passes: true }] } }),
  );
  assert(
    !everyBudgetPasses({ ...green, dock: { budgets: [{ id: "chat.dock.fps", passes: false }] } }),
  );
  assert(
    !everyBudgetPasses({ ...green, dock: { budgets: [] } }),
    "an empty list never reads green",
  );
  assert(
    !everyBudgetPasses({ ...green, dock: { budgets: [{ id: "chat.dock.fps", passes: "yes" }] } }),
  );
});

Deno.test("on a hosted runner a failing row is reported and does not fail the run (ADR-0658)", () => {
  assert(!failsTheRun([], false, 2, true, true));
  assert(!failsTheRun(["--enforce"], false, 1, true, true));
  assert(!failsTheRun([], true, 0, true, true));
});

Deno.test("on a hosted runner a hung stage, or a report that did not pass without a row, still fails", () => {
  assert(failsTheRun([], false, 0, true, true));
  assert(failsTheRun([], false, 0, false, true));
  assert(failsTheRun([], false, 3, false, true));
  assert(failsTheRun(["--enforce"], true, 0, false, true));
});

Deno.test("off a hosted runner the stage and row inputs change nothing", () => {
  assert(failsTheRun([], false, 2, true, false));
  assert(failsTheRun([], true, 1, true, false));
  assert(!failsTheRun([], true, 0, false, false));
  assert(!failsTheRun(["--report-only"], false, 2, false, true));
});

Deno.test("on a hosted runner a report of only timing rows over their budgets ends well, and a hung stage ends it badly", () => {
  const slow = {
    budget: { id: "canvas.pan-zoom.fps", passes: false },
    dock: { budgets: [{ id: "chat.dock.pan.fps", scenario: "dock", passes: false }] },
  };
  const stage = (state: string) => ({ name: "dock", state, seconds: 12 });
  const quietly = (report: Record<string, unknown>, stagesHeld: boolean) => {
    const passes = everyBudgetPasses(report);
    return reportFailures(["--enforce"], report, passes, stagesHeld, true);
  };
  assert(!quietly({ ...slow, stages: [stage("done")] }, true), "rows alone never fail it");
  assert(quietly({ ...slow, stages: [stage("hung")] }, false), "a hung stage fails it");
  assert(
    reportFailures(["--enforce"], slow, false, true, false),
    "off a hosted runner the same rows fail it",
  );
});
