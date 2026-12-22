/**
 * @module
 * Reads how long the load of 10,000 comments holds the page in one task (#2983): the board of
 * 10,000 notes with a thread on each (`canvas-board--largest-comment-board`) is opened in a browser
 * of its own, and the page's long tasks that touch or follow the mounting of the first pin are read
 * against `canvas.comments.load-task`. The layer mounts its pins a few at a time, so the longest
 * such task is the longest frame of drawing and not all 10,000 pins at once. `--enforce` stops with
 * code 1 when the budget is missed, `--headed` shows the window and `--cpu-slowdown=4` slows the
 * processor.
 */
import { printLine } from "../../tools/printing.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { budgetOf } from "./frameStatistics.ts";
import { waitForPins } from "./pinsDrawn.ts";
import { DISPLAY_HZ } from "./probeFacts.ts";
import { cpuSlowdownOf, probeSession } from "./performanceProbe/probeSetup.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyIds, storyUrl } from "./storyPages.ts";

/**
 * The story of 10,000 comments, a thread on each of 10,000 notes.
 */
export const LOAD_STORY = "canvas-board--largest-comment-board";

/**
 * The budget the longest task is read against.
 */
export const LOAD_BUDGET = "canvas.comments.load-task";

/**
 * The page script that starts watching, before the story's own code runs: the moments the first
 * and the last pin are added to the pin layer, and every task over 50 milliseconds with where it
 * began and ended. The browser's long task list holds only tasks over 50 milliseconds, so a load
 * whose tasks are all shorter leaves it empty and reads as 0. Pins are watched as children of the
 * layer alone (the whole page is watched only until the layer appears).
 */
export const WATCH_LOAD = `(() => {
  const watch = { firstPin: null, lastPin: null, tasks: [], frames: [] };
  globalThis.notoriousProbeLoad = watch;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      watch.tasks.push({ start: entry.startTime, end: entry.startTime + entry.duration });
    }
  }).observe({ type: "longtask", buffered: true });
  // Long animation frames name the scripts that ran in them, which a long task does not.
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        watch.frames.push({
          start: entry.startTime,
          duration: entry.duration,
          scripts: (entry.scripts ?? []).slice(0, 4).map((script) => ({
            invoker: script.invoker,
            source: String(script.sourceURL).split("/").pop(),
            fn: script.sourceFunctionName,
            ms: Math.round(script.duration),
          })),
        });
      }
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    // A browser without the entry type leaves the frames empty; the tasks are still read.
    watch.frames = null;
  }
  const pinsAdded = (layer) => {
    const now = performance.now();
    if (watch.firstPin === null && layer.querySelector("[data-comment-pin]") === null) return;
    if (watch.firstPin === null) watch.firstPin = now;
    watch.lastPin = now;
  };
  const finding = new MutationObserver(() => {
    const layer = document.querySelector("[data-comment-layer]");
    if (layer === null) return;
    finding.disconnect();
    new MutationObserver(() => pinsAdded(layer)).observe(layer, { childList: true });
    pinsAdded(layer);
  });
  finding.observe(document, { childList: true, subtree: true });
})()`;

/**
 * What the page watched: when the first pin was added and the long tasks, or null for an answer
 * that is not that.
 */
export interface LoadWatch {
  readonly firstPin: number;
  /**
   * When the last pin was added, the end of the window the pins' own tasks are looked for in.
   */
  readonly lastPin: number;
  readonly tasks: readonly { readonly start: number; readonly end: number }[];
}

/**
 * The page's answer read as a `LoadWatch`, or null when it is not one or no pin was ever added.
 */
export function loadWatch(value: unknown): LoadWatch | null {
  // The page's answer is read without trust: every field is checked before it is used.
  if (typeof value !== "object" || value === null) return null;
  const firstPin: unknown = Reflect.get(value, "firstPin");
  const lastPin: unknown = Reflect.get(value, "lastPin");
  const tasks: unknown = Reflect.get(value, "tasks");
  if (
    typeof firstPin !== "number" || !Number.isFinite(firstPin) ||
    typeof lastPin !== "number" || !Number.isFinite(lastPin) || lastPin < firstPin ||
    !Array.isArray(tasks)
  ) {
    return null;
  }
  const read: { start: number; end: number }[] = [];
  // A task that is not two finite times in order is left out, not guessed at.
  for (const task of tasks) {
    const start: unknown = typeof task === "object" && task !== null
      ? Reflect.get(task, "start")
      : undefined;
    const end: unknown = typeof task === "object" && task !== null
      ? Reflect.get(task, "end")
      : undefined;
    if (typeof start !== "number" || typeof end !== "number") continue;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      continue;
    }
    read.push({ start, end });
  }
  return { firstPin, lastPin, tasks: read };
}

