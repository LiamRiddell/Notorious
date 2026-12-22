/**
 * @module
 * The link card's part of the performance probe (0.31.0 S4 and S3): `LINK_CARDS_BOARD`, the board of
 * 1,000 link cards with room for their pictures, panned and zoomed beside the largest board against
 * `canvas.pan-zoom.link-cards.fps`; and the export of those cards painted at 4x, whose longest page
 * frame is held to `export.link-cards.frame` (50 ms). This module holds no import of the probe, so
 * the probe can list the board; `linkExportRun.ts` runs the export alone.
 */
import { budgetOf } from "./frameStatistics.ts";

/**
 * The budget the cards' pan and zoom is held to.
 */
export const LINK_CARDS_BUDGET = "canvas.pan-zoom.link-cards.fps";

/**
 * The budget the export's longest page frame is held to.
 */
export const LINK_EXPORT_BUDGET = "export.link-cards.frame";

/**
 * The story of 1,000 link cards.
 */
export const LINK_CARDS_STORY = "canvas-board--link-page-cards-board";

/**
 * The story that paints them into an image at 4x.
 */
export const LINK_EXPORT_STORY = "canvas-board--link-cards-export";

/**
 * The board as the probe pans and zooms it beside the largest board: its report entry, story,
 * budget and the fewest blocks a reading counts at.
 */
export const LINK_CARDS_BOARD = Object.freeze({
  entry: "linkCards",
  story: LINK_CARDS_STORY,
  budget: LINK_CARDS_BUDGET,
  minimumBlocks: 1_000,
});

/**
 * What the export measured: the cards painted, the frames timed, and the longest and the 95th
 * percentile frame in milliseconds.
 */
export interface LinkExportReading {
  readonly blocks: number;
  readonly frames: number;
  readonly p95: number;
  readonly max: number;
}

/**
 * A reading from what the page published, or null when it published nothing usable.
 */
export function linkExportReading(value: unknown): LinkExportReading | null {
  if (typeof value !== "object" || value === null) return null;
  const read = (name: string): number => {
    const field: unknown = Reflect.get(value, name);
    return typeof field === "number" && Number.isFinite(field) ? field : Number.NaN;
  };
  const reading = {
    blocks: read("blocks"),
    frames: read("frames"),
    p95: read("p95"),
    max: read("max"),
  };
  return Object.values(reading).some(Number.isNaN) ? null : reading;
}

/**
 * The export's verdict: its reading, and whether it painted every card, over at least two frames,
 * with its longest page frame within the budget.
 */
export function linkExportReport(
  budgets: unknown,
  reading: LinkExportReading,
): Record<string, unknown> {
  const budget = budgetOf(budgets, LINK_EXPORT_BUDGET);
  const passes = budget !== undefined && reading.blocks >= LINK_CARDS_BOARD.minimumBlocks &&
    reading.frames >= 2 && reading.max <= budget.limit;
  return {
    reading,
    budgets: [{ id: LINK_EXPORT_BUDGET, ...budget, reading: reading.max, passes }],
  };
}
