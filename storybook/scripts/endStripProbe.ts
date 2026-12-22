/**
 * @module
 * The canvas end strip half of the performance probe (agent chat step 3, performanceProbe.ts), on
 * the story of the app's own dock around the 10,000 block board at 50% (`App/End strip/Over the
 * 10,000 block board`, storybook/harness/endStripStory.tsx), which publishes the strip's control:
 *
 * - The board is panned with a middle button drag with the strip closed, against
 *   `canvas.pan-zoom.fps`.
 * - Then it is panned for PAN_MS while the strip is docked at DOCK_AT_MS and undocked at
 *   UNDOCK_AT_MS, both animated. The lowest frame rate over any second is held to `chat.dock.fps`
 *   (the display's frame rate, never below 60), and the renderer's resizes for each of the two are
 *   counted and held to `chat.dock.renderer-resizes` (exactly 1 each).
 * - Then the strip is docked in one frame and the board panned with it open, against
 *   `canvas.pan-zoom.fps` again.
 * - The context toolbar's placement is read on the largest board with the strip closed and with it
 *   open (toolbarProbe.ts), against `canvas.toolbar-place`.
 *
 * A run counts only when the board held 10,000 blocks, the strip was docked and undocked, each
 * resized the renderer at least once, and every pan moved the camera and read frames.
 */
import { delay } from "../../packages/common/module.ts";
import { budgetOf } from "./frameStatistics.ts";
import {
  measuredPan,
  type PanelCamera,
  panelCameraOf,
  panMovedCamera,
  type PanReading,
  READ_PANEL_BLOCKS,
  READ_PANEL_CAMERA,
} from "./panelProbe.ts";
import { recordFrames } from "./probeGestures.ts";
import type { ToolbarMeasurement } from "./toolbarProbe.ts";
import { PLACEMENTS } from "./toolbarProbe.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The story measured.
 */
export const DOCK_STORY = "app-end-strip--over-the-board";

/**
 * The story the toolbar's placement is read on with the strip held.
 */
export const TOOLBAR_OPEN_STORY = "app-end-strip--toolbar-with-the-strip-held";

/**
 * The story the toolbar's placement is read on in the same dock with no strip held.
 */
export const TOOLBAR_DOCK_STORY = "app-end-strip--toolbar-in-the-dock";

/**
 * The budget the pan while the strip moves is held to.
 */
export const DOCK_FPS_BUDGET = "chat.dock.fps";

/**
 * The budget the renderer's resizes for one dock and one undock are held to.
 */
export const DOCK_RESIZES_BUDGET = "chat.dock.renderer-resizes";

/**
 * The budget the pan with the strip closed and held is held to.
 */
export const PAN_BUDGET = "canvas.pan-zoom.fps";

/**
 * The budget the toolbar's placement is held to.
 */
export const PLACE_BUDGET = "canvas.toolbar-place";

/**
 * How many blocks the board must hold for a run to count.
 */
export const DOCK_LEAST_BLOCKS = 10_000;

/**
 * How long the board pans while the strip moves, in milliseconds.
 */
export const PAN_MS = 5_000;

/**
 * When, from the start of that pan, the strip is docked.
 */
export const DOCK_AT_MS = 700;

/**
 * When, from the start of that pan, the strip is undocked.
 */
export const UNDOCK_AT_MS = 2_900;

/**
 * How long the board pans with the strip closed and with it open, in milliseconds.
 */
export const STILL_PAN_MS = 3_000;

/**
 * The strip's width in the probe, in pixels.
 */
export const DOCK_WIDTH = 400;

/**
 * The middle of the circle the pan draws: inside the card with the strip closed and held.
 */
const CENTER = Object.freeze({ x: 430, y: 400 });

/**
 * True once the board is drawn and the story's control is published.
 */
export const DOCK_READY = `document.querySelector("[data-harness-ready='true']") !== null &&
  globalThis.notoriousEndStrip !== undefined`;

/**
 * What the strip's control answers, for a script.
 */
const control = (call: string) =>
  `(() => {
  const control = globalThis.notoriousEndStrip;
  return control === undefined ? null : control.${call};
})()`;

/**
 * A script that docks the strip with its motion.
 */
export const DOCK_ANIMATED = control(`dock(${DOCK_WIDTH}, true)`);

/**
 * A script that docks the strip in one frame.
 */
export const DOCK_AT_ONCE = control(`dock(${DOCK_WIDTH}, false)`);

/**
 * A script that undocks the strip with its motion.
 */
export const UNDOCK_ANIMATED = control("undock(true)");

/**
 * A script that answers how many times the renderer has been resized.
 */
export const READ_RESIZES = control("resizes()");

/**
 * A script that answers the width the layout holds.
 */
export const READ_HELD = control("held()");

/**
 * What the dock half measured.
 */
