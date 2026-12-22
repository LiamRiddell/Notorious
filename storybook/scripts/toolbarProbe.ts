/**
 * @module
 * The context toolbar half of the performance probe (performanceProbe.ts), on the 10,000 block
 * board with one block selected (#177, #178): a second of middle button panning and of Ctrl wheel
 * zooming must draw the toolbar in React not once and keep the frame rate, and placing the
 * toolbar after someone else moves the selected block must cost under the canvas.toolbar-place
 * budget on average over 60 placements, again with no React draw, since a move changes nothing
 * the bar shows. Each reading counts only when the toolbar was shown before the pan and came back
 * after it, when the placements happened, and when the page counts React draws at all (the built
 * Storybook uses React DOM's profiling build for that, since production React never calls a
 * Profiler). Last a key typed opens an edit of the selected
 * sticky with the toolbar shown, and 30 more keys are timed against canvas.keystroke, with no
 * React draw of the toolbar while they are typed.
 */
import { delay } from "../../packages/common/module.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import {
  EDITOR_FOCUSED,
  KEYSTROKES,
  type KeystrokeStatistics,
  keystrokeStatistics,
  typeMeasured,
} from "./keystrokeProbe.ts";
import { recordFrames } from "./probeGestures.ts";
import { fallbackWhenTimedOut, type PlaywrightPage } from "./storybookPackages.ts";

/**
 * The story measured: the 10,000 block board with the context toolbar drawn.
 */
export const TOOLBAR_STORY = "board-contexttoolbar-lifecycle--largest-board";

/**
 * The budget placing the toolbar is held to.
 */
export const TOOLBAR_BUDGET = "canvas.toolbar-place";

/**
 * The budget a key typed with the toolbar shown is held to.
 */
export const KEYSTROKE_BUDGET = "canvas.keystroke";

/**
 * How many placements the reading averages.
 */
export const PLACEMENTS = 60;

/**
 * What the toolbar half measured.
 */
export interface ToolbarMeasurement {
  /**
   * Whether the page counts the toolbar's React draws at all: a build whose React calls no
   * Profiler (a production build) reads 0 draws whatever happens, and that proves nothing.
   */
  readonly rendersCounted: boolean;
  /**
   * React draws of the toolbar during the pan; 0 is the only passing count.
   */
  readonly rendersDuringPan: number;
  readonly pan: FrameStatistics | undefined;
  /**
   * React draws of the toolbar during a second of Ctrl wheel zooming; 0 is the only passing
   * count.
   */
  readonly rendersDuringZoom: number;
  readonly zoom: FrameStatistics | undefined;
  /**
   * Whether the toolbar showed before the pan and again after it.
   */
  readonly shownAround: boolean;
  /**
   * The mean and longest of the last PLACEMENTS placements, in milliseconds, and how many there
   * were.
   */
  readonly placementMs: number;
  readonly longestPlacementMs: number;
  readonly placements: number;
  /**
   * React draws of the toolbar while someone else moved the selected block PLACEMENTS times; 0
   * is the only passing count.
   */
  readonly rendersDuringMoves: number;
  /**
   * The keys typed into the selected sticky with the toolbar shown, and React draws of the
   * toolbar while they were typed (0 is the only passing count).
   */
  readonly typing: KeystrokeStatistics | undefined;
  readonly rendersWhileTyping: number;
  /**
   * Whether the toolbar showed just before the keys were typed and just after, so a reading
   * that does not count says why: the keys were timed without the bar shown.
   */
  readonly shownWhileTyping: {
    readonly before: boolean;
    readonly after: boolean;
  };
}

/**
 * A script for the page that answers whether the toolbar shows and how often React drew it.
 */
const TOOLBAR_NOW = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  return { shown: harness.toolbar().visible, renders: harness.toolbarRenders() };
})()`;

/**
 * A script for the page that is true once the toolbar shows.
 */
const TOOLBAR_SHOWN = "globalThis.notoriousStoryHarness?.toolbar().visible === true";

/**
 * A script for the page that has someone else move the selected block PLACEMENTS times, a frame
 * apart, and answers the toolbar's placement times and its React draws meanwhile.
 */
const REMOTE_MOVES = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  const id = harness?.selection()[0];
  const block = id === undefined ? undefined : harness.block(id);
  if (block === undefined) return null;
  const before = harness.toolbar().placements;
  const renders = harness.toolbarRenders();
  for (let move = 1; move <= ${PLACEMENTS}; move++) {
    harness.remote([{ command: "board.block.move", input: { id, x: block.x + (move % 2) * 4, y: block.y } }]);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }
  const state = harness.toolbar();
  return {
    placements: state.placements - before,
    times: state.recentPlacementsMs.slice(-${PLACEMENTS}),
    renders: harness.toolbarRenders() - renders,
  };
})()`;

