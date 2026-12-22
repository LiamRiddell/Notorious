/**
 * @module
 *
 * What every probe run starts from: the story and budget, the camera, the boards measured beside the largest, and the page and session a probe opens.
 */
import { rememberSession } from "../typingProfile.ts";
import { type ProtocolSession } from "../memoryProbe.ts";
import { KIND_BOARD_LIST } from "../kindBoards.ts";
import { VIEWPORT } from "../storyMeasures.ts";
import * as lift from "../stickyLiftProbe.ts";
import { LINK_CARDS_BOARD } from "../linkCardsProbe.ts";
import { LATER_BOARDS } from "../besideBoards.ts";
import { type PlaywrightBrowser, type PlaywrightPage } from "../storybookPackages.ts";
import {
  CLIPPED_BUDGET,
  CLIPPED_STORY,
  LINKS_BLOCKS,
  LINKS_BUDGET,
  LINKS_STORY,
  SHAPES_BUDGET,
  SHAPES_STORY,
  STAMPS_STORY,
  STYLED_BUDGET,
  STYLED_STORY,
  TURNED_BUDGET,
  TURNED_STORY,
} from "../besideStories.ts";

/**
 * The story measured: the generated board of 10,000 blocks.
 */
export const PROBE_STORY = "canvas-board--largest-board";

/**
 * The budget the probe measures.
 */
export const PROBE_BUDGET = "canvas.pan-zoom.fps";

/**
 * Turns off Storybook's highlight helper before the page starts: it watches the story for any
 * change to the page and then reads the computed style of every element, which no Notorious
 * window does, so leaving it on would measure Storybook rather than the board.
 */
export const NO_STORYBOOK_HIGHLIGHT = "globalThis.__STORYBOOK_HIGHLIGHT_INITIALIZED = true;";

/**
 * Fits the board to the screen and answers how many blocks it has. The story's play function
 * runs first and leaves the board panned to its corner and zoomed in, where only part of the
 * screen holds cards; the probe measures the whole board on screen, as the app opens it.
 */