export interface DockMeasurement {
  readonly blocks: number;
  readonly closed: PanReading;
  readonly moving: PanReading;
  /**
   * The renderer's resizes between the dock being asked and the undock being asked, and from the
   * undock being asked to the end of the settling: null when a read failed.
   */
  readonly dockResizes: number | null;
  readonly undockResizes: number | null;
  /**
   * The width the layout held when the moving pan ended and settled: 0 when undocked.
   */
  readonly heldAfter: number | null;
  readonly open: PanReading;
  readonly heldOpen: number | null;
  /**
   * The strip docked and undocked with the pointer idle, so nothing but the glide moves the camera
   * (a continuous middle drag stops a glide at its first frame): the frames while it runs, the
   * camera before, once docked and after, and the renderer's resizes for each.
   */
  readonly idle: {
    readonly frames: PanReading["frames"];
    readonly before: PanelCamera | null;
    readonly docked: PanelCamera | null;
    readonly after: PanelCamera | null;
    readonly dockResizes: number | null;
    readonly undockResizes: number | null;
  };
}

/**
 * A finite whole number read back from the page, or null.
 */
export function wholeOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : null;
}

/**
 * Waits until the layout holds `width`, or `timeoutMs` pass, and answers the last width read.
 */
async function waitForHeld(
  page: PlaywrightPage,
  width: number,
  timeoutMs: number,
): Promise<number | null> {
  const started = performance.now();
  let held = wholeOf(await page.evaluate<unknown>(READ_HELD));
  while (held !== width && performance.now() - started < timeoutMs) {
    await delay(50);
    held = wholeOf(await page.evaluate<unknown>(READ_HELD));
  }
  return held;
}

/**
 * The strip docked and undocked with the pointer idle: the glide is the only thing moving the camera.
 */
async function measureIdle(page: PlaywrightPage): Promise<DockMeasurement["idle"]> {
  // The camera before, the renderer's resizes at each step, and the camera once docked.
  const idleBefore = panelCameraOf(await page.evaluate<unknown>(READ_PANEL_CAMERA));
  const marks: (number | null)[] = [];
  let idleDocked: PanelCamera | null = null;
  const idleFrames = await recordFrames(page, async () => {
    marks.push(wholeOf(await page.evaluate<unknown>(READ_RESIZES)));
    await page.evaluate<unknown>(DOCK_ANIMATED);
    await delay(1_500);
    idleDocked = panelCameraOf(await page.evaluate<unknown>(READ_PANEL_CAMERA));
    marks.push(wholeOf(await page.evaluate<unknown>(READ_RESIZES)));
    await page.evaluate<unknown>(UNDOCK_ANIMATED);
    await delay(1_500);
    marks.push(wholeOf(await page.evaluate<unknown>(READ_RESIZES)));
  });
  const idleAfter = panelCameraOf(await page.evaluate<unknown>(READ_PANEL_CAMERA));
  const [m0, m1, m2] = marks;
  const gap = (from: number | null | undefined, to: number | null | undefined) =>
    from === null || from === undefined || to === null || to === undefined ? null : to - from;
  return {
    frames: idleFrames,
    before: idleBefore,
    docked: idleDocked,
    after: idleAfter,
    dockResizes: gap(m0, m1),
    undockResizes: gap(m1, m2),
  };
}

/**
 * Runs the dock half on a page that shows DOCK_STORY.
 */
export async function measureDock(page: PlaywrightPage): Promise<DockMeasurement> {
  // The board is drawn and the story's control is published before anything is measured.
  await page.waitForFunction(DOCK_READY, undefined, { timeout: 30_000, polling: "raf" });
  const counted = await page.evaluate<unknown>(READ_PANEL_BLOCKS);
  const blocks = typeof counted === "number" && Number.isFinite(counted) ? counted : 0;
  const idle = await measureIdle(page);
  // First the board panned with the strip closed.
  const closed = await measuredPan(page, STILL_PAN_MS, () => Promise.resolve(), CENTER);
  // Then panned while the strip is docked and undocked, the renderer's resizes read at each ask.
  let before: number | null = null;
  let atUndock: number | null = null;
  let docked = false;
  let undocked = false;
  const moving = await measuredPan(page, PAN_MS, async (elapsed) => {
    if (!docked && elapsed >= DOCK_AT_MS) {
      docked = true;
      before = wholeOf(await page.evaluate<unknown>(READ_RESIZES));
      await page.evaluate<unknown>(DOCK_ANIMATED);
    }
    if (docked && !undocked && elapsed >= UNDOCK_AT_MS) {
      undocked = true;
      atUndock = wholeOf(await page.evaluate<unknown>(READ_RESIZES));
      await page.evaluate<unknown>(UNDOCK_ANIMATED);
    }
  }, CENTER);
  const heldAfter = await waitForHeld(page, 0, 3_000);
  await delay(600);
  // Last the strip is held and the board panned with it open.
  const end = wholeOf(await page.evaluate<unknown>(READ_RESIZES));
  await page.evaluate<unknown>(DOCK_AT_ONCE);
  const heldOpen = await waitForHeld(page, DOCK_WIDTH, 3_000);
  await delay(600);
  const open = await measuredPan(page, STILL_PAN_MS, () => Promise.resolve(), CENTER);
  return {
    blocks,
    closed,
    moving,
    dockResizes: before === null || atUndock === null ? null : atUndock - before,
    undockResizes: atUndock === null || end === null ? null : end - atUndock,
    heldAfter,
    open,
    heldOpen,
    idle,
  };
}

