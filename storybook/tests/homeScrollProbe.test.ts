/**
 * @module
 * Scrolling Home in the performance probe (../scripts/homeScrollProbe.ts, #3528): the 95th
 * percentile frame is held to a checked-in budget in both views, and a reading counts only when a
 * thousand boards were timed over enough frames.
 */
import { assert, assertEquals } from "@std/assert";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  HOME_SCROLL_BUDGET,
  HOME_SCROLL_STORIES,
  type HomeScrollReading,
  homeScrollReading,
  homeScrollReport,
} from "../scripts/homeScrollProbe.ts";

const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

const GRID: HomeScrollReading = {
  view: "grid",
  boards: 1_000,
  frames: 240,
  p95: 8.4,
  max: 20.1,
  over16: 3,
};
const LIST: HomeScrollReading = { ...GRID, view: "list" };

/**
 * Whether the report of `readings` passes.
 */
function passes(readings: readonly HomeScrollReading[], budgets: unknown = BUDGETS): boolean {
  return homeScrollReport(budgets, readings)["passes"] === true;
}

Deno.test("home scroll probe: the budget is checked in, a maximum, and both views have a story", () => {
  assertEquals(HOME_SCROLL_BUDGET, "home.scroll.frame");
  const budget = budgetOf(BUDGETS, HOME_SCROLL_BUDGET);
  assertEquals(budget?.kind, "max");
  assert(budget !== undefined && budget.limit > 0, "a limit above zero");
  assert(HOME_SCROLL_STORIES.grid.endsWith("--grid-scrolled"));
  assert(HOME_SCROLL_STORIES.list.endsWith("--list-scrolled"));
});

Deno.test("home scroll probe: both views pass within the limit and fail over it", () => {
  const limit = budgetOf(BUDGETS, HOME_SCROLL_BUDGET)?.limit ?? 0;
  assertEquals(passes([GRID, LIST]), true);
  assertEquals(passes([{ ...GRID, p95: limit }, LIST]), true);
  assertEquals(passes([GRID, { ...LIST, p95: limit + 0.1 }]), false);
});

Deno.test("home scroll probe: a missing view, too few boards or frames never passes", () => {
  assertEquals(passes([GRID]), false);
  assertEquals(passes([]), false);
  assertEquals(passes([GRID, { ...LIST, boards: 999 }]), false);
  assertEquals(passes([GRID, { ...LIST, frames: 99 }]), false);
});

Deno.test("home scroll probe: a budget the file lacks never passes", () => {
  assertEquals(passes([GRID, LIST], { budgets: [] }), false);
  assertEquals(passes([GRID, LIST], null), false);
  assertEquals(passes([GRID, LIST], "budgets"), false);
});

Deno.test("home scroll probe: what the page published is read back, anything else is no reading", () => {
  assertEquals(homeScrollReading({ ...GRID, extra: [1] }), GRID);
  for (const hostile of [null, undefined, 3, "x", [], {}, { ...GRID, p95: "8" }]) {
    assertEquals(homeScrollReading(hostile), null);
  }
  assertEquals(homeScrollReading({ ...GRID, p95: Number.NaN }), null);
  assertEquals(homeScrollReading({ ...GRID, p95: -1 }), null);
  assertEquals(homeScrollReading({ ...GRID, p95: Number.POSITIVE_INFINITY }), null);
  assertEquals(homeScrollReading({ ...GRID, view: "sideways" }), null);
});

Deno.test("home scroll probe: prototype names are not read as a reading's fields", () => {
  const hostile = JSON.parse(
    '{"__proto__":{"view":"grid","boards":1000,"frames":240,"p95":1,"max":1,"over16":0}}',
  );
  assertEquals(homeScrollReading(hostile), null);
});