/**
 * What a script answers about the toolbar now.
 */
export type ToolbarNow = { shown: boolean; renders: number } | null;

/**
 * Drags with the middle button round a small circle in the middle of the screen for a second.
 */
async function panSecond(
  page: PlaywrightPage,
  middle: { x: number; y: number },
): Promise<void> {
  await page.mouse.move(middle.x + 60, middle.y);
  await page.mouse.down({ button: "middle" });
  const started = performance.now();
  while (performance.now() - started < 1_000) {
    const angle = ((performance.now() - started) / 1_000) * Math.PI * 2;
    await page.mouse.move(
      middle.x + Math.cos(angle) * 60,
      middle.y + Math.sin(angle) * 60,
    );
    await delay(8);
  }
  await page.mouse.up({ button: "middle" });
}

/**
 * Turns the wheel with Ctrl held for a second: notches in, then as many out, one every 40 ms, so
 * the view ends near where it began.
 */
async function zoomSecond(
  page: PlaywrightPage,
  middle: { x: number; y: number },
): Promise<void> {
  await page.mouse.move(middle.x, middle.y);
  await page.keyboard.down("Control");
  for (let notch = 0; notch < 24; notch++) {
    await page.mouse.wheel(0, notch < 12 ? -120 : 120);
    await delay(40);
  }
  await page.keyboard.up("Control");
}

/**
 * The React draws of the toolbar between two readings, or Infinity when either is missing, so a
 * page without the harness never passes.
 */
export function drawsBetween(before: ToolbarNow, after: ToolbarNow): number {
  if (before === null || after === null) return Number.POSITIVE_INFINITY;
  const draws = after.renders - before.renders;
  return Number.isFinite(draws) && draws >= 0 ? draws : Number.POSITIVE_INFINITY;
}

/**
 * The React draws of the toolbar while keys were typed, or Infinity when the bar was not shown
 * both before and after them, so keys timed without the bar never pass.
 */
export function typingDraws(before: ToolbarNow, after: ToolbarNow): number {
  const shown = before?.shown === true && after?.shown === true;
  return shown ? drawsBetween(before, after) : Number.POSITIVE_INFINITY;
}

/**
 * The mean of some times, or Infinity for none, so nothing measured never passes.
 */
export function meanOf(times: readonly number[]): number {
  const usable = times.filter((time) => Number.isFinite(time) && time >= 0);
  if (usable.length === 0) return Number.POSITIVE_INFINITY;
  return usable.reduce((sum, time) => sum + time, 0) / usable.length;
}

/**
 * Records the frames of a gesture and the toolbar's React draws during it.
 */
async function drawsDuring(
  page: PlaywrightPage,
  gesture: () => Promise<void>,
): Promise<
  { frames: FrameStatistics | undefined; draws: number; before: ToolbarNow }
> {
  const before = await page.evaluate<ToolbarNow>(TOOLBAR_NOW);
  const frames = await recordFrames(page, gesture);
  const during = await page.evaluate<ToolbarNow>(TOOLBAR_NOW);
  // The toolbar comes back 150 ms after the gesture and any glide it set going: wait for it, so
  // what is measured next starts with it shown.
  const back = { timeout: 5_000, polling: "raf" } as const;
  await page.waitForFunction(TOOLBAR_SHOWN, undefined, back).catch((error: unknown) =>
    fallbackWhenTimedOut(error, undefined)
  );
  await delay(100);
  return { frames, draws: drawsBetween(before, during), before };
}

/**
 * Opens an edit of the selected sticky with a key typed, as type-to-edit does, and times
 * KEYSTROKES more keys with the toolbar shown; answers their statistics and the toolbar's React
 * draws while they were typed. Escape ends the edit.
 */
async function typeWithToolbar(
  page: PlaywrightPage,
): Promise<
  {
    typing: KeystrokeStatistics | undefined;
    draws: number;
    shown: ToolbarMeasurement["shownWhileTyping"];
  }
