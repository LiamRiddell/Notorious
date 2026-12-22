/**
 * @module
 * Each story the performance probe measures beside the largest board, opened and measured by its
 * own part (the mixed board, others writing, the Activity log, the navigation panel of ADR-0462,
 * the context toolbar's 10,000 block story), and the screen they are measured at.
 */
import { InvalidOperationError } from "../../packages/validation/errors.ts";
import { measureMinimap } from "./minimapProbe.ts";
import { measureOpening } from "./openingProbe.ts";
import { runStage, type StageRun } from "./probeStages.ts";
import type { StyledMeasurement } from "./performanceProbe/storyReports.ts";
import { ACTIVITY_STORY, measureActivity } from "./activityProbe.ts";
import { measurePanel, PANEL_STORY } from "./panelProbe.ts";
import {
  DOCK_STORY,
  dockReport,
  measureDock,
  TOOLBAR_DOCK_STORY,
  TOOLBAR_OPEN_STORY,
} from "./endStripProbe.ts";
import {
  CHAT_DOCK_STORY,
  CHAT_FLOATING_STORY,
  CHAT_TOOLBAR_STORIES,
  chatDockReport,
  measureExpand,
  measureFloatingPan,
} from "./chatDockProbe.ts";
import { measureScenarios, MIXED_STORY } from "./scenarioProbe.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";
import { measureToolbar, TOOLBAR_STORY } from "./toolbarProbe.ts";
import { measureToolbarScenarios } from "./toolbarScenarios.ts";
import { measureWriters, WRITERS_STORY } from "./writersProbe.ts";

/**
 * The screen the probe measures at.
 */
export const VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * What a story's measurement answers: its reading, or null when the build has no such story.
 */
type StoryReading<Measure extends (...parameters: never[]) => Promise<unknown>> = Promise<
  Awaited<ReturnType<Measure>> | null
>;

/**
 * Opens one story and runs its measurement, or answers null when the build has no such story.
 */
