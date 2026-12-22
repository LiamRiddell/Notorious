/**
 * @module
 * Readings the probe takes beside a board's pan and zoom: the theme switch's, against its budget,
 * and the warm zoom (#2834). The warm zoom is the same gesture once more on the same open board,
 * read beside the first. The first zoom of a fresh browser pays for GPU raster pipelines the
 * browser has not built yet (a first frame of 118 to 132 ms on the stickies board, and runs whose
 * 95th percentile frame is 8 ms or 35 ms with nothing changed between them), which a person's app,
 * with its caches kept on disk, very likely does not pay after its first launch. The budget reads
 * the cold zoom; the warm one is a reading beside it, and which the budget reads is the owner's
 * (open question 41).
 */
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import { PROBE_BLOCKS } from "./performanceProbe/probeSetup.ts";
import { recordFrames } from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The budget a theme switch on the styled board is held to: its lowest frame rate (#130).
 */
export const THEME_BUDGET = "canvas.theme-switch.fps";

/**
 * The theme switch's reading on the styled board against its budget: its lowest frame rate
 * while every block's colors are drawn again, on a board of the probe's size.
 */
export function themeReport(
  budgets: unknown,
  run: { readonly blocks: number; readonly theme?: FrameStatistics | undefined },
): Record<string, unknown> {
  const budget = budgetOf(budgets, THEME_BUDGET);
  const lowestFps = run.theme?.lowestFps ?? 0;
  const passes = budget !== undefined && run.blocks >= PROBE_BLOCKS &&
    (budget.kind === "min" ? lowestFps >= budget.limit : lowestFps <= budget.limit);
  return {
    ...run.theme,
    budget: budget === undefined ? null : { id: THEME_BUDGET, ...budget, passes },
  };
}

/**
 * The frames of `zoom` run once more on the open board, as the warm reading beside the cold one.
 */
export function warmZoom(
  page: PlaywrightPage,
  zoom: (page: PlaywrightPage) => Promise<void>,
): Promise<FrameStatistics | undefined> {
  return recordFrames(page, () => zoom(page));
}
