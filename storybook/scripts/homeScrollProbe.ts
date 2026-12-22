/**
 * @module
 * Scrolling Home at a thousand boards in the performance probe (#3528): the page's 95th percentile
 * frame while the grid and then the list scroll from the top to the end and back, held to
 * `home.scroll.frame`. A reading counts only when the page timed a thousand boards over enough
 * frames.
 */
import { budgetOf } from "./frameStatistics.ts";

/**
 * The budget the scroll's 95th percentile frame is held to, in the grid and in the list.
 */
export const HOME_SCROLL_BUDGET = "home.scroll.frame";

/**
 * The stories that scroll the grid and the list at a thousand boards, timing the frames.
 */
export const HOME_SCROLL_STORIES = Object.freeze({
  grid: "app-homeboards-starred-only-at-1-000--grid-scrolled",
  list: "app-homeboards-starred-only-at-1-000--list-scrolled",
});

/**
 * The fewest boards and page frames a reading counts over.
 */
export const HOME_SCROLL_MINIMUM = Object.freeze({ boards: 1_000, frames: 100 });

/**
 * What the page published, read back; null when it is not a reading.
 */
export interface HomeScrollReading {
  readonly view: "grid" | "list";
  readonly boards: number;
  readonly frames: number;
  readonly p95: number;
  readonly max: number;
  readonly over16: number;
}

/**
 * The reading from what the page published, or null for anything else.
 */
export function homeScrollReading(published: unknown): HomeScrollReading | null {
  if (typeof published !== "object" || published === null) return null;
  const read = (name: string): number => {
    const field: unknown = Object.hasOwn(published, name)
      ? Reflect.get(published, name)
      : undefined;
    return typeof field === "number" && Number.isFinite(field) && field >= 0 ? field : Number.NaN;
  };
  const reading = {
    boards: read("boards"),
    frames: read("frames"),
    p95: read("p95"),
    max: read("max"),
    over16: read("over16"),
  };
  const view: unknown = Object.hasOwn(published, "view") ? Reflect.get(published, "view") : null;
  if (Object.values(reading).some(Number.isNaN)) return null;
  if (view !== "grid" && view !== "list") return null;
  return { view, ...reading };
}

/**
 * The scroll's verdict over its readings: each must have timed a thousand boards over enough frames
 * with its 95th percentile within the budget. A budget the file does not hold never passes.
 */
export function homeScrollReport(
  budgets: unknown,
  readings: readonly HomeScrollReading[],
): Record<string, unknown> {
  const budget = budgetOf(budgets, HOME_SCROLL_BUDGET);
  const passing = (reading: HomeScrollReading): boolean =>
    budget !== undefined && reading.boards >= HOME_SCROLL_MINIMUM.boards &&
    reading.frames >= HOME_SCROLL_MINIMUM.frames && reading.p95 <= budget.limit;
  const passes = readings.length === 2 && readings.every(passing);
  return {
    readings,
    passes,
    budgets: readings.map((reading) => ({
      id: HOME_SCROLL_BUDGET,
      view: reading.view,
      ...budget,
      reading: reading.p95,
      passes: passing(reading),
    })),
  };
}
