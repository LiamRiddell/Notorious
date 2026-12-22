/**
 * @module
 * The navigation panel half of the performance probe (performanceProbe.ts, ADR-0462), on the story
 * of the app's own dock around the 10,000 block board at 50% (`App/Navigation panel/Over the
 * 10,000 block board`, storybook/harness/navigationPanelStory.tsx):
 *
 * - The board is panned with a middle button drag for PAN_MS while the panel is opened, closed and
 *   opened again at TOGGLE_AT_MS, the same store call Ctrl+Shift+B makes. The lowest frame rate
 *   over any second is held to `canvas.pan-zoom.nav-panel.fps` (the display's frame rate, never
 *   below 60). The slide moves the panel by transform alone and the layout changes once per toggle,
 *   so the board's card must change width at most once per toggle (CardWatch).
 * - Then the board is panned for DOCKED_MS with the panel docked, its card 272 pixels narrower,
 *   against `canvas.pan-zoom.fps`.
 *
 * A run counts only when the board held 10,000 blocks, every toggle was answered, the panel slid
 * (the dock was seen opening or closing), it ended docked and both pans moved the camera.
 */
import { delay } from "../../packages/common/module.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import { recordFrames } from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The story measured.
 */
export const PANEL_STORY = "app-navigation-panel--over-the-board";

/**
 * The budget the pan during the slide is held to.
 */
export const PANEL_BUDGET = "canvas.pan-zoom.nav-panel.fps";

/**
 * The budget the pan with the panel docked is held to.
 */
export const DOCKED_BUDGET = "canvas.pan-zoom.fps";

/**
 * How many blocks the board must hold for a run to count.
 */
export const PANEL_LEAST_BLOCKS = 10_000;

/**
 * How long the board pans while the panel moves, in milliseconds.
 */
export const PAN_MS = 4_000;

/**
 * When, from the start of that pan, the panel is toggled: open, closed, then open again.
 */
export const TOGGLE_AT_MS: readonly number[] = Object.freeze([700, 1_700, 2_700]);

/**
 * How long the board pans with the panel docked, in milliseconds.
 */
export const DOCKED_MS = 3_000;

/**
 * The middle of the circle the pan draws, on the screen of 1280 by 800: inside the board's card
 * with the panel docked (its card starts at 280) and without it.
 */
const PAN_CENTER = Object.freeze({ x: 780, y: 400 });

/**
 * The radius of the circle the pan draws.
 */
const PAN_RADIUS = 150;

/**
 * True once the board is drawn, the panel is closed and the story's control is published.
 */
export const PANEL_READY = `document.querySelector("[data-harness-ready='true']") !== null &&
  document.querySelector(".nui-dock[data-phase='closed']") !== null &&
  globalThis.notoriousNavigationPanel !== undefined`;

/**
 * A script that answers how many blocks the board holds.
 */
export const READ_PANEL_BLOCKS =
  `Number(document.querySelector("[data-harness-ready]")?.getAttribute("data-block-count") ?? 0)`;

/**
 * A script that toggles the panel and answers whether it is open now, or null without the control.
 */
export const TOGGLE_PANEL = `(() => {
  const control = globalThis.notoriousNavigationPanel;
  return control === undefined ? null : control.toggle();
})()`;

/**
 * A script that answers the dock's phase: closed, opening, open or closing.
 */
export const READ_PHASE = `document.querySelector(".nui-dock")?.getAttribute("data-phase") ?? null`;

/**
 * A script that starts counting, every frame, how often the board's card changes width and in how
 * many frames the dock was sliding, and answers whether it found the card.
 */
export const WATCH_CARD = `(() => {
  const card = () => document.querySelector(".nui-workspace[data-surface='board'] > .nui-lifted");
  const first = card();
  const state = {
    running: true,
    width: first === null ? 0 : first.getBoundingClientRect().width,
    changes: 0,
    slideFrames: 0,
  };
  globalThis.notoriousCardWatch = state;
  const step = () => {
    if (!state.running) return;
    const now = card();
    const width = now === null ? 0 : now.getBoundingClientRect().width;
    if (width !== state.width) state.changes++;
    state.width = width;
    const phase = document.querySelector(".nui-dock")?.getAttribute("data-phase");
    if (phase === "opening" || phase === "closing") state.slideFrames++;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return first !== null;
})()`;