export const FIT_BOARD = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return -1;
  harness.fitBoard();
  return harness.blocks().length;
})()`;

/**
 * A script for the page that is true once the camera has kept still for six frames, as the
 * fitting glide ends.
 */
export const CAMERA_STEADY = `(() => {
  const camera = globalThis.notoriousStoryHarness?.camera();
  const key = camera === undefined ? "" : [camera.x, camera.y, camera.zoom].join(",");
  const state = globalThis.notoriousProbeSteady ??= { key: "", frames: 0 };
  state.frames = key !== "" && key === state.key ? state.frames + 1 : 0;
  state.key = key;
  return state.frames >= 6;
})()`;

/**
 * The board size the budget is measured at, in blocks.
 */
export const PROBE_BLOCKS = 10_000;

/**
 * The generated board of 1,000 blocks (#1382), panned and zoomed against the largest board's
 * budget, since the 0.8.0 goal holds `canvas.pan-zoom.fps` on 1,000 and on 10,000 blocks.
 */
export const THOUSAND_STORY = "canvas-board--large-board";

/**
 * The board size the 1,000-block reading counts at, in blocks.
 */
export const THOUSAND_BLOCKS = 1_000;

/**
 * A board the probe pans and zooms beside the largest one: the report entry its reading fills,
 * its story, the budget the reading is held to and the fewest blocks a reading of it counts at.
 */
export interface BesideBoard {
  readonly entry: string;
  readonly story: string;
  readonly budget: string;
  readonly minimumBlocks: number;
  /**
   * Set for a board with a comment pin on each of its blocks: a reading of it counts only when the
   * pins were on the page and drawn (pinsDrawn.ts).
   */
  readonly pins?: true;
}

/**
 * Every board panned and zoomed beside the largest one, in the order the probe opens them, each
 * one an entry of the report that fails the run when its budget is missed.
 */
export const BESIDE_BOARDS: readonly BesideBoard[] = Object.freeze([
  {
    entry: "thousandBlocks",
    story: THOUSAND_STORY,
    budget: PROBE_BUDGET,
    minimumBlocks: THOUSAND_BLOCKS,
  },
  { entry: "styled", story: STYLED_STORY, budget: STYLED_BUDGET, minimumBlocks: PROBE_BLOCKS },
  { entry: "links", story: LINKS_STORY, budget: LINKS_BUDGET, minimumBlocks: LINKS_BLOCKS },
  { entry: "shapes", story: SHAPES_STORY, budget: SHAPES_BUDGET, minimumBlocks: PROBE_BLOCKS },
  { entry: "turned", story: TURNED_STORY, budget: TURNED_BUDGET, minimumBlocks: PROBE_BLOCKS },
  { entry: "stamps", story: STAMPS_STORY, budget: PROBE_BUDGET, minimumBlocks: PROBE_BLOCKS },
  { entry: "clipped", story: CLIPPED_STORY, budget: CLIPPED_BUDGET, minimumBlocks: PROBE_BLOCKS },
  ...[lift.STICKY_LIFT_BOARD, LINK_CARDS_BOARD, ...LATER_BOARDS],
  ...KIND_BOARD_LIST,
]);

/**
 * Whether a reading meets the budget. It counts only when it measured what the budget names:
 * a board of PROBE_BLOCKS blocks or more, panned and zoomed for real (a gesture that never
 * moved the camera measured an idle page). A missing budget or a reading that is not finite
 * never passes.
 */
export function budgetPasses(
  budget: { readonly limit: number; readonly kind: "min" | "max" } | undefined,
  reading: number,
  measured: {
    readonly blocks: number;
    readonly panMoved: boolean;
    readonly zoomMoved: boolean;
    readonly rateSteady: boolean;
  },
  minimumBlocks = PROBE_BLOCKS,
): boolean {
  if (budget === undefined || !Number.isFinite(reading)) return false;
  if (
    !(measured.blocks >= minimumBlocks) || !measured.panMoved ||
    !measured.zoomMoved || !measured.rateSteady
  ) {
    return false;
  }
  return budget.kind === "min" ? reading >= budget.limit : reading <= budget.limit;
}

/**
 * A page for the probe on a new context of `browser`: the probe's screen, Storybook's highlight
 * helper off before any page starts, and the processor slowed `cpuSlowdown` times.
 */
export async function probePage(
  browser: PlaywrightBrowser,
  cpuSlowdown: number,
): Promise<PlaywrightPage> {
  return (await probeSession(browser, cpuSlowdown)).page;
}

/**
 * Like `probePage`, with the page's developer tools session too.
 */
export async function probeSession(
  browser: PlaywrightBrowser,
  cpuSlowdown: number,
): Promise<{ page: PlaywrightPage; session: ProtocolSession }> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const session = rememberSession(page, await context.newCDPSession(page));
  // The script reaches the story's page only once the session listens to the page (#1409):
  // without it Storybook's highlight helper ran, reading the style of every element per change.
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source: NO_STORYBOOK_HIGHLIGHT });
  // A slower processor, as Chromium's developer tools emulate it, shows what a weaker laptop
  // feels; 1 measures this machine as it is.
  if (cpuSlowdown > 1) await session.send("Emulation.setCPUThrottlingRate", { rate: cpuSlowdown });
  return { page, session };
}

/**
 * The processor slowdown asked for with `--cpu-slowdown=N`: a whole number from 1 to 20, and 1
 * for anything else.
 */
export function cpuSlowdownOf(args: readonly string[]): number {
  const given = args.find((arg) => arg.startsWith("--cpu-slowdown="))?.slice(15) ?? "";
  const rate = /^[0-9]{1,2}$/.test(given) ? Number(given) : 1;
  return rate >= 1 && rate <= 20 ? rate : 1;
}