> {
  await page.keyboard.down("n");
  await page.keyboard.up("n");
  const focused = { timeout: 5_000, polling: "raf" } as const;
  await page.waitForFunction(EDITOR_FOCUSED, undefined, focused);
  // The edit's own opening may draw the bar once, and may bring the block into view first, which
  // hides the bar until the view settles: wait for it to show again. The keys after it may not
  // draw it.
  const back = { timeout: 5_000, polling: "raf" } as const;
  await page.waitForFunction(TOOLBAR_SHOWN, undefined, back).catch((error: unknown) =>
    fallbackWhenTimedOut(error, undefined)
  );
  await delay(300);
  const before = await page.evaluate<ToolbarNow>(TOOLBAR_NOW);
  const times = await typeMeasured(page);
  const after = await page.evaluate<ToolbarNow>(TOOLBAR_NOW);
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  return {
    typing: keystrokeStatistics(times),
    draws: typingDraws(before, after),
    shown: { before: before?.shown === true, after: after?.shown === true },
  };
}

/**
 * Measures the toolbar on the page, which shows TOOLBAR_STORY with its play finished: a block
 * selected and the toolbar shown.
 */
export async function measureToolbar(
  page: PlaywrightPage,
  viewport: { readonly width: number; readonly height: number },
): Promise<ToolbarMeasurement> {
  const middle = { x: viewport.width / 2, y: viewport.height / 2 };
  const pan = await drawsDuring(page, () => panSecond(page, middle));
  const after = await page.evaluate<ToolbarNow>(TOOLBAR_NOW);
  const zoom = await drawsDuring(page, () => zoomSecond(page, middle));
  type Moves = { placements: number; times: number[]; renders: number } | null;
  const moves = await page.evaluate<Moves>(REMOTE_MOVES);
  const times = moves?.times ?? [];
  const typed = await typeWithToolbar(page);
  return {
    // The story's play selected a block, so the bar was drawn at least once by now: a count
    // still at 0 is a build that never counts (production React calls no Profiler).
    rendersCounted: (pan.before?.renders ?? 0) >= 1,
    rendersDuringPan: pan.draws,
    pan: pan.frames,
    rendersDuringZoom: zoom.draws,
    zoom: zoom.frames,
    shownAround: pan.before?.shown === true && after?.shown === true,
    placementMs: meanOf(times),
    longestPlacementMs: times.length === 0 ? Number.POSITIVE_INFINITY : Math.max(...times),
    placements: moves?.placements ?? 0,
    rendersDuringMoves: moves?.renders ?? Number.POSITIVE_INFINITY,
    typing: typed.typing,
    rendersWhileTyping: typed.draws,
    shownWhileTyping: typed.shown,
  };
}

/**
 * The keystroke reading with the toolbar shown, beside canvas.keystroke: it passes only when most
 * keys were measured, the toolbar was not drawn in React while they were typed, and the 95th
 * percentile key is inside the budget.
 */
export function keystrokeReport(
  budgets: unknown,
  measured: Pick<
    ToolbarMeasurement,
    "typing" | "rendersWhileTyping" | "rendersCounted"
  >,
): Record<string, unknown> | null {
  const budget = budgetOf(budgets, KEYSTROKE_BUDGET);
  if (budget === undefined) return null;
  const typing = measured.typing;
  const enough = (typing?.keystrokes ?? 0) >= Math.ceil(KEYSTROKES * 0.8);
  const reading = enough ? typing?.p95Ms ?? Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY;
  const inside = Number.isFinite(reading) &&
    (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
  return {
    id: KEYSTROKE_BUDGET,
    ...budget,
    reading,
    passes: inside && measured.rendersCounted &&
      measured.rendersWhileTyping === 0,
  };
}

/**
 * The toolbar half's report: the readings and the budgets beside them. The placement budget
 * passes only when the pan, the zoom and the moves drew the toolbar in React not once, the
 * toolbar was there before and after the pan, at least PLACEMENTS placements were timed, and
 * their mean is inside the budget; the keystroke budget as `keystrokeReport` says.
 */
export function toolbarReport(
  budgets: unknown,
  measured: ToolbarMeasurement,
): Record<string, unknown> {
  const budget = budgetOf(budgets, TOOLBAR_BUDGET);
  const quiet = measured.rendersCounted && measured.rendersDuringPan === 0 &&
    measured.rendersDuringZoom === 0 && measured.rendersDuringMoves === 0;
  const counted = measured.shownAround && measured.placements >= PLACEMENTS &&
    quiet;
  const passes = budget !== undefined && counted &&
    Number.isFinite(measured.placementMs) &&
    (budget.kind === "max"
      ? measured.placementMs <= budget.limit
      : measured.placementMs >= budget.limit);
  const reading = measured.placementMs;
  return {
    ...measured,
    budget: budget === undefined ? null : { id: TOOLBAR_BUDGET, ...budget, reading, passes },
    keystroke: keystrokeReport(budgets, measured),
  };
}
