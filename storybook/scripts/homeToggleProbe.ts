/**
 * @module
 * Home's Starred only toggle at a thousand boards in the performance probe (#3068): the page's
 * longest frame in the second after each press, held to `home.starred-toggle.frame`. The reading
 * counts only when the page timed a thousand boards over enough frames.
 */
import { budgetOf } from "./frameStatistics.ts";

/**
 * The budget the toggle's longest page frame is held to.
 */
export const HOME_TOGGLE_BUDGET = "home.starred-toggle.frame";

/**
 * The story that turns Starred only on and off at a thousand boards, timing the frames.
 */
export const HOME_TOGGLE_STORY = "app-homeboards-starred-only-at-1-000--toggled";

/**
 * The fewest boards and page frames a reading counts over.
 */
export const HOME_TOGGLE_MINIMUM = Object.freeze({ boards: 1_000, frames: 100 });

/**
 * What the page published, read back; null when it is not a reading.
 */
export interface HomeToggleReading {
  readonly boards: number;
  readonly frames: number;
  readonly p95: number;
  readonly max: number;
  readonly over16: number;
  /**
   * The press the longest frame came after, and when it ended, in milliseconds after it: the hold
   * ends 160 ms after a press (`duration-swap`).
   */
  readonly longestPress: "on" | "off";
  readonly longestAt: number;
}

/**
 * The reading from what the page published, or null for anything else.
 */
export function homeToggleReading(published: unknown): HomeToggleReading | null {
  if (typeof published !== "object" || published === null) return null;
  const read = (name: string): number => {
    const field: unknown = Reflect.get(published, name);
    return typeof field === "number" && Number.isFinite(field) && field >= 0 ? field : Number.NaN;
  };
  const reading = {
    boards: read("boards"),
    frames: read("frames"),
    p95: read("p95"),
    max: read("max"),
    over16: read("over16"),
    longestAt: read("longestAt"),
  };
  const press: unknown = Reflect.get(published, "longestPress");
  if (Object.values(reading).some(Number.isNaN)) return null;
  if (press !== "on" && press !== "off") return null;
  return { ...reading, longestPress: press };
}

/**
 * The toggle's verdict: its reading, and whether it timed a thousand boards over enough frames
 * with its longest frame within the budget. A budget the file does not hold never passes.
 */
export function homeToggleReport(
  budgets: unknown,
  reading: HomeToggleReading,
): Record<string, unknown> {
  const budget = budgetOf(budgets, HOME_TOGGLE_BUDGET);
  const passes = budget !== undefined && reading.boards >= HOME_TOGGLE_MINIMUM.boards &&
    reading.frames >= HOME_TOGGLE_MINIMUM.frames && reading.max <= budget.limit;
  return {
    reading,
    passes,
    budgets: [{ id: HOME_TOGGLE_BUDGET, ...budget, reading: reading.max, passes }],
  };
}
