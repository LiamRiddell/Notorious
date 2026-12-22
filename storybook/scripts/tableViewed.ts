/**
 * @module
 * The probe's table of 1,000 rows on the 10,000 block board, in view while the board pans and
 * zooms (#1410).
 */
import { delay } from "../../packages/common/module.ts";
import {
  GESTURE_MS,
  type GestureMeasurement,
  measure,
  panGesture,
  zoomGesture,
} from "./gestureMeasure.ts";
import { showBlockScript } from "./probeGestures.ts";
import { type RateReading, withSetup } from "./refreshRate.ts";
import { PROBE_TABLE, PROBE_VIEW_CALLS, tableViewScript } from "./tableProbe.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The table viewed while the board pans: its pan and zoom, and the setup they were taken in.
 */
export interface ViewedGestures {
  readonly pan: GestureMeasurement;
  readonly zoom: GestureMeasurement;
  readonly rate: RateReading;
}

/**
 * The probe's table of 1,000 rows on the 10,000 block board in view at 100% (#1410): panned while
 * an agent sorts, filters and groups it, a change every quarter of the gesture, then zoomed, each
 * against canvas.pan-zoom.fps.
 */
export async function measureTableViewed(
  page: PlaywrightPage,
): Promise<ViewedGestures> {
  await page.evaluate<boolean>(showBlockScript(PROBE_TABLE, 1));
  await delay(600);
  const viewed = async () => {
    for (let index = 0; index < PROBE_VIEW_CALLS.length; index++) {
      await delay(GESTURE_MS / (PROBE_VIEW_CALLS.length + 1));
      await page.evaluate<boolean>(tableViewScript(index));
    }
  };
  const { result, rate } = await withSetup(page, async () => {
    const pan = await measure(page, async () => {
      await Promise.all([panGesture(page), viewed()]);
    });
    return { pan, zoom: await measure(page, () => zoomGesture(page)) };
  });
  return { ...result, rate };
}