/**
 * Whether a run measured what it says: the board held DOCK_LEAST_BLOCKS blocks, both a dock and an
 * undock happened and resized the renderer, the strip was given back and then held, and every pan
 * moved the camera and read frames.
 */
export function dockRunCounts(run: DockMeasurement): boolean {
  const pans = [run.closed, run.moving, run.open];
  const { idle } = run;
  // The idle pass counts only when the glide moved the camera (the zoom changed once docked) and
  // each way resized the renderer once.
  const glided = idle.before !== null && idle.docked !== null &&
    idle.docked.zoom !== idle.before.zoom && idle.frames !== undefined;
  const idleOnce = idle.dockResizes === 1 && idle.undockResizes === 1;
  return glided && idleOnce && run.blocks >= DOCK_LEAST_BLOCKS && run.dockResizes !== null &&
    run.dockResizes >= 1 &&
    run.undockResizes !== null && run.undockResizes >= 1 && run.heldAfter === 0 &&
    run.heldOpen === DOCK_WIDTH &&
    pans.every((pan) => panMovedCamera(pan) && pan.frames !== undefined);
}

/**
 * One row of the report: a budget, the case it was read in, the reading and whether it passes.
 */
export function row(
  budgets: unknown,
  id: string,
  label: string,
  reading: number | null,
  counts: boolean,
): Record<string, unknown> {
  const budget = budgetOf(budgets, id);
  const finite = reading !== null && Number.isFinite(reading);
  const passes = counts && budget !== undefined && finite &&
    (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
  return { id, case: label, ...budget, reading: finite ? reading : null, passes };
}

/**
 * The toolbar's placement of one run, counted only as toolbarProbe counts it.
 */
export function placement(
  measured: ToolbarMeasurement | null,
): { ms: number | null; counts: boolean } {
  if (measured === null) return { ms: null, counts: false };
  const quiet = measured.rendersCounted && measured.rendersDuringPan === 0 &&
    measured.rendersDuringZoom === 0 && measured.rendersDuringMoves === 0;
  return {
    ms: measured.placementMs,
    counts: measured.shownAround && measured.placements >= PLACEMENTS && quiet,
  };
}

/**
 * The dock half's report: each reading against its budget, with the case it was read in.
 */
export function dockReport(
  budgets: unknown,
  run: DockMeasurement,
  toolbarClosed: ToolbarMeasurement | null,
  toolbarOpen: ToolbarMeasurement | null,
  toolbarDock: ToolbarMeasurement | null,
): Record<string, unknown> {
  // A run that does not count fails every reading, whatever it read.
  const counts = dockRunCounts(run);
  const resizes = run.dockResizes === null || run.undockResizes === null
    ? null
    : Math.max(run.dockResizes, run.undockResizes);
  const closedPlace = placement(toolbarClosed);
  const openPlace = placement(toolbarOpen);
  const dockPlace = placement(toolbarDock);
  return {
    story: DOCK_STORY,
    blocks: run.blocks,
    counts,
    dockResizes: run.dockResizes,
    undockResizes: run.undockResizes,
    idle: run.idle,
    closed: run.closed.frames ?? null,
    moving: run.moving.frames ?? null,
    open: run.open.frames ?? null,
    budgets: [
      row(budgets, DOCK_RESIZES_BUDGET, "dock and undock, the larger", resizes, counts),
      row(
        budgets,
        DOCK_FPS_BUDGET,
        "pan during dock and undock",
        run.moving.frames?.lowestFps ?? null,
        counts,
      ),
      row(
        budgets,
        DOCK_FPS_BUDGET,
        "pointer idle, the glide alone",
        run.idle.frames?.lowestFps ?? null,
        counts,
      ),
      row(budgets, PAN_BUDGET, "pan, strip closed", run.closed.frames?.lowestFps ?? null, counts),
      row(budgets, PAN_BUDGET, "pan, strip open", run.open.frames?.lowestFps ?? null, counts),
      row(budgets, PLACE_BUDGET, "toolbar place, strip closed", closedPlace.ms, closedPlace.counts),
      row(
        budgets,
        PLACE_BUDGET,
        "toolbar place, in the dock, strip closed",
        dockPlace.ms,
        dockPlace.counts,
      ),
      row(budgets, PLACE_BUDGET, "toolbar place, strip open", openPlace.ms, openPlace.counts),
    ],
  };
}
