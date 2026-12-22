/**
 * @module
 *
 * The measuring of the probe: the memory reading, the gesture set on the largest board and the reports of the boards beside it.
 */
import { delay } from "../../../packages/common/module.ts";
import {
  type BlockMeasurements,
  blockReport,
  measureBlockGestures,
  measureTyping,
} from "../blockProbe.ts";
import { budgetOf, type FrameStatistics } from "../frameStatistics.ts";
import {
  cameraMoved,
  cameraReport,
  type GestureMeasurement,
  measure,
  panGesture,
  zoomGesture,
} from "../gestureMeasure.ts";
import { measureMemory, MEMORY_STORY, memoryReport } from "../memoryProbe.ts";
import { measureTableCardTyping, measureTableTyping } from "../tableProbe.ts";
import { measureMermaidTyping, type MermaidTyping } from "../mermaidProbe.ts";
import { type MinimapReading, minimapReport } from "../minimapProbe.ts";
import { type OpeningReading, openingReport } from "../openingProbe.ts";
import { measureTableViewed, type ViewedGestures } from "../tableViewed.ts";
import { warmZoom } from "../styledReadings.ts";
import { serveFolder } from "../staticServer.ts";
import { DISPLAY_HZ, launchSwitches, RENDERER, sayFacts } from "../probeFacts.ts";
import { type RateReading, rateReport, rateSteady, withSetup } from "../refreshRate.ts";
import { measureStories, VIEWPORT } from "../storyMeasures.ts";
import { runStage, type StageRecord, type StageRun, stageRunOf } from "../probeStages.ts";
import { type ToolbarMeasurement, toolbarReport } from "../toolbarProbe.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "../storyPages.ts";
import { type ToolbarScenarioReading, toolbarScenarioReport } from "../toolbarScenarios.ts";
import { type ScenarioReading, scenarioReport } from "../scenarioProbe.ts";
import { type WritersMeasurement, writersReport } from "../writersProbe.ts";
import { type ActivityMeasurement, activityReport } from "../activityProbe.ts";
import { type PanelMeasurement, panelReport } from "../panelProbe.ts";
import { launchBrowser, type PlaywrightPage } from "../storybookPackages.ts";
import { InvalidOperationError, NotFoundError } from "../../../packages/validation/errors.ts";
import {
  BESIDE_BOARDS,
  budgetPasses,
  CAMERA_STEADY,
  FIT_BOARD,
  PROBE_BLOCKS,
  PROBE_BUDGET,
  PROBE_STORY,
  probePage,
  probeSession,
} from "./probeSetup.ts";
import {
  measureStyledStory,
  type StyledMeasurement,
  styledReport,
  tableViewedReport,
} from "./storyReports.ts";

/**
 * Opens the mixed 10,000 block story in a browser of its own, fits the board, lets it settle
 * and measures the memory of the page and its processes (memoryProbe.ts, #1123); null when the
 * build has no such story.
 */
