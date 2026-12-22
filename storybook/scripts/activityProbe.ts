/**
 * @module
 * The Activity log half of the performance probe (performanceProbe.ts, #1446), on the story of
 * the 10,000 entry log open over the 10,000 block board at 50% (`Board/Record panel/Activity
 * over the 10,000 block board`):
 *
 * - Fifteen writers each add an entry every frame, the log published as the app's feed reads it
 *   again after a burst, while the wheel scrolls the log up and down for SCROLL_MS: the lowest
 *   frame rate over any second is held to `panel.activity-scroll.fps` (the display's frame rate,
 *   never below 60, docs/architecture/core.md). The run counts only when the log held 10,000
 *   rows, the writers' entries were drawn, the log really scrolled and it never drew more than
 *   MOST_DRAWN rows at once.
 * - A note on the board is then edited while the writers go on, the panel open, and keys typed
 *   into it are held to `canvas.keystroke` (16 ms).
 */
import { delay } from "../../packages/common/module.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import {
  doubleClickAt,
  EDITOR_FOCUSED,
  type KeystrokeStatistics,
  keystrokeStatistics,
  typeMeasured,
} from "./keystrokeProbe.ts";
import {
  blockPointScript,
  nearestBlockScript,
  type PagePoint,
  recordFrames,
} from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The story measured.
 */
export const ACTIVITY_STORY = "board-record-panel--activity-over-board";

/**
 * The budget the scroll is held to.
 */
export const ACTIVITY_BUDGET = "panel.activity-scroll.fps";

/**
 * How many rows the log must hold for a run to count: the 10,000 entries the target names.
 */
export const LEAST_ROWS = 10_000;

/**
 * The most rows the log may draw at once for a run to count: a screenful and the rows past each
 * edge, with room. A log that drew every row would draw 10,000.
 */
export const MOST_DRAWN = 100;

/**
 * How many writers add entries.
 */
export const ACTIVITY_WRITERS = 15;

/**
 * How long the wheel scrolls the log, in milliseconds.
 */
export const SCROLL_MS = 3_000;

/**
 * True once the board is drawn and the log has rows.
 */
export const LOG_READY = `document.querySelector("[data-harness-ready='true']") !== null &&
  document.querySelector("[data-virtual-rows='activity'] [role='listitem']") !== null`;

/**
 * A script that answers the middle of the log's scrolling body on the page, or null.
 */
export const LOG_MIDDLE = `(() => {
  const body = document.querySelector("[data-virtual-rows='activity']")?.closest(".nui-side-panel__body");
  if (body === null || body === undefined) return null;
  const box = body.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
})()`;

/**
 * A script that answers what the story's feed and the log hold now.
 */
export const READ_LOG = `(() => {
  const feed = globalThis.notoriousActivity;
  const holder = document.querySelector("[data-virtual-rows='activity']");
  return {
    added: feed?.added ?? 0,
    published: feed?.published ?? 0,
    rows: Number(holder?.getAttribute("data-rows") ?? 0),
  };
})()`;

/**
 * A script that starts counting, every frame, the most rows the log draws and how far its body
 * has scrolled in all, and answers whether it found the log.
 */
export const WATCH_LOG = `(() => {
  const body = document.querySelector("[data-virtual-rows='activity']")?.closest(".nui-side-panel__body");
  const state = { running: true, mostDrawn: 0, travel: 0, last: body?.scrollTop ?? 0 };
  globalThis.notoriousLogWatch = state;
  const step = () => {
    if (!state.running) return;
    const holder = document.querySelector("[data-virtual-rows='activity']");
    state.mostDrawn = Math.max(state.mostDrawn, Number(holder?.getAttribute("data-drawn") ?? 0));
    const top = body?.scrollTop ?? 0;
    state.travel += Math.abs(top - state.last);
    state.last = top;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return body !== null && body !== undefined;
})()`;

/**
 * A script that stops the count and answers it, or null when nothing was counting.
 */
export const READ_WATCH = `(() => {
  const state = globalThis.notoriousLogWatch;
  if (state === undefined) return null;
  state.running = false;
  globalThis.notoriousLogWatch = undefined;
  return { mostDrawn: state.mostDrawn, travel: state.travel };
})()`;

/**
 * A script that starts `writers` writers adding an entry each every frame, answering whether
 * the story's feed was there.
 */
export function startWritersScript(writers: number): string {
  return `(() => {
    const feed = globalThis.notoriousActivity;
    if (feed === undefined) return false;
    feed.startWriters(${JSON.stringify(writers)});
    return true;
  })()`;
}

/**
 * A script that stops the writers.
 */
export const STOP_WRITERS = `(() => {
  globalThis.notoriousActivity?.stopWriters();
  return true;
})()`;

/**
 * What the feed and the log held, read before and after the scroll.
 */
export interface LogReading {
  readonly added: number;
  readonly published: number;
  readonly rows: number;
}

/**
 * What the Activity half measured.
 */
