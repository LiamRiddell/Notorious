/**
 * @module
 * The minimap part of the performance probe (#141): opens the minimap's 10,000 and 100,000 block
 * stories, whose plays draw the board whole and then move the camera over 200 frames, and reads
 * each frame's cost from the page. The 95th percentile frame of each is held to
 * `canvas.minimap.frame` (1 ms). `deno task storybook:perf --minimap` runs it alone.
 */
import { budgetOf } from "./frameStatistics.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";

/**
 * The budget the minimap is held to.
 */
export const MINIMAP_BUDGET = "canvas.minimap.frame";

/**
 * The stories measured, by the blocks each draws.
 */
export const MINIMAP_STORIES: readonly {
  readonly id: string;
  readonly blocks: number;
}[] = [
  { id: "board-minimap--ten-thousand", blocks: 10_000 },
  { id: "board-minimap--hundred-thousand", blocks: 100_000 },
];

/**
 * What one story measured: its blocks, how many frames, and their 95th percentile and longest.
 */
export interface MinimapReading {
  readonly story: string;
  readonly blocks: number;
  readonly frames: number;
  readonly p95: number;
  readonly max: number;
}

/**
 * Reads the play's result off the page.
 */
const RESULT = "globalThis.notoriousMinimapProbe ?? null";

/**
 * A reading from what the page published, or null when it published nothing usable.
 */
export function minimapReading(
  story: string,
  value: unknown,
): MinimapReading | null {
  if (typeof value !== "object" || value === null) return null;
  const read = (name: string): number => {
    const field: unknown = Reflect.get(value, name);
    return typeof field === "number" && Number.isFinite(field) ? field : Number.NaN;
  };
  const reading = {
    story,
    blocks: read("blocks"),
    frames: read("frames"),
    p95: read("p95"),
    max: read("max"),
  };
  return Object.values(reading).every((field) => typeof field === "string" || !Number.isNaN(field))
    ? reading
    : null;
}

/**
 * Opens each minimap story the build has and reads it; null when the build has none.
 */
export async function measureMinimap(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): Promise<MinimapReading[] | null> {
  const readings: MinimapReading[] = [];
  for (const story of MINIMAP_STORIES) {
    if (!ids.includes(story.id)) continue;
    const phase = await openStory(page, storyUrl(url, story.id, "light"));
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the story ${story.id} ended ${phase}` });
    }
    const reading = minimapReading(
      story.id,
      await page.evaluate<unknown>(RESULT),
    );
    if (reading === null) {
      throw new NotFoundError({ message: `the story ${story.id} published no reading` });
    }
    readings.push(reading);
  }
  return readings.length === 0 ? null : readings;
}

/**
 * The minimap's verdict: each story's reading and whether its 95th percentile frame keeps the
 * budget, with at least 150 frames measured and as many blocks as the story names.
 */
export function minimapReport(
  budgets: unknown,
  readings: readonly MinimapReading[],
): Record<string, unknown> {
  const budget = budgetOf(budgets, MINIMAP_BUDGET);
  return {
    readings,
    budgets: readings.map((reading) => {
      const named = MINIMAP_STORIES.find((story) => story.id === reading.story)?.blocks ?? 0;
      const passes = budget !== undefined && reading.frames >= 150 &&
        reading.blocks >= named &&
        Number.isFinite(reading.p95) &&
        (budget.kind === "min" ? reading.p95 >= budget.limit : reading.p95 <= budget.limit);
      return {
        id: MINIMAP_BUDGET,
        story: reading.story,
        ...budget,
        reading: reading.p95,
        passes,
      };
    }),
  };
}
