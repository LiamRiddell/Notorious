/**
 * @module
 * The page-side open of a board in the performance probe (#160, ADR-0265). The opening stories
 * (`canvas-board--opening-one-thousand`, `canvas-board--opening-ten-thousand`) open a mixed board
 * the way the app's first load does, the blocks that meet the opening view at once and the rest a
 * slice a frame with a tile for each that waits, and publish how long each stage took
 * (storybook/harness/openingProbe.ts). The probe opens each story `RUNS` times, each a fresh page
 * load of the production build, and holds the median run of each reading to its budget. The worst
 * is reported beside it: a desktop shared with other work stalls a frame now and then, which one
 * run in four shows, and a median of seven is not moved by it.
 *
 * - `canvas.open.page.1k-blocks`: until the last of 1,000 blocks was drawn;
 * - `canvas.open.page.10k-blocks`: the same for 10,000;
 * - `canvas.open.first-frame.10k-blocks`: until the first frame of the opened 10,000 block board;
 * - `canvas.open.longest-frame.10k-blocks`: the longest time between two frames while it opened.
 *
 * It covers the page, from the open call on the scene to the frame that drew the last block. It
 * leaves out the core's snapshot and the bridge (`vault.open.10k-blocks`) and the cached preview
 * picture (`canvas.load.preview.read`), which are measured on their own.
 * `deno task storybook:perf --opening` runs it alone.
 */
import { budgetOf } from "./frameStatistics.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";

/**
 * How many times each story is opened.
 */
export const RUNS = 7;

/**
 * One story and the budgets its readings are held to.
 */
export interface OpeningStory {
  readonly id: string;
  readonly blocks: number;
  /**
   * The budget for each reading of the story that has one.
   */
  readonly budgets: readonly {
    readonly field: OpeningField;
    readonly id: string;
  }[];
}

/**
 * The readings a budget can name.
 */
export type OpeningField = "drawnMs" | "firstFrameMs" | "longestFrameMs";

/**
 * The stories measured.
 */
export const OPENING_STORIES: readonly OpeningStory[] = [
  {
    id: "canvas-board--opening-one-thousand",
    blocks: 1_000,
    budgets: [{ field: "drawnMs", id: "canvas.open.page.1k-blocks" }],
  },
  {
    id: "canvas-board--opening-ten-thousand",
    blocks: 10_000,
    budgets: [
      { field: "drawnMs", id: "canvas.open.page.10k-blocks" },
      { field: "firstFrameMs", id: "canvas.open.first-frame.10k-blocks" },
      { field: "longestFrameMs", id: "canvas.open.longest-frame.10k-blocks" },
    ],
  },
];

/**
 * What one open published.
 */
export interface OpeningRun {
  readonly blocks: number;
  readonly firstStage: number;
  readonly tilesWaiting: number;
  readonly firstFrameMs: number;
  readonly loadedMs: number;
  readonly drawnMs: number;
  readonly frames: number;
  readonly longestFrameMs: number;
  readonly longestAt: number;
  readonly p95FrameMs: number;
}

/**
 * What a story's runs measured.
 */
export interface OpeningReading {
  readonly story: string;
  readonly runs: readonly OpeningRun[];
}

/**
 * Reads the published reading off the page.
 */
const RESULT = "globalThis.notoriousOpenProbe ?? null";

/**
 * A run from what the page published, or null when it published nothing usable: every field a
 * finite number, and the stages in order.
 */
