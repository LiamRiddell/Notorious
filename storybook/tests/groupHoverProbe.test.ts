/**
 * @module
 * Tests for the group hover reading (../scripts/groupHoverProbe.ts, #1822): the reading is the 95th
 * percentile of the sweep's handling times held to `canvas.selection.hover`, and it is refused,
 * not read, unless the board held one group of 5,000 members and the pointer really moved over it
 * and the group was drawn hovered. Hostile: times that are no number, a reply that is no sweep.
 */
import { assert, assertEquals } from "@std/assert";
import {
  FEWEST_PLACES,
  GROUP_HOVER_BUDGET,
  GROUP_HOVER_ENTRY,
  GROUP_HOVER_STORY,
  GROUP_MEMBERS,
  groupHoverReport,
  HOVER_MOVES,
  hoverLimitIn,
  hoverP95,
  refusalOf,
  SWEEP_SCRIPT,
  sweepOf,
} from "../scripts/groupHoverProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * The budget part of a report, read field by field.
 */
function budgetOf(report: Record<string, unknown>): { passes: unknown; p95Ms: unknown } {
  const budget = Reflect.get(report, "budget");
  return {
    passes: typeof budget === "object" && budget !== null
      ? Reflect.get(budget, "passes")
      : undefined,
    p95Ms: typeof budget === "object" && budget !== null ? Reflect.get(budget, "p95Ms") : undefined,
  };
}

/**
 * A sweep that counts, with `fields` changed.
 */
function sweep(fields: Partial<ReturnType<typeof sweepOf>> = {}) {
  return {
    times: Array.from({ length: HOVER_MOVES }, (_, index) => 0.2 + (index % 10) / 100),
    hovered: HOVER_MOVES,
    places: HOVER_MOVES,
    members: GROUP_MEMBERS,
    groups: 1,
    ...fields,
  };
}

Deno.test("group hover: the entry, story and budget are named and the budget is in the file", () => {
  assertEquals(GROUP_HOVER_ENTRY, "groupHover");
  assert(GROUP_HOVER_STORY.startsWith("canvas-board--"));
  assertEquals(GROUP_HOVER_BUDGET, "canvas.selection.hover");
  assertEquals(hoverLimitIn(BUDGETS), 1);
  assertEquals(hoverLimitIn({ budgets: [] }), undefined);
  assertEquals(hoverLimitIn(null), undefined);
});

Deno.test("group hover: a sweep over the group counts, and its 95th percentile is held to 1 ms", () => {
  assertEquals(refusalOf(sweep()), null);
  const quick = groupHoverReport(1, sweep());
  assertEquals(budgetOf(quick).passes, true);
  const slow = groupHoverReport(1, sweep({ times: sweep().times.map((time) => time + 1) }));
  assertEquals(budgetOf(slow).passes, false);
});

Deno.test("group hover: the p95 ignores times that are no number and reads none as no reading", () => {
  assert(Number.isNaN(hoverP95([])));
  assert(Number.isNaN(hoverP95([Number.NaN, -1, Number.POSITIVE_INFINITY].slice(0, 2))));
  assertEquals(hoverP95([0.1, 0.2, Number.NaN, 0.3]) <= 0.3, true);
});

Deno.test("group hover: a sweep where the pointer did not really move over the group is refused", () => {
  assert(refusalOf(sweep({ groups: 0 }))?.includes("groups"));
  assert(refusalOf(sweep({ groups: 2 }))?.includes("groups"));
  assert(refusalOf(sweep({ members: GROUP_MEMBERS - 1 }))?.includes("members"));
  assert(refusalOf(sweep({ times: [0.1, 0.2] }))?.includes("moves"));
  assert(refusalOf(sweep({ places: FEWEST_PLACES - 1 }))?.includes("places"));
  assert(refusalOf(sweep({ hovered: 10 }))?.includes("hovered"));
  assert(refusalOf(sweep({ hovered: 0 }))?.includes("hovered"));
});

Deno.test("group hover: a refused sweep reads nothing and never passes", () => {
  const report = groupHoverReport(1, sweep({ hovered: 0 }));
  assertEquals(budgetOf(report).passes, false);
  assertEquals(budgetOf(report).p95Ms, null);
  assert(typeof Reflect.get(report, "refused") === "string");
  // A budget the file does not hold never passes either.
  const none = groupHoverReport(undefined, sweep());
  assertEquals(budgetOf(none).passes, false);
});

Deno.test("group hover: the page's reply is read as a sweep, and anything else as an empty one", () => {
  const read = sweepOf({ times: [0.1, "x", 0.3], hovered: 5, places: 7, members: 9, groups: 1 });
  assertEquals(read.times, [0.1, 0.3]);
  assertEquals([read.hovered, read.places, read.members, read.groups], [5, 7, 9, 1]);
  for (
    const hostile of [null, undefined, 4, "sweep", [], {
      times: "no",
      hovered: -3,
      groups: Number.NaN,
    }]
  ) {
    const empty = sweepOf(hostile);
    assertEquals(empty.times, []);
    assertEquals([empty.hovered, empty.groups], [0, 0]);
    assert(refusalOf(empty) !== null);
  }
});

Deno.test("group hover: the page's script moves the pointer with no button over a place that changes", () => {
  assert(SWEEP_SCRIPT.includes('"pointermove"'));
  assert(SWEEP_SCRIPT.includes("buttons: 0"));
  assert(SWEEP_SCRIPT.includes("harness.overlay()"));
  assert(SWEEP_SCRIPT.includes(String(HOVER_MOVES)));
});