export async function runMemory(
  headless: boolean,
  ids?: readonly string[],
  args: readonly string[] = Deno.args,
): Promise<Record<string, unknown> | null> {
  const build = new URL("../../../dist/storybook/static/", import.meta.url);
  const known = ids ?? storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!known.includes(MEMORY_STORY)) return null;
  const server = serveFolder(build);
  const browser = await launchBrowser(headless, launchSwitches(args));
  try {
    // A browser of its own, so the processes read are this board's and no other page's. The
    // board is fitted as the app opens it, left to settle, and only then read.
    const { page, session } = await probeSession(browser, 1);
    const phase = await openStory(
      page,
      storyUrl(server.url, MEMORY_STORY, "light"),
    );
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the story ${MEMORY_STORY} ended ${phase}` });
    }
    const blocks = await page.evaluate<number>(FIT_BOARD);
    if (blocks < 0) throw new NotFoundError({ message: "the story published no harness" });
    await page.waitForFunction(CAMERA_STEADY, undefined, {
      timeout: 10_000,
      polling: "raf",
    });
    await delay(2_000);
    const reading = await measureMemory(
      page,
      session,
      await browser.newBrowserCDPSession(),
      blocks,
    );
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(
        new URL("../../../benchmarks/budgets.json", import.meta.url),
      ),
    );
    return {
      browser: `Edge ${browser.version()}`,
      renderer: await page.evaluate<string>(RENDERER),
      headless,
      viewport: VIEWPORT,
      memory: memoryReport(budgets, reading),
    };
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * A gesture that was not measured: no frames, and the camera where it began.
 */
const UNMEASURED: GestureMeasurement = {
  frames: undefined,
  before: null,
  after: null,
  travel: null,
  pins: null,
};

/**
 * Pans and zooms the open board, drags and resizes on it and types into it, each step announced
 * and given its own time. A step that hangs leaves its reading out, and the report says so.
 */
async function measureGestureSet(page: PlaywrightPage, stages: StageRun) {
  // The setup is read once before the pan and once after the warm zoom, so no idle time comes
  // between the pan and the cold zoom (refreshRate.ts).
  const {
    result: { pan, zoom, warm },
    rate,
  } = await withSetup(page, async () => {
    const pan = await runStage(
      stages,
      "pan",
      UNMEASURED,
      () => measure(page, () => panGesture(page)),
    );
    const zoom = await runStage(
      stages,
      "zoom",
      UNMEASURED,
      () => measure(page, () => zoomGesture(page)),
    );
    // The warm reading beside the cold zoom (#2834); the budget reads the cold one.
    const warm = await runStage(stages, "zoom-warm", undefined, () => warmZoom(page, zoomGesture));
    return { pan, zoom, warm };
  });
  const gestures = await runStage(stages, "block-gestures", null, () => measureBlockGestures(page));
  const typing = await runStage(stages, "typing", [], () => measureTyping(page));
  // Before the table, beside the blocks (#1412).
  const mermaidTyping = await runStage<MermaidTyping | null>(
    stages,
    "mermaid-typing",
    null,
    () => measureMermaidTyping(page),
  );
  // Last, since the table it adds stays on the board (#1409).
  const tableTyping = await runStage(stages, "table-typing", [], () => measureTableTyping(page));
  const tableCardTyping = await runStage(
    stages,
    "table-card-typing",
    [],
    () => measureTableCardTyping(page),
  );
  const tableViewed = await runStage(
    stages,
    "table-viewed",
    null,
    () => measureTableViewed(page),
  );
  const onBlocks = gestures === null || mermaidTyping === null
    ? null
    : { ...gestures, typing, tableTyping, tableCardTyping, mermaidTyping };
  return { pan, zoom, zoomWarm: warm, onBlocks, tableViewed, rate };
}

/**
 * Runs the probe and answers its report.
 */
export async function runProbe(
  headless: boolean,
  cpuSlowdown = 1,
  args: readonly string[] = Deno.args,
): Promise<Record<string, unknown>> {
  const stages = stageRunOf(args);
  // The production build, served locally, is what is measured; the story must exist in it.
  const build = new URL("../../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!ids.includes(PROBE_STORY)) {
    throw new NotFoundError({ message: `the build has no story ${PROBE_STORY}` });
  }
  const server = serveFolder(build);
  const browser = await launchBrowser(headless, launchSwitches(args));
  try {
    const page = await probePage(browser, cpuSlowdown);
    const phase = await openStory(
      page,
      storyUrl(server.url, PROBE_STORY, "light"),
    );
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the story ended ${phase}` });
    }
    const blocks = await page.evaluate<number>(FIT_BOARD);
    if (blocks < 0) throw new NotFoundError({ message: "the story published no harness" });
    await page.waitForFunction(CAMERA_STEADY, undefined, {
      timeout: 10_000,
      polling: "raf",
    });
    const renderer = await page.evaluate<string>(RENDERER);
    const displayHz = await page.evaluate<number>(DISPLAY_HZ);
    sayFacts(stages, renderer, displayHz, args.includes("--unthrottled"));
    const gestures = await measureGestureSet(page, stages);
    const stories = await measureStories(server.url, ids, stages, {
      newPage: () => probePage(browser, cpuSlowdown),
      boards: BESIDE_BOARDS.map((board) => ({
        entry: board.entry,
        measure: (own: PlaywrightPage) => measureStyledStory(own, server.url, ids, board.story),
      })),
      memory: async () => (await runMemory(headless, ids, args))?.["memory"] ?? null,
    });
    return await report({
      blocks,
      browser: `Edge ${browser.version()}`,
      renderer,
      displayHz,
      headless,
      cpuSlowdown,
      stages: stages.records,
      ...gestures,
      ...stories,
    });
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * The report entries for the boards measured beside the largest one (BESIDE_BOARDS): each board's
 * reading against its own story, budget and fewest blocks, under its entry, and null for a board
 * that was not measured.
 */