export interface ActivityMeasurement {
  readonly started: boolean;
  readonly frames: FrameStatistics | undefined;
  readonly before: LogReading;
  readonly after: LogReading;
  /**
   * The most rows the log drew in one frame, and how far it scrolled in all, in pixels.
   */
  readonly mostDrawn: number;
  readonly travel: number;
  readonly typing: KeystrokeStatistics | undefined;
}

/**
 * A number read back from the page, or 0.
 */
function numberIn(value: unknown, name: string): number {
  const read = typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
  return typeof read === "number" && Number.isFinite(read) ? read : 0;
}

/**
 * A reading of the log read back from the page; anything missing is 0.
 */
export function logReadingOf(value: unknown): LogReading {
  return {
    added: numberIn(value, "added"),
    published: numberIn(value, "published"),
    rows: numberIn(value, "rows"),
  };
}

/**
 * Turns the wheel over the log for SCROLL_MS: up for the first half, then down, a notch every
 * 20 ms, as a person scrolls back through the log and returns.
 */
async function scrollGesture(page: PlaywrightPage, at: PagePoint): Promise<void> {
  await page.mouse.move(at.x, at.y);
  const started = performance.now();
  while (performance.now() - started < SCROLL_MS) {
    const up = performance.now() - started < SCROLL_MS / 2;
    await page.mouse.wheel(0, up ? -120 : 120);
    await delay(20);
  }
}

/**
 * Runs the Activity half on a page that shows ACTIVITY_STORY.
 */
export async function measureActivity(page: PlaywrightPage): Promise<ActivityMeasurement> {
  // The board and the log drawn, then the scroll with the writers on, then the keys.
  await page.waitForFunction(LOG_READY, undefined, { timeout: 30_000, polling: "raf" });
  const middle = await page.evaluate<PagePoint | null>(LOG_MIDDLE);
  const before = logReadingOf(await page.evaluate<unknown>(READ_LOG));
  let started = false;
  let watched: unknown = null;
  try {
    const frames = await recordFrames(page, async () => {
      started = middle !== null && await page.evaluate<boolean>(WATCH_LOG) &&
        await page.evaluate<boolean>(startWritersScript(ACTIVITY_WRITERS));
      if (middle !== null) await scrollGesture(page, middle);
      watched = await page.evaluate<unknown>(READ_WATCH);
    });
    const after = logReadingOf(await page.evaluate<unknown>(READ_LOG));
    const typing = await typeWithLogOpen(page);
    return {
      started,
      frames,
      before,
      after,
      mostDrawn: numberIn(watched, "mostDrawn"),
      travel: numberIn(watched, "travel"),
      typing,
    };
  } finally {
    await page.evaluate<boolean>(STOP_WRITERS);
  }
}

/**
 * Opens an edit of the note nearest the board's middle and types into it while the writers go
 * on adding entries to the open log.
 */
async function typeWithLogOpen(page: PlaywrightPage): Promise<KeystrokeStatistics | undefined> {
  const note = await page.evaluate<string | null>(nearestBlockScript("note"));
  const middle = note === null
    ? null
    : await page.evaluate<PagePoint | null>(blockPointScript(note, "middle"));
  if (middle === null) return undefined;
  await doubleClickAt(page, middle);
  await page.waitForFunction(EDITOR_FOCUSED, undefined, { timeout: 5_000, polling: "raf" });
  try {
    return keystrokeStatistics(await typeMeasured(page));
  } finally {
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
  }
}

/**
 * Whether a run measured what it says: the writers started and their entries were drawn, the
 * log held LEAST_ROWS rows, it scrolled, and it never drew more than MOST_DRAWN rows.
 */
export function activityRunCounts(run: ActivityMeasurement): boolean {
  return run.started && run.after.added > run.before.added &&
    run.after.published > run.before.published && run.after.rows >= LEAST_ROWS &&
    run.travel > 0 && run.mostDrawn > 0 && run.mostDrawn <= MOST_DRAWN;
}

/**
 * The Activity half's report: the scroll's frames and the keystrokes against their budgets. A
 * reading passes only when the run counts (activityRunCounts) and it is within its budget.
 */
export function activityReport(
  budgets: unknown,
  run: ActivityMeasurement,
): Record<string, unknown> {
  const readings: [string, number][] = [
    [ACTIVITY_BUDGET, run.frames?.lowestFps ?? 0],
    ["canvas.keystroke", run.typing?.p95Ms ?? Number.POSITIVE_INFINITY],
  ];
  const valid = activityRunCounts(run);
  return {
    story: ACTIVITY_STORY,
    writers: ACTIVITY_WRITERS,
    frames: run.frames ?? null,
    rows: run.after.rows,
    added: run.after.added - run.before.added,
    published: run.after.published - run.before.published,
    mostDrawn: run.mostDrawn,
    travel: Math.round(run.travel),
    typing: run.typing ?? null,
    counts: valid,
    budgets: readings.map(([id, reading]) => {
      const budget = budgetOf(budgets, id);
      const passes = valid && budget !== undefined && Number.isFinite(reading) &&
        (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
      return { id, ...budget, reading: Number.isFinite(reading) ? reading : null, passes };
    }),
  };
}