/**
 * A script that stops the count and answers it, or null when nothing was counting.
 */
export const READ_CARD_WATCH = `(() => {
  const state = globalThis.notoriousCardWatch;
  if (state === undefined) return null;
  state.running = false;
  globalThis.notoriousCardWatch = undefined;
  return { changes: state.changes, slideFrames: state.slideFrames };
})()`;

/**
 * The board's camera as the page reports it.
 */
export interface PanelCamera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * A script that answers the harness's camera, or null.
 */
export const READ_PANEL_CAMERA = "globalThis.notoriousStoryHarness?.camera() ?? null";

/**
 * What one pan measured.
 */
export interface PanReading {
  readonly frames: FrameStatistics | undefined;
  readonly before: PanelCamera | null;
  readonly after: PanelCamera | null;
}

/**
 * What the card watch counted.
 */
export interface CardWatchReading {
  /**
   * How many times the board's card changed width.
   */
  readonly changes: number;
  /**
   * In how many frames the dock was opening or closing.
   */
  readonly slideFrames: number;
}

/**
 * What the panel half measured.
 */
export interface PanelMeasurement {
  readonly blocks: number;
  /**
   * What each toggle answered: whether the panel was open after it, or null.
   */
  readonly toggles: readonly (boolean | null)[];
  readonly sliding: PanReading;
  readonly watch: CardWatchReading | null;
  /**
   * The dock's phase when the sliding pan and the slide's end were over.
   */
  readonly endPhase: string | null;
  readonly docked: PanReading;
}

/**
 * A finite number read from `value` under `name`, or 0.
 */
function numberIn(value: unknown, name: string): number {
  const read = typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
  return typeof read === "number" && Number.isFinite(read) ? read : 0;
}

/**
 * The card watch read back from the page, or null when the page answered nothing usable. Counts
 * are whole and never negative.
 */
export function cardWatchOf(value: unknown): CardWatchReading | null {
  if (typeof value !== "object" || value === null) return null;
  const whole = (name: string) => Math.max(0, Math.floor(numberIn(value, name)));
  return { changes: whole("changes"), slideFrames: whole("slideFrames") };
}

/**
 * A camera read back from the page, or null when it is not three finite numbers.
 */
export function panelCameraOf(value: unknown): PanelCamera | null {
  if (typeof value !== "object" || value === null) return null;
  const names = ["x", "y", "zoom"] as const;
  const read = names.map((name) => Reflect.get(value, name));
  if (!read.every((one) => typeof one === "number" && Number.isFinite(one))) return null;
  return { x: numberIn(value, "x"), y: numberIn(value, "y"), zoom: numberIn(value, "zoom") };
}

/**
 * Whether a pan moved the camera's position.
 */
export function panMovedCamera(reading: PanReading): boolean {
  const { before, after } = reading;
  if (before === null || after === null) return false;
  return before.x !== after.x || before.y !== after.y;
}

/**
 * Drags with the middle button round a circle for `ms`, calling `each` with the milliseconds since
 * the drag started before every move, so a caller can act at set times.
 */
async function panFor(
  page: PlaywrightPage,
  ms: number,
  each: (elapsed: number) => Promise<void>,
  center: { readonly x: number; readonly y: number },
): Promise<void> {
  await page.mouse.move(center.x + PAN_RADIUS, center.y);
  await page.mouse.down({ button: "middle" });
  const started = performance.now();
  try {
    while (performance.now() - started < ms) {
      const elapsed = performance.now() - started;
      await each(elapsed);
      const angle = (elapsed / 1_000) * Math.PI * 2;
      await page.mouse.move(
        center.x + Math.cos(angle) * PAN_RADIUS,
        center.y + Math.sin(angle) * PAN_RADIUS,
      );
      await delay(8);
    }
  } finally {
    await page.mouse.up({ button: "middle" });
  }
}

/**
 * Pans for `ms` and reads the frames and the camera before and after.
 */