export function besideBoardReports(
  budgets: unknown,
  measured: ReadonlyMap<string, StyledMeasurement | null>,
): Record<string, unknown> {
  return Object.fromEntries(BESIDE_BOARDS.map((board) => {
    const run = measured.get(board.entry) ?? null;
    return [
      board.entry,
      run === null ? null : styledReport(
        budgets,
        run,
        board.story,
        board.budget,
        board.minimumBlocks,
        board.pins === true ? board.minimumBlocks : undefined,
      ),
    ];
  }));
}

/**
 * The report: each gesture's statistics, the worst of them, and the budget beside it.
 */
export async function report(
  run: {
    blocks: number;
    browser: string;
    renderer: string;
    displayHz: number;
    headless: boolean;
    cpuSlowdown: number;
    stages: readonly StageRecord[];
    pan: GestureMeasurement;
    zoom: GestureMeasurement;
    zoomWarm: FrameStatistics | undefined;
    rate: RateReading;
    onBlocks: BlockMeasurements | null;
    tableViewed: ViewedGestures | null;
    toolbar: ToolbarMeasurement | null;
    toolbarScenarios: ToolbarScenarioReading[] | null;
    besides: ReadonlyMap<string, StyledMeasurement | null>;
    scenarios: ScenarioReading[] | null;
    writers: WritersMeasurement | null;
    activity: ActivityMeasurement | null;
    panel: PanelMeasurement | null;
    dock: Record<string, unknown> | null;
    minimap: MinimapReading[] | null;
    opening: OpeningReading[] | null;
    memory: unknown;
  },
): Promise<Record<string, unknown>> {
  const budgets: unknown = JSON.parse(
    await Deno.readTextFile(
      new URL("../../../benchmarks/budgets.json", import.meta.url),
    ),
  );
  const budget = budgetOf(budgets, PROBE_BUDGET);
  // The worst gesture is the reading: the lowest rate and the longest 95th percentile frame.
  const measured = [run.pan.frames, run.zoom.frames].filter((value) => value !== undefined);
  const lowestFps = measured.length === 2
    ? Math.min(...measured.map((value) => value.lowestFps))
    : 0;
  const p95FrameMs = Math.max(0, ...measured.map((value) => value.p95FrameMs));
  // A gesture that never moved the camera measured an idle page, so it is reported beside the
  // reading and the reading passes only when both gestures reached the canvas.
  const panMoved = cameraMoved(run.pan, false);
  const zoomMoved = cameraMoved(run.zoom, true);
  const passes = budgetPasses(budget, lowestFps, {
    blocks: run.blocks,
    panMoved,
    zoomMoved,
    rateSteady: rateSteady(run.rate),
  });
  return {
    story: PROBE_STORY,
    blocks: run.blocks,
    browser: run.browser,
    renderer: run.renderer,
    displayHz: run.displayHz,
    stages: run.stages,
    headless: run.headless,
    cpuSlowdown: run.cpuSlowdown,
    viewport: VIEWPORT,
    pan: { ...run.pan.frames, ...cameraReport(run.pan, false) },
    zoom: { ...run.zoom.frames, ...cameraReport(run.zoom, true) },
    zoomWarm: run.zoomWarm,
    rate: rateReport(run.rate),
    lowestFps,
    p95FrameMs,
    budget: budget === undefined ? null : { id: PROBE_BUDGET, ...budget, passes },
    blocksMeasured: run.onBlocks && blockReport(budgets, run.onBlocks, run.blocks, PROBE_BLOCKS),
    // The table sorted, filtered and grouped while the board pans (#1410).
    tableViewed: run.tableViewed && tableViewedReport(budgets, run.blocks, run.tableViewed),
    toolbar: run.toolbar === null ? null : toolbarReport(budgets, run.toolbar),
    toolbarScenarios: run.toolbarScenarios === null
      ? null
      : toolbarScenarioReport(budgets, run.toolbarScenarios),
    ...besideBoardReports(budgets, run.besides),
    scenarios: run.scenarios === null ? null : scenarioReport(budgets, run.scenarios),
    writers: run.writers === null ? null : writersReport(budgets, run.writers),
    activity: run.activity === null ? null : activityReport(budgets, run.activity),
    panel: run.panel === null ? null : panelReport(budgets, run.panel),
    dock: run.dock,
    minimap: run.minimap === null ? null : minimapReport(budgets, run.minimap),
    opening: run.opening === null ? null : openingReport(budgets, run.opening),
    memory: run.memory,
  };
}