/**
 * Whether a task is one of the pins' own: it ends at or after the first pin was added and began at
 * or before the last, so a task of the story's own code before or after is left out.
 */
function inWindow(watch: LoadWatch, task: { start: number; end: number }): boolean {
  return task.end >= watch.firstPin && task.start <= watch.lastPin;
}

/**
 * The tasks over 50 milliseconds in the window of the pins, longest first, each with where
 * it began after the first pin (negative for one that began before it) and how long it ran, both in
 * milliseconds, so a long task can be told from the pins' own mounting.
 */
export function pinTasks(
  watch: LoadWatch,
): { startMs: number; durationMs: number }[] {
  const round = (value: number) => Math.round(value * 10) / 10;
  return watch.tasks
    .filter((task) => inWindow(watch, task))
    .map((task) => ({
      startMs: round(task.start - watch.firstPin),
      durationMs: round(task.end - task.start),
    }))
    .sort((one, other) => other.durationMs - one.durationMs);
}

/**
 * The longest task, in milliseconds, in the window of the pins (`inWindow`): the task that mounted
 * the first pin and every one until the last. A task before or after is the board's own load or the
 * story's code, which this reading is not about. Zero when there is none, which is also what a load
 * of tasks all under the 50 milliseconds the browser lists reads as.
 */
export function longestPinTask(watch: LoadWatch): number {
  let longest = 0;
  for (const task of watch.tasks) {
    if (inWindow(watch, task)) longest = Math.max(longest, task.end - task.start);
  }
  return Math.round(longest * 10) / 10;
}

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!ids.includes(LOAD_STORY)) {
    throw new NotFoundError({ message: `no story ${LOAD_STORY}` });
  }
  const budgets: unknown = JSON.parse(
    await Deno.readTextFile(
      new URL("../../benchmarks/budgets.json", import.meta.url),
    ),
  );
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"));
  let reading = 0;
  let pins = 0;
  let displayHz: unknown = null;
  let frames: unknown = null;
  let windowAt: unknown = null;
  let tasks: { startMs: number; durationMs: number }[] = [];
  try {
    const { page, session } = await probeSession(
      browser,
      cpuSlowdownOf(Deno.args),
    );
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: WATCH_LOAD,
    });
    await openStory(page, storyUrl(server.url, LOAD_STORY, "light"));
    await waitForPins(page, 10_000);
    const watch = loadWatch(
      await page.evaluate<unknown>("globalThis.notoriousProbeLoad"),
    );
    displayHz = await page.evaluate<unknown>(DISPLAY_HZ);
    pins = await page.evaluate<number>(
      `document.querySelectorAll("[data-comment-pin]").length`,
    );
    if (watch === null) {
      throw new NotFoundError({ message: "the page mounted no pin" });
    }
    reading = longestPinTask(watch);
    windowAt = { firstPin: Math.round(watch.firstPin), lastPin: Math.round(watch.lastPin) };
    frames = await page.evaluate<unknown>(
      `(globalThis.notoriousProbeLoad.frames ?? []).filter((frame) => frame.duration >= 50)`,
    );
    tasks = pinTasks(watch).slice(0, 5);
  } finally {
    await browser.close();
    await server.close();
  }
  const budget = budgetOf(budgets, LOAD_BUDGET);
  const passes = pins >= 10_000 && budget !== undefined &&
    reading <= budget.limit;
  printLine(
    JSON.stringify(
      {
        story: LOAD_STORY,
        displayHz,
        window: windowAt,
        longFrames: frames,
        pins,
        longestTaskMs: reading,
        tasks,
        budget,
        passes,
      },
      null,
      2,
    ),
  );
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
