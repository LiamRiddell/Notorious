/**
 * @module
 * Home's Starred only toggle in the performance probe (../scripts/homeToggleProbe.ts, #3068): the
 * longest page frame is held to a checked-in budget, and a reading counts only when a thousand
 * boards were timed over enough frames.
 */
import { assert, assertEquals } from "@std/assert";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  HOME_TOGGLE_BUDGET,
  HOME_TOGGLE_STORY,
  type HomeToggleReading,
  homeToggleReading,
  homeToggleReport,
} from "../scripts/homeToggleProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * Whether the report of `reading` passes.
 */
function passes(
  reading: HomeToggleReading,
  budgets: unknown = BUDGETS,
): boolean {
  return homeToggleReport(budgets, reading)["passes"] === true;
}

const GOOD = {
  boards: 1_000,
  frames: 240,
  p95: 8.4,
  max: 16.2,
  over16: 0,
  longestPress: "on" as const,
  longestAt: 170,
};

Deno.test("home toggle probe: the budget is checked in, a maximum of 50 ms", () => {
  assertEquals(HOME_TOGGLE_BUDGET, "home.starred-toggle.frame");
  const budget = budgetOf(BUDGETS, HOME_TOGGLE_BUDGET);
  assertEquals(budget?.limit, 50);
  assertEquals(budget?.kind, "max");
  assert(HOME_TOGGLE_STORY.endsWith("--toggled"));
});

Deno.test("home toggle probe: a reading passes within the limit, fails over it", () => {
  assertEquals(passes(GOOD), true);
  assertEquals(passes({ ...GOOD, max: 50 }), true);
  assertEquals(passes({ ...GOOD, max: 50.1 }), false);
});

Deno.test("home toggle probe: too few boards or frames is not a reading that passes", () => {
  assertEquals(passes({ ...GOOD, boards: 999 }), false);
  assertEquals(passes({ ...GOOD, frames: 99 }), false);
});

Deno.test("home toggle probe: a budget the file lacks never passes", () => {
  assertEquals(passes(GOOD, { budgets: [] }), false);
  assertEquals(passes(GOOD, null), false);
  assertEquals(passes(GOOD, "budgets"), false);
});

Deno.test("home toggle probe: what the page published is read back, anything else is no reading", () => {
  assertEquals(homeToggleReading({ ...GOOD, onTimes: [1] }), GOOD);
  for (const hostile of [null, undefined, 3, "x", [], {}, { ...GOOD, max: "16" }]) {
    assertEquals(homeToggleReading(hostile), null);
  }
  assertEquals(homeToggleReading({ ...GOOD, max: Number.NaN }), null);
  assertEquals(homeToggleReading({ ...GOOD, max: -1 }), null);
  assertEquals(homeToggleReading({ ...GOOD, longestPress: "sideways" }), null);
  assertEquals(homeToggleReading({ ...GOOD, longestAt: undefined }), null);
  assertEquals(homeToggleReading({ ...GOOD, max: Number.POSITIVE_INFINITY }), null);
});

Deno.test("home toggle probe: prototype names are not read as a reading's fields", () => {
  const hostile = JSON.parse(
    '{"__proto__":{"boards":1000,"frames":240,"p95":1,"max":1,"over16":0,"longestPress":"on","longestAt":1},"constructor":{"boards":1000}}',
  );
  assertEquals(homeToggleReading(hostile), null);
  assertEquals(homeToggleReading({ ...GOOD, "__proto__": { max: 1 } }), GOOD);
});