export function openingRun(value: unknown): OpeningRun | null {
  if (typeof value !== "object" || value === null) return null;
  const read = (name: string): number => {
    const field: unknown = Reflect.get(value, name);
    return typeof field === "number" && Number.isFinite(field) && field >= 0 ? field : Number.NaN;
  };
  const run = {
    blocks: read("blocks"),
    firstStage: read("firstStage"),
    tilesWaiting: read("tilesWaiting"),
    firstFrameMs: read("firstFrameMs"),
    loadedMs: read("loadedMs"),
    drawnMs: read("drawnMs"),
    frames: read("frames"),
    longestFrameMs: read("longestFrameMs"),
    longestAt: read("longestAt"),
    p95FrameMs: read("p95FrameMs"),
  };
  if (Object.values(run).some(Number.isNaN)) return null;
  return run.firstFrameMs <= run.loadedMs && run.loadedMs <= run.drawnMs ? run : null;
}

/**
 * Opens each opening story the build has `runs` times and reads them; null when the build has
 * none.
 */
export async function measureOpening(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  runs = RUNS,
): Promise<OpeningReading[] | null> {
  const readings: OpeningReading[] = [];
  for (const story of OPENING_STORIES) {
    if (!ids.includes(story.id)) continue;
    const taken: OpeningRun[] = [];
    for (let at = 0; at < runs; at++) {
      const phase = await openStory(page, storyUrl(url, story.id, "light"));
      const ended = `the story ${story.id} ended ${phase}`;
      if (!storyPassed(phase)) throw new InvalidOperationError({ message: ended });
      const run = openingRun(await page.evaluate<unknown>(RESULT));
      const unread = `the story ${story.id} published no reading`;
      if (run === null) throw new NotFoundError({ message: unread });
      taken.push(run);
    }
    readings.push({ story: story.id, runs: taken });
  }
  return readings.length === 0 ? null : readings;
}

/**
 * The worst (largest) value of a field over the runs; infinite for none.
 */
export function worst(
  runs: readonly OpeningRun[],
  field: OpeningField,
): number {
  return runs.length === 0 ? Number.POSITIVE_INFINITY : Math.max(...runs.map((run) => run[field]));
}

/**
 * The median value of a field over the runs; infinite for none.
 */
export function median(
  runs: readonly OpeningRun[],
  field: OpeningField,
): number {
  if (runs.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = runs.map((run) => run[field]).sort((left, right) => left - right);
  return sorted[Math.floor((sorted.length - 1) / 2)] ??
    Number.POSITIVE_INFINITY;
}

/**
 * The verdict: for each story, the median run of each reading against its budget. A story counts
 * only if it has at least `minimumRuns` runs and every one opened as many blocks as the story
 * names with part of them still waiting after the first frame.
 */
export function openingReport(
  budgets: unknown,
  readings: readonly OpeningReading[],
  minimumRuns = RUNS,
): Record<string, unknown> {
  // The readings are printed whole, the median beside the worst; the budgets are judged on the
  // median, and only for a story whose runs opened the board it names, in stages.
  return {
    readings: readings.map((reading) => ({
      story: reading.story,
      runs: reading.runs,
      medianMs: {
        firstFrame: median(reading.runs, "firstFrameMs"),
        drawn: median(reading.runs, "drawnMs"),
        longestFrame: median(reading.runs, "longestFrameMs"),
      },
      worstMs: {
        firstFrame: worst(reading.runs, "firstFrameMs"),
        drawn: worst(reading.runs, "drawnMs"),
        longestFrame: worst(reading.runs, "longestFrameMs"),
      },
    })),
    budgets: readings.flatMap((reading) => {
      const story = OPENING_STORIES.find((each) => each.id === reading.story);
      if (story === undefined) return [];
      const whole = reading.runs.length >= minimumRuns &&
        reading.runs.every((run) => run.blocks >= story.blocks && run.firstStage < run.blocks);
      return story.budgets.map(({ field, id }) => {
        const budget = budgetOf(budgets, id);
        const value = median(reading.runs, field);
        const passes = budget !== undefined && whole &&
          Number.isFinite(value) && value >= 0 &&
          (budget.kind === "min" ? value >= budget.limit : value <= budget.limit);
        return { id, story: reading.story, ...budget, reading: value, passes };
      });
    }),
  };
}
