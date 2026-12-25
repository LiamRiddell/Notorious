/**
 * @module
 *
 * The reports of the probe's own stories: the table, the typing and the styled boards, and the scenarios that run them.
 */
import { measureTyping, readingPasses, slowestKeystroke, type ZoomTyping } from "../blockProbe.ts";
import { budgetOf, type FrameStatistics } from "../frameStatistics.ts";
import { leastDrawn, pinsDrawn, pinsExpectedOn, waitForPins } from "../pinsDrawn.ts";
import {
  cameraMoved,
  cameraReport,
  type GestureMeasurement,
  measure,
  panGesture,
  zoomGesture,
} from "../gestureMeasure.ts";
import { observedTyping } from "../typingProfile.ts";
import { measureTableTypings, reportOf, type TableTypings, typingsOf } from "../tableProbe.ts";
import { measureShapeTypingStory, shapeTypingReport } from "../shapeTypingProbe.ts";
import { measureMinimap, minimapReport } from "../minimapProbe.ts";
import { measureOpening, openingReport } from "../openingProbe.ts";
import { recordFrames, themeGesture } from "../probeGestures.ts";
import { measureTableViewed, type ViewedGestures } from "../tableViewed.ts";
import { themeReport, warmZoom } from "../styledReadings.ts";
import { serveFolder } from "../staticServer.ts";
import { DISPLAY_HZ, launchSwitches, RENDERER, sayFacts } from "../probeFacts.ts";
import { type RateReading, rateReport, rateSteady, withSetup } from "../refreshRate.ts";
import {
  measureActivityStory,
  measureDockPart,
  measureMixedStory,
  measurePanelStory,
  measureToolbarScenariosStory,
  measureWritersStory,
  VIEWPORT,
} from "../storyMeasures.ts";
import { noStageHung, runStage, stageRunOf } from "../probeStages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "../storyPages.ts";
import * as lift from "../stickyLiftProbe.ts";
import { selectionViewScript } from "../outlinedSelectionProbe.ts";
import { toolbarScenarioReport } from "../toolbarScenarios.ts";
import { scenarioReport } from "../scenarioProbe.ts";
import { writersReport } from "../writersProbe.ts";
import { activityReport } from "../activityProbe.ts";
import { panelReport } from "../panelProbe.ts";
import { launchBrowser, type PlaywrightPage } from "../storybookPackages.ts";
import { STYLED_BUDGET, STYLED_STORY } from "../besideStories.ts";
import { InvalidOperationError, NotFoundError } from "../../../packages/validation/errors.ts";
import {
  budgetPasses,
  CAMERA_STEADY,
  FIT_BOARD,
  PROBE_BLOCKS,
  PROBE_BUDGET,
  PROBE_STORY,
  probePage,
} from "./probeSetup.ts";

/**
 * The 10,000 block board with the probe's table of 1,000 rows added and in view, panned while an
 * agent sorts, filters and groups it, then zoomed (#1410), alone with `--table`; null when the
 * build has no such story.
 */
async function measureTableStory(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): Promise<TableStoryRun | null> {
  if (!ids.includes(PROBE_STORY)) return null;
  const phase = await openStory(page, storyUrl(url, PROBE_STORY, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${PROBE_STORY} ended ${phase}` });
  }
  const blocks = await page.evaluate<number>(FIT_BOARD);
  await page.waitForFunction(CAMERA_STEADY, undefined, { timeout: 10_000, polling: "raf" });
  const typings = await measureTableTypings(page, Deno.args.includes("--stages"));
  return { blocks, viewed: await measureTableViewed(page), ...typings };
}

/**
 * The 10,000 block board with the 400 line note typed into while Solve works it out, alone with
 * `--typing` (#1502); null when the build has no such story.
 */
async function measureTypingStory(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): Promise<TypingStoryRun | null> {
  if (!ids.includes(PROBE_STORY)) return null;
  const phase = await openStory(page, storyUrl(url, PROBE_STORY, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${PROBE_STORY} ended ${phase}` });
  }
  const blocks = await page.evaluate<number>(FIT_BOARD);
  await page.waitForFunction(CAMERA_STEADY, undefined, { timeout: 10_000, polling: "raf" });
  return { blocks, typing: await measureTyping(page, observedTyping(page)) };
}