export async function measureStoryOf<Reading>(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  story: string,
  measure: (page: PlaywrightPage) => Promise<Reading>,
): Promise<Reading | null> {
  if (!ids.includes(story)) return null;
  const phase = await openStory(page, storyUrl(url, story, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${story} ended ${phase}` });
  }
  return await measure(page);
}

/**
 * The mixed board: the level of detail scenarios.
 */
export const measureMixedStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureScenarios> =>
  measureStoryOf(page, url, ids, MIXED_STORY, measureScenarios);
/**
 * The board that twenty others write on.
 */
export const measureWritersStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureWriters> =>
  measureStoryOf(page, url, ids, WRITERS_STORY, measureWriters);
/**
 * The Activity log of 10,000 entries, open over the board.
 */
export const measureActivityStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureActivity> =>
  measureStoryOf(page, url, ids, ACTIVITY_STORY, measureActivity);
/**
 * The navigation panel docked around the 10,000 block board.
 */
export const measurePanelStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measurePanel> => measureStoryOf(page, url, ids, PANEL_STORY, measurePanel);

/**
 * The canvas end strip docked and undocked around the 10,000 block board.
 */
export const measureDockStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureDock> => measureStoryOf(page, url, ids, DOCK_STORY, measureDock);

/**
 * The context toolbar on the 10,000 block board with the end strip held.
 */
export const measureToolbarOpenStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureToolbar> =>
  measureStoryOf(page, url, ids, TOOLBAR_OPEN_STORY, (opened) => measureToolbar(opened, VIEWPORT));

/**
 * The context toolbar on the 10,000 block board in the same dock with no strip held.
 */
export const measureToolbarDockStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureToolbar> =>
  measureStoryOf(page, url, ids, TOOLBAR_DOCK_STORY, (opened) => measureToolbar(opened, VIEWPORT));

/**
 * The chat's end strip part alone: the dock and undock while the board pans, and the toolbar's
 * placement with the strip closed and held, then the real chat's own stories (`measureChatDockPart`)
 * with theirs. Null when the build has no such story.
 */
export async function measureDockPart(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  budgets: unknown,
): Promise<Record<string, unknown> | null> {
  const run = await measureDockStory(page, url, ids);
  if (run === null) return null;
  const closed = await measureToolbarStory(page, url, ids);
  const open = await measureToolbarOpenStory(page, url, ids);
  const inDock = await measureToolbarDockStory(page, url, ids);
  const strip = dockReport(budgets, run, closed, open, inDock);
  // The real chat's stories, when the build has them, add their readings to the same report.
  const chat = await measureChatDockPart(page, url, ids, budgets);
  const stripBudgets = Array.isArray(strip["budgets"]) ? strip["budgets"] : [];
  const chatBudgets = chat !== null && Array.isArray(chat["budgets"]) ? chat["budgets"] : [];
  return { ...strip, chat, budgets: [...stripBudgets, ...chatBudgets] };
}

/**
 * The dock part read against the budgets file, for the plain run that reads every part (#3093).
 */
async function measureDockWithBudgets(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): Promise<Record<string, unknown> | null> {
  const budgets: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
  );
  return await measureDockPart(page, url, ids, budgets);
}

/**
 * The agent chat's part alone (agent chat step 4): the real chat docked and undocked while the board
 * pans, the board panned with the panel floating, and the toolbar's placement with the bar at rest,
 * the panel open and the chat docked. Null when the build has no such story.
 */
export async function measureChatDockPart(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  budgets: unknown,
): Promise<Record<string, unknown> | null> {
  const run = await measureStoryOf(page, url, ids, CHAT_DOCK_STORY, measureDock);
  if (run === null) return null;
  const floating = await measureStoryOf(page, url, ids, CHAT_FLOATING_STORY, measureFloatingPan);
  const toolbar = (story: string) =>
    measureStoryOf(page, url, ids, story, (opened) => measureToolbar(opened, VIEWPORT));
  // `--count-work` is its own invocation: the press runs through the counting script.
  const countWork = Deno.args.includes("--count-work");
  const expand = await measureStoryOf(
    page,
    url,
    ids,
    CHAT_DOCK_STORY,
    (opened) => measureExpand(opened, countWork),
  );
  return chatDockReport(budgets, run, floating, expand, {
    bar: await toolbar(CHAT_TOOLBAR_STORIES.bar),
    panel: await toolbar(CHAT_TOOLBAR_STORIES.panel),
    column: await toolbar(CHAT_TOOLBAR_STORIES.column),
  }, countWork);
}

/**
 * The context toolbar over the 10,000 block board against canvas.keystroke.
 */
export const measureToolbarStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureToolbar> =>
  measureStoryOf(page, url, ids, TOOLBAR_STORY, (opened) => measureToolbar(opened, VIEWPORT));
/**
 * The same story opened afresh for the toolbar's frame scenarios (#94).
 */
export const measureToolbarScenariosStory = (
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): StoryReading<typeof measureToolbarScenarios> =>
  measureStoryOf(
    page,
    url,
    ids,
    TOOLBAR_STORY,
    (opened) => measureToolbarScenarios(opened, VIEWPORT),
  );

/**
 * What the full probe reads in the stories beside the largest board and in the parts that open a
 * story of their own: the page-side open and the memory in a browser of its own.
 */
export interface StoryParts {
  /**
   * A fresh page of the probe's browser, for one stage: a stage that hangs leaves its page behind,
   * which is closed so the work it left running ends, and the next stage has a page of its own.
   */
  readonly newPage: () => Promise<PlaywrightPage>;
  /**
   * The boards measured beside the largest one, each its own stage named for its entry.
   */
  readonly boards: readonly {
    readonly entry: string;
    readonly measure: (page: PlaywrightPage) => Promise<StyledMeasurement | null>;
  }[];
  /**
   * The memory reading of the mixed board, taken in a browser of its own.
   */
  readonly memory: () => Promise<unknown>;
}

/**
 * Measures every story beside the largest board, each as a stage that is announced, given its own
 * time and its own page: one that hangs is recorded and left out, its page closed, and the next
 * opens its own story on a page of its own.
 */
export function measureStories(
  url: string,
  ids: readonly string[],
  stages: StageRun,
  parts: StoryParts,
): ReturnType<typeof measureAllStories> {
  return measureAllStories(url, ids, stages, parts);
}

/**
 * The measurement of every story `measureStories` answers, held apart so its answer has a name.
 */
async function measureAllStories(
  url: string,
  ids: readonly string[],
  stages: StageRun,
  parts: StoryParts,
) {
  const on = async <Reading>(
    name: string,
    fallback: Reading,
    run: (page: PlaywrightPage) => Promise<Reading>,
  ): Promise<Reading> => {
    const held: { page: PlaywrightPage | null } = { page: null };
    const reading = await runStage(stages, name, fallback, async () => {
      held.page = await parts.newPage();
      return await run(held.page);
    });
    // Closing a hung stage's page ends the work it left running.
    await held.page?.close();
    return reading;
  };
  const story = <Reading>(
    measure: (page: PlaywrightPage, url: string, ids: readonly string[]) => Promise<Reading>,
  ) =>
  (page: PlaywrightPage) => measure(page, url, ids);
  // The context toolbar over the largest board, then its frame scenarios on a story opened afresh.
  const toolbar = await on("toolbar", null, story(measureToolbarStory));
  const toolbarScenarios = await on("toolbar-scenarios", null, story(measureToolbarScenariosStory));
  // Each board beside the largest one is a stage of its own.
  const besides = new Map<string, StyledMeasurement | null>();
  for (const board of parts.boards) {
    besides.set(
      board.entry,
      await on(`besides-${board.entry.toLowerCase()}`, null, board.measure),
    );
  }
  // The stories beside the largest board, each of its own part.
  const scenarios = await on("scenarios", null, story(measureMixedStory));
  const writers = await on("writers", null, story(measureWritersStory));
  const activity = await on("activity", null, story(measureActivityStory));
  const panel = await on("panel", null, story(measurePanelStory));
  // The chat's end strip and the real chat's dock, which a plain run reads and fails on a miss (#3093).
  const dock = await on("dock", null, (page) => measureDockWithBudgets(page, url, ids));
  // The parts that open stories of their own: the minimap, the page-side open and the memory.
  const minimap = await on("minimap", null, story(measureMinimap));
  const opening = await on("opening", null, story(measureOpening));
  const memory = await runStage(stages, "memory", null, parts.memory);
  return {
    toolbar,
    toolbarScenarios,
    besides,
    scenarios,
    writers,
    activity,
    panel,
    dock,
    minimap,
    opening,
    memory,
  };
}
