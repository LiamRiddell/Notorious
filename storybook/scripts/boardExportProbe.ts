/**
 * @module
 * The 4x PNG export of the 10,000 block board in the performance probe (#3447, from #1735): the
 * whole board painted into an image a slice a frame as the export does, with the longest page frame
 * held to `export.board.frame`. Its reading has the shape of the link cards' export, so it is read
 * by the same function; `boardExportRun.ts` runs it alone.
 */
import { selfTimes } from "./cpuProfileSummary.ts";
import { budgetOf } from "./frameStatistics.ts";
import { type LinkExportReading } from "./linkCardsProbe.ts";

/**
 * The budget the export's longest page frame is held to.
 */
export const BOARD_EXPORT_BUDGET = "export.board.frame";

/**
 * The story that paints the 10,000 block board into an image at 4x.
 */
export const BOARD_EXPORT_STORY = "canvas-board--largest-board-export";

/**
 * The fewest blocks a reading counts at: the board of 10,000 blocks, painted whole.
 */
export const BOARD_EXPORT_MINIMUM_BLOCKS = 10_000;

/**
 * The fewest page frames a reading counts over: one frame would be a single slab, not slices.
 */
export const BOARD_EXPORT_MINIMUM_FRAMES = 2;

/**
 * The scale the export was asked for: 4x, the export dialog's largest.
 */
export const BOARD_EXPORT_REQUESTED_SCALE = 4;

/**
 * The scale the painter used, from what the page published, and whether it was lowered from the
 * 4x asked for: `imageSize` caps the longest side at 8,192 pixels, so a board wider than 2,048
 * units is painted smaller and its reading is not the 4x export. Null when the page published no
 * usable scale.
 */
export function exportScaleOf(
  published: unknown,
): { readonly scale: number; readonly scaledDown: boolean } | null {
  if (typeof published !== "object" || published === null) return null;
  const scale: unknown = Reflect.get(published, "scale");
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  return { scale, scaledDown: scale < BOARD_EXPORT_REQUESTED_SCALE };
}

/**
 * Every page frame's time and the index of the longest, from what the page published, so a long
 * frame is placed in the run (the first slice, a late one); null when it published none.
 */
export function exportFrameTimesOf(
  published: unknown,
): {
  readonly longestFrame: number;
  readonly frameTimes: readonly number[];
  readonly paintTimes: readonly number[];
} | null {
  if (typeof published !== "object" || published === null) return null;
  const times: unknown = Reflect.get(published, "frameTimes");
  const longest: unknown = Reflect.get(published, "longestFrame");
  if (!Array.isArray(times) || times.length > 10_000) return null;
  const frameTimes = times.filter((time): time is number =>
    typeof time === "number" && Number.isFinite(time)
  );
  if (frameTimes.length !== times.length) return null;
  if (typeof longest !== "number" || !Number.isInteger(longest)) return null;
  if (longest < 0 || longest >= frameTimes.length) return null;
  const paints: unknown = Reflect.get(published, "paintTimes");
  const paintTimes = Array.isArray(paints)
    ? paints.filter((time): time is number => typeof time === "number" && Number.isFinite(time))
    : [];
  return {
    longestFrame: longest,
    frameTimes,
    paintTimes: paintTimes.slice(0, frameTimes.length),
  };
}

/**
 * The export's verdict: its reading, and whether it painted every block, over at least two frames,
 * with its longest page frame within the budget. A budget the file does not hold never passes.
 * `published` is what the page published, whose `scale` the report carries with `scaledDown`.
 */
export function boardExportReport(
  budgets: unknown,
  reading: LinkExportReading,
  published?: unknown,
): Record<string, unknown> {
  const budget = budgetOf(budgets, BOARD_EXPORT_BUDGET);
  const passes = budget !== undefined &&
    reading.blocks >= BOARD_EXPORT_MINIMUM_BLOCKS &&
    reading.frames >= BOARD_EXPORT_MINIMUM_FRAMES &&
    reading.max <= budget.limit;
  return {
    reading,
    ...exportScaleOf(published),
    ...exportFrameTimesOf(published),
    budgets: [{
      id: BOARD_EXPORT_BUDGET,
      ...budget,
      reading: reading.max,
      passes,
    }],
  };
}

/**
 * The lines of a CPU profile's functions with the most self time, as `boardExportRun.ts --profile`
 * adds them to the report (#3484): one line each, milliseconds first. A profile that is no profile
 * gives no lines.
 */
export function profileLinesOf(profile: unknown): string[] {
  return selfTimes(profile).map((row) =>
    `${row.milliseconds.toFixed(1)} ms ${row.name}${row.where === "" ? "" : ` ${row.where}`}`
  );
}