/**
 * What `--typing` measured: the board's blocks and the keys typed into the note at each zoom.
 */
interface TypingStoryRun {
  readonly blocks: number;
  readonly typing: readonly ZoomTyping[];
}

/**
 * `--typing`'s report: the keys typed into the note and the canvas.keystroke budget beside the
 * slowest, which counts only when Solve answered at every zoom.
 */
function typingReport(budgets: unknown, run: TypingStoryRun): Record<string, unknown> {
  const keystrokeMs = slowestKeystroke(run.typing, true);
  const found = budgetOf(budgets, "canvas.keystroke");
  const keystroke = found === undefined ? null : {
    id: "canvas.keystroke",
    ...found,
    reading: keystrokeMs,
    passes: readingPasses(found, keystrokeMs, run.blocks, PROBE_BLOCKS),
  };
  return { typing: run.typing, budgets: [keystroke].filter((each) => each !== null) };
}

/**
 * What `--table` measured: the board's blocks, the table viewed while panned, and the keystrokes
 * into a cell of its grid and a field of its cards.
 */
interface TableStoryRun extends TableTypings {
  readonly blocks: number;
  readonly viewed: ViewedGestures;
}

/**
 * `--table`'s report: the table viewed while panned, and its budget as the one that fails the run.
 */
function tableReport(budgets: unknown, run: TableStoryRun): Record<string, unknown> {
  const viewed = tableViewedReport(budgets, run.blocks, run.viewed);
  const budget = viewed["budget"];
  // The slower of a grid's cell and a card's field is the keystroke the budget holds.
  const keystrokeMs = Math.max(
    ...Object.values(typingsOf(run)).map((typing) => slowestKeystroke(typing)),
  );
  const found = budgetOf(budgets, "canvas.keystroke");
  const keystroke = found === undefined ? null : {
    id: "canvas.keystroke",
    ...found,
    reading: keystrokeMs,
    passes: readingPasses(found, keystrokeMs, run.blocks, PROBE_BLOCKS),
  };
  return {
    viewed,
    ...reportOf(run),
    budgets: [budget, keystroke].filter((each) => each !== null && each !== undefined),
  };
}

/**
 * The table viewed while the board pans (#1410): its pan and zoom on the 10,000 block board
 * against canvas.pan-zoom.fps, as the board's own reading is held to it.
 */
export function tableViewedReport(
  budgets: unknown,
  blocks: number,
  viewed: ViewedGestures,
): Record<string, unknown> {
  return styledReport(budgets, { blocks, ...viewed }, PROBE_STORY, PROBE_BUDGET, PROBE_BLOCKS);
}

/**
 * What a board measured beside the largest one (the 1,000 blocks, the styled board, the board
 * link cards and the rest of BESIDE_BOARDS): its blocks and its pan and zoom.
 */
export interface StyledMeasurement {
  readonly blocks: number;
  /**
   * The refresh rate and the renderer before the pan and after the last zoom (refreshRate.ts): a
   * reading whose setup moved, or was not read, never counts.
   */
  readonly rate: RateReading;
  readonly pan: GestureMeasurement;
  readonly zoom: GestureMeasurement;
  /**
   * The zoom again with the browser's raster pipelines warm (#2834), beside the first.
   */
  readonly zoomWarm?: FrameStatistics | undefined;
  /**
   * The frames while the theme switches back and forth, on the styled board only (#130).
   */
  readonly theme?: FrameStatistics | undefined;
}