export async function measuredPan(
  page: PlaywrightPage,
  ms: number,
  each: (elapsed: number) => Promise<void>,
  center: { readonly x: number; readonly y: number } = PAN_CENTER,
): Promise<PanReading> {
  const before = panelCameraOf(await page.evaluate<unknown>(READ_PANEL_CAMERA));
  const frames = await recordFrames(page, () => panFor(page, ms, each, center));
  const after = panelCameraOf(await page.evaluate<unknown>(READ_PANEL_CAMERA));
  return { frames, before, after };
}

/**
 * Waits until the dock's phase is `phase`, or `timeoutMs` pass, and answers the last phase read.
 */
async function waitForPhase(
  page: PlaywrightPage,
  phase: string,
  timeoutMs: number,
): Promise<string | null> {
  const started = performance.now();
  let read = await page.evaluate<string | null>(READ_PHASE);
  while (read !== phase && performance.now() - started < timeoutMs) {
    await delay(50);
    read = await page.evaluate<string | null>(READ_PHASE);
  }
  return read;
}

/**
 * Runs the panel half on a page that shows PANEL_STORY.
 */
export async function measurePanel(page: PlaywrightPage): Promise<PanelMeasurement> {
  await page.waitForFunction(PANEL_READY, undefined, { timeout: 30_000, polling: "raf" });
  const counted = await page.evaluate<unknown>(READ_PANEL_BLOCKS);
  const blocks = typeof counted === "number" && Number.isFinite(counted) ? counted : 0;
  const toggles: (boolean | null)[] = [];
  await page.evaluate<boolean>(WATCH_CARD);
  const sliding = await measuredPan(page, PAN_MS, async (elapsed) => {
    const due = TOGGLE_AT_MS[toggles.length];
    if (due !== undefined && elapsed >= due) {
      toggles.push(await page.evaluate<boolean | null>(TOGGLE_PANEL));
    }
  });
  const endPhase = await waitForPhase(page, "open", 2_000);
  const watch = cardWatchOf(await page.evaluate<unknown>(READ_CARD_WATCH));
  const docked = await measuredPan(page, DOCKED_MS, () => Promise.resolve());
  return { blocks, toggles, sliding, watch, endPhase, docked };
}

/**
 * Whether a run measured what it says: the board held PANEL_LEAST_BLOCKS blocks, every toggle was
 * made and answered (open, closed, open), the dock was seen sliding, it ended open, both pans
 * moved the camera and read frames, and the board's card changed width at most once per toggle
 * (the layout commits once, never every frame of the slide).
 */
export function panelRunCounts(run: PanelMeasurement): boolean {
  const expected = [true, false, true];
  const toggled = run.toggles.length === TOGGLE_AT_MS.length &&
    run.toggles.every((open, at) => open === expected[at]);
  const watch = run.watch;
  return run.blocks >= PANEL_LEAST_BLOCKS && toggled && watch !== null &&
    watch.slideFrames > 0 && watch.changes >= 1 && watch.changes <= TOGGLE_AT_MS.length &&
    run.endPhase === "open" && panMovedCamera(run.sliding) && panMovedCamera(run.docked) &&
    run.sliding.frames !== undefined && run.docked.frames !== undefined;
}

/**
 * The panel half's report: the pan while the panel slides against `canvas.pan-zoom.nav-panel.fps`
 * and the pan with it docked against `canvas.pan-zoom.fps`. A reading passes only when the run
 * counts (panelRunCounts) and it is within its budget.
 */
export function panelReport(budgets: unknown, run: PanelMeasurement): Record<string, unknown> {
  const readings: [string, number][] = [
    [PANEL_BUDGET, run.sliding.frames?.lowestFps ?? 0],
    [DOCKED_BUDGET, run.docked.frames?.lowestFps ?? 0],
  ];
  const valid = panelRunCounts(run);
  return {
    story: PANEL_STORY,
    blocks: run.blocks,
    toggles: run.toggles,
    sliding: run.sliding.frames ?? null,
    docked: run.docked.frames ?? null,
    cardWidthChanges: run.watch?.changes ?? null,
    slideFrames: run.watch?.slideFrames ?? null,
    counts: valid,
    budgets: readings.map(([id, reading]) => {
      const budget = budgetOf(budgets, id);
      const passes = valid && budget !== undefined && Number.isFinite(reading) &&
        (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
      return { id, ...budget, reading: Number.isFinite(reading) ? reading : null, passes };
    }),
  };
}