/**
 * Opens a story beside the largest board (the 1,000 blocks, the styled 10,000 blocks, the 1,000
 * board link cards and the rest) and pans and zooms it, or answers null when the build has no
 * such story.
 */
export async function measureStyledStory(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  story: string,
  aroundZoom: (gesture: () => Promise<void>) => Promise<void> = (gesture) => gesture(),
  aroundPan: (gesture: () => Promise<void>) => Promise<void> = (gesture) => gesture(),
): Promise<StyledMeasurement | null> {
  if (!ids.includes(story)) return null;
  const phase = await openStory(page, storyUrl(url, story, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${story} ended ${phase}` });
  }
  const blocks = await page.evaluate<number>(FIT_BOARD);
  await page.evaluate(lift.liftZoomScript(story, VIEWPORT)); // The sticky board's middle form.
  await page.evaluate(selectionViewScript(story, VIEWPORT)); // Others' selected ovals, on screen.
  await page.waitForFunction(CAMERA_STEADY, undefined, { timeout: 10_000, polling: "raf" });
  // A board of comments mounts its pins a few at a time: the gestures wait for the last one.
  await waitForPins(page, await pinsExpectedOn(page, story, blocks));
  // `aroundPan` and `aroundZoom` let a run profile one gesture alone (boardPanRun.ts, `--profile`).
  // The setup is read before the pan and after the last gesture, never between the pan and the zoom.
  const { result, rate } = await withSetup(page, async () => {
    const pan = await measure(page, () => aroundPan(() => panGesture(page)));
    const zoom = await measure(page, () => aroundZoom(() => zoomGesture(page)));
    const zoomWarm = await warmZoom(page, zoomGesture);
    if (story !== STYLED_STORY) return { pan, zoom, zoomWarm, theme: undefined };
    return { pan, zoom, zoomWarm, theme: await recordFrames(page, () => themeGesture(page)) };
  });
  return { blocks, rate, ...result };
}

/**
 * A board's reading beside the largest one: its lowest frame rate over both gestures against its
 * budget, the styled board's unless another story's is named.
 */
export function styledReport(
  budgets: unknown,
  run: StyledMeasurement,
  story = STYLED_STORY,
  budgetId = STYLED_BUDGET,
  minimumBlocks = PROBE_BLOCKS,
  pinsExpected?: number,
): Record<string, unknown> {
  const budget = budgetOf(budgets, budgetId);
  const measured = [run.pan.frames, run.zoom.frames].filter((value) => value !== undefined);
  const lowestFps = measured.length === 2
    ? Math.min(...measured.map((value) => value.lowestFps))
    : 0;
  const panMoved = cameraMoved(run.pan, false);
  const zoomMoved = cameraMoved(run.zoom, true);
  // A board of pins counts only when its pins were drawn: an empty layer is the cheapest frame.
  const pins = leastDrawn(run.pan.pins, run.zoom.pins);
  const drawn = pinsExpected === undefined || pinsDrawn(pins, pinsExpected);
  const passes = drawn && budgetPasses(
    budget,
    lowestFps,
    { blocks: run.blocks, panMoved, zoomMoved, rateSteady: rateSteady(run.rate) },
    minimumBlocks,
  );
  return {
    story,
    blocks: run.blocks,
    pan: { ...run.pan.frames, ...cameraReport(run.pan, false) },
    zoom: { ...run.zoom.frames, ...cameraReport(run.zoom, true) },
    ...(pinsExpected === undefined ? {} : {
      pins: {
        expected: pinsExpected,
        ...pins,
        atPan: run.pan.pins,
        atZoom: run.zoom.pins,
        drawn: pins?.drawn ?? null,
        held: pins?.held ?? null,
        enough: drawn,
      },
    }),
    ...(run.zoomWarm === undefined ? {} : { zoomWarm: run.zoomWarm }),
    rate: rateReport(run.rate),
    lowestFps,
    budget: budget === undefined ? null : { id: budgetId, ...budget, passes },
    ...(run.theme === undefined ? {} : { theme: themeReport(budgets, run) }),
  };
}

/**
 * A part of the probe that runs alone, named by its flag.
 */
export type ProbePart =
  | "scenarios"
  | "writers"
  | "minimap"
  | "opening"
  | "toolbar"
  | "table"
  | "typing"
  | "shapeTyping"
  | "activity"
  | "panel"
  | "dock";

/**
 * The report of one part run alone, or null when the build has no story for it.
 */
async function partReport(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  part: ProbePart,
  budgets: unknown,
): Promise<Record<string, unknown> | null> {
  // Each part opens its own story and reports against the budgets it is held to.
  switch (part) {
    case "table":
      return await measureTableStory(page, url, ids).then((run) =>
        run === null ? null : tableReport(budgets, run)
      );
    case "typing":
      return await measureTypingStory(page, url, ids).then((run) =>
        run === null ? null : typingReport(budgets, run)
      );
    case "shapeTyping":
      return await measureShapeTypingStory(page, url, ids, PROBE_STORY).then((run) =>
        run === null ? null : shapeTypingReport(budgets, run, PROBE_BLOCKS)
      );
    case "toolbar":
      return await measureToolbarScenariosStory(page, url, ids).then((readings) =>
        readings === null ? null : toolbarScenarioReport(budgets, readings)
      );
    case "minimap":
      return await measureMinimap(page, url, ids).then((readings) =>
        readings === null ? null : minimapReport(budgets, readings)
      );
    case "opening":
      return await measureOpening(page, url, ids).then((readings) =>
        readings === null ? null : openingReport(budgets, readings)
      );
    case "writers":
      return await measureWritersStory(page, url, ids).then((run) =>
        run === null ? null : writersReport(budgets, run)
      );
    case "activity":
      return await measureActivityStory(page, url, ids).then((run) =>
        run === null ? null : activityReport(budgets, run)
      );
    case "panel":
      return await measurePanelStory(page, url, ids).then((run) =>
        run === null ? null : panelReport(budgets, run)
      );
    case "dock":
      return await measureDockPart(page, url, ids, budgets);
    case "scenarios":
      return await measureMixedStory(page, url, ids).then((readings) =>
        readings === null ? null : scenarioReport(budgets, readings)
      );
  }
}

/**
 * Runs only one part: the level of detail scenarios (`--scenarios`), the writers
 * (`--writers`), the Activity log (`--activity`) and the others, and answers that part's report.
 */
export async function runScenarios(
  headless: boolean,
  cpuSlowdown = 1,
  part: ProbePart = "scenarios",
  args: readonly string[] = Deno.args,
): Promise<Record<string, unknown>> {
  const build = new URL("../../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  const stages = stageRunOf(args);
  const server = serveFolder(build);
  const browser = await launchBrowser(headless, launchSwitches(args));
  try {
    const page = await probePage(browser, cpuSlowdown);
    // The scenarios alone read the GPU too, so their numbers are never compared blind.
    const renderer = await page.evaluate<string>(RENDERER);
    const displayHz = await page.evaluate<number>(DISPLAY_HZ);
    sayFacts(stages, renderer, displayHz, args.includes("--unthrottled"));
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(
        new URL("../../../benchmarks/budgets.json", import.meta.url),
      ),
    );
    const report = await runStage(
      stages,
      part,
      null,
      () => partReport(page, server.url, ids, part, budgets),
    );
    if (report === null && noStageHung(stages.records)) {
      throw new NotFoundError({ message: `the build has no story for ${part}` });
    }
    return {
      browser: `Edge ${browser.version()}`,
      renderer,
      displayHz,
      stages: stages.records,
      headless,
      cpuSlowdown,
      viewport: VIEWPORT,
      [part]: report,
    };
  } finally {
    await browser.close();
    await server.close();
  }
}
