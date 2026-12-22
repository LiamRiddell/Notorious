/**
 * @module
 * The context toolbar's frame scenarios (#94), on the 10,000 block board with the toolbar drawn
 * (TOOLBAR_STORY): pan and Ctrl wheel zoom with one block selected; the same with every block
 * selected (Ctrl+A); someone else moving the selected block 20 times a second; an arrow held
 * with the selection, nudging it; and fifteen others' cursors moving every frame over the board
 * with every block selected (#1312). Each records the lowest frame rate over any second, the
 * toolbar's React draws per frame (none allowed while the view pans or zooms) and the toolbar's
 * own time per frame: the presenter placing and showing it (`ToolbarState.workMs`) and React
 * drawing it (`toolbarRenderMs`). Each is held to `canvas.pan-zoom.fps` and to
 * `canvas.context-toolbar.frame`, 0.5 ms a frame. The cursors' scenario also reads how often the
 * overlay was built and painted in the frames the cursors alone asked for, and passes only when it
 * was in none: moving cursors draw their own layer, never the selection's 2,000 outlines again.
 * Run by `deno task storybook:perf`, or alone with `--toolbar`; a missed budget ends the run with
 * code 1.
 */
import { delay } from "../../packages/common/module.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import { recordFrames } from "./probeGestures.ts";
import { fallbackWhenTimedOut, type PlaywrightPage } from "./storybookPackages.ts";

/**
 * The budget the toolbar's time per frame is held to.
 */
export const TOOLBAR_FRAME_BUDGET = "canvas.context-toolbar.frame";

/**
 * The budget every scenario's lowest frame rate is held to.
 */
export const FPS_BUDGET = "canvas.pan-zoom.fps";

/**
 * The scenarios, in the order they run.
 */
export const TOOLBAR_SCENARIOS = [
  "one-selected-pan",
  "one-selected-zoom",
  "all-selected-pan",
  "all-selected-zoom",
  "remote-moves",
  "arrow-held",
  "all-selected-peers",
] as const;

/**
 * One scenario.
 */
export type ToolbarScenario = (typeof TOOLBAR_SCENARIOS)[number];

/**
 * How someone else moves the selected block: every 50 ms, 20 times a second.
 */
export const REMOTE_MOVE_MS = 50;

/**
 * How long the remote moves, the held arrow and the moving cursors last, in milliseconds.
 */
export const HELD_MS = 2_000;

/**
 * How many others' cursors move over the board in the cursors' scenario: the 15 writers the
 * collaboration budget is set for.
 */
export const MOVING_PEERS = 15;

/**
 * The scenarios in which the view moves: the toolbar may not draw in React during them.
 */
const VIEW_MOVES: ReadonlySet<ToolbarScenario> = new Set([
  "one-selected-pan",
  "one-selected-zoom",
  "all-selected-pan",
  "all-selected-zoom",
]);

/**
 * The toolbar's counters, read on the page: its React draws, how long they took and how long the
 * presenter has spent, all told.
 */
export interface ToolbarCounters {
  readonly renders: number;
  readonly renderMs: number;
  readonly workMs: number;
}

/**
 * What one scenario measured.
 */
export interface ToolbarScenarioReading {
  readonly scenario: ToolbarScenario;
  readonly frames: FrameStatistics | undefined;
  /**
   * The toolbar's React draws per frame drawn.
   */
  readonly rendersPerFrame: number;
  /**
   * The toolbar's own time per frame drawn, in milliseconds.
   */
  readonly toolbarMsPerFrame: number;
  /**
   * Whether the toolbar showed before the scenario: a scenario run without it proves nothing.
   */
  readonly shownBefore: boolean;
  /**
   * What the overlay cost in the frames others' cursors alone asked for, read in the cursors'
   * scenario only.
   */
  readonly overlay?: OverlayReading;
}

/**
 * The scene's frame counters, read on the page (#1312): the frames that drew the board, the times
 * the overlay's frame was built and its canvas painted, and the frames that drew others' cursors.
 */
export interface OverlayCounters {
  readonly boardFrames: number;
  readonly overlayFrames: number;
  readonly overlayPaints: number;
  readonly peerFrames: number;
}

/**
 * What the overlay cost in the frames that drew only others' cursors (#1312): how many such
 * frames there were, and the overlay's builds and paints beyond the board's own frames, per such
 * frame. Both are 0 when moving cursors leave the overlay alone, and 1 when every frame rebuilt
 * and painted it.
 */
export interface OverlayReading {
  readonly peerOnlyFrames: number;
  readonly buildsPerPeerFrame: number;
  readonly paintsPerPeerFrame: number;
}

/**
 * The toolbar's counters between two readings, per frame: draws and time, or Infinity for each
 * when a reading is missing or there were no frames, so nothing measured never passes.
 */
export function perFrame(
  before: ToolbarCounters | null,
  after: ToolbarCounters | null,
  frames: number,
): { readonly rendersPerFrame: number; readonly toolbarMsPerFrame: number } {
  const none = {
    rendersPerFrame: Number.POSITIVE_INFINITY,
    toolbarMsPerFrame: Number.POSITIVE_INFINITY,
  };
  if (
    before === null || after === null ||
    !(Number.isFinite(frames) && frames > 0)
  ) return none;
  const renders = after.renders - before.renders;
  const ms = after.renderMs - before.renderMs + after.workMs - before.workMs;
  if (
    !Number.isFinite(renders) || renders < 0 || !Number.isFinite(ms) || ms < 0
  ) return none;
  return { rendersPerFrame: renders / frames, toolbarMsPerFrame: ms / frames };
}

/**
 * The overlay's cost in the frames others' cursors alone asked for, between two readings of the
 * scene's counters (#1312). A frame that drew the board drew the overlay too, so those are taken
 * out; the cursors' frames that remain are the ones the cursors alone asked for. Infinity for
 * each when a reading is missing, a counter went back or broke, or no such frame was drawn, so
 * nothing measured never passes.
 */
export function overlayPerPeerFrame(
  before: OverlayCounters | null,
  after: OverlayCounters | null,
): OverlayReading {
  const none = {
    peerOnlyFrames: 0,
    buildsPerPeerFrame: Number.POSITIVE_INFINITY,
    paintsPerPeerFrame: Number.POSITIVE_INFINITY,
  };
  if (before === null || after === null) return none;
  const grew = (key: keyof OverlayCounters) => {
    const change = after[key] - before[key];
    return Number.isFinite(change) && change >= 0 ? change : Number.NaN;
  };
  const board = grew("boardFrames");
  const peerOnlyFrames = grew("peerFrames") - board;
  const builds = Math.max(0, grew("overlayFrames") - board);
  const paints = Math.max(0, grew("overlayPaints") - board);
  if (!(peerOnlyFrames > 0) || !Number.isFinite(builds) || !Number.isFinite(paints)) return none;
  return {
    peerOnlyFrames,
    buildsPerPeerFrame: builds / peerOnlyFrames,
    paintsPerPeerFrame: paints / peerOnlyFrames,
  };
}

/**
 * The scene's counters read on the page just before and just after others' cursors moved.
 */
export interface PeerCounters {
  readonly before: OverlayCounters | null;
  readonly after: OverlayCounters | null;
}

/**
 * The overlay's cost from `counted`, the page's answer to the cursors' script: nothing measured
 * when it is missing.
 */
export function overlayOfPeers(counted: PeerCounters | null): OverlayReading {
  return overlayPerPeerFrame(counted?.before ?? null, counted?.after ?? null);
}

/**
 * Whether a reading's overlay cost passes: only the cursors' scenario reads it, and it passes when
 * the overlay was neither built nor painted in any frame the cursors alone asked for (#1312).
 */
function overlayLeftAlone(reading: ToolbarScenarioReading): boolean {
  if (reading.scenario !== "all-selected-peers") return true;
  const overlay = reading.overlay;
  return overlay !== undefined && overlay.peerOnlyFrames > 0 &&
    overlay.buildsPerPeerFrame === 0 && overlay.paintsPerPeerFrame === 0;
}

/**
 * The budgets each reading is held to, with whether it passes: the lowest frame rate against
 * FPS_BUDGET and the toolbar's time per frame against TOOLBAR_FRAME_BUDGET. A reading passes only
 * when the toolbar showed before it, frames were drawn, when the view moved, the toolbar drew in
 * React not once, and, with others' cursors moving, the overlay was left alone in their frames.
 */
export function toolbarScenarioBudgets(
  budgets: unknown,
  readings: readonly ToolbarScenarioReading[],
): Record<string, unknown>[] {
  const fps = budgetOf(budgets, FPS_BUDGET);
  const frame = budgetOf(budgets, TOOLBAR_FRAME_BUDGET);
  const inside = (budget: typeof fps, reading: number) =>
    budget !== undefined && Number.isFinite(reading) &&
    (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
  // Each reading counts only when the toolbar was there, frames were drawn and a moving view
  // drew no toolbar in React; then each budget is checked against its own reading.
  return readings.flatMap((reading) => {
    const quiet = !VIEW_MOVES.has(reading.scenario) ||
      reading.rendersPerFrame === 0;
    const counted = reading.shownBefore && (reading.frames?.frames ?? 0) > 0 &&
      quiet && overlayLeftAlone(reading);
    const lowest = reading.frames?.lowestFps ?? Number.NaN;
    return [
      {
        id: FPS_BUDGET,
        scenario: reading.scenario,
        ...fps,
        reading: lowest,
        passes: counted && inside(fps, lowest),
      },
      {
        id: TOOLBAR_FRAME_BUDGET,
        scenario: reading.scenario,
        ...frame,
        reading: reading.toolbarMsPerFrame,
        passes: counted && inside(frame, reading.toolbarMsPerFrame),
      },
    ];
  });
}

/**
 * The scenarios' report: the readings and every budget beside them.
 */
export function toolbarScenarioReport(
  budgets: unknown,
  readings: readonly ToolbarScenarioReading[],
): Record<string, unknown> {
  return { readings, budgets: toolbarScenarioBudgets(budgets, readings) };
}

/**
 * A script for the page that answers the toolbar's counters, or null without the harness.
 */
const COUNTERS = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  return {
    renders: harness.toolbarRenders(),
    renderMs: harness.toolbarRenderMs(),
    workMs: harness.toolbar().workMs,
  };
})()`;

/**
 * A script for the page that answers the scene's frame counters (#1312), or null without the
 * harness.
 */
const OVERLAY_COUNTERS = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  return {
    boardFrames: harness.boardFrames(),
    overlayFrames: harness.overlayFrames(),
    overlayPaints: harness.overlayPaints(),
    peerFrames: harness.peerFrames(),
  };
})()`;

/**
 * A script for the page that has MOVING_PEERS others' cursors circle over the screen for HELD_MS,
 * each sent a new point every frame, and then leave (#1312). It answers the scene's counters read
 * just before and just after the moves, or null without the harness. The first presence names the
 * person's own session, which the overlay reads for whose locks to leave out, so it is sent, and
 * drawn, before the first reading.
 */
const PEERS_MOVING = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  const counters = () => ${OVERLAY_COUNTERS};
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const peersAt = (step) => Array.from({ length: ${MOVING_PEERS} }, (_, index) => ({
    session: "probe-peer-" + index,
    name: "Writer " + (index + 1),
    kind: index % 5 === 4 ? "agent" : "person",
    cursor: {
      x: 200 + (index % 5) * 240 + Math.cos(step / 8 + index) * 90,
      y: 200 + Math.floor(index / 5) * 200 + Math.sin(step / 8 + index) * 90,
    },
  }));
  harness.peers(peersAt(0));
  await frame();
  await frame();
  const before = counters();
  const started = performance.now();
  let step = 0;
  while (performance.now() - started < ${HELD_MS}) {
    step++;
    harness.peers(peersAt(step));
    await frame();
  }
  const after = counters();
  harness.peers([]);
  return { before, after };
})()`;

/**
 * A script for the page that is true once the toolbar shows.
 */
const SHOWN = "globalThis.notoriousStoryHarness?.toolbar().visible === true";

/**
 * A script for the page that selects every block, as Ctrl+A does.
 */
const SELECT_ALL = `(() => {
  globalThis.notoriousStoryHarness?.run("board.selection.all", {});
  return true;
})()`;

/**
 * A script for the page that has someone else move the selected block every REMOTE_MOVE_MS for
 * HELD_MS, a few units each way.
 */
const REMOTE_MOVES = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  const id = harness?.selection()[0];
  const block = id === undefined ? undefined : harness.block(id);
  if (block === undefined) return false;
  const moves = Math.round(${HELD_MS} / ${REMOTE_MOVE_MS});
  for (let move = 1; move <= moves; move++) {
    harness.remote([{ command: "board.block.move", input: { id, x: block.x + (move % 2) * 4, y: block.y } }]);
    await new Promise((resolve) => setTimeout(resolve, ${REMOTE_MOVE_MS}));
  }
  return true;
})()`;

/**
 * Waits for the toolbar to show again after a scenario, and a moment more, so the next starts
 * with it shown; answers whether it did.
 */
async function settled(page: PlaywrightPage): Promise<boolean> {
  const shown = await page.waitForFunction(SHOWN, undefined, {
    timeout: 5_000,
    polling: "raf",
  })
    .then(() => true, (error: unknown) => fallbackWhenTimedOut(error, false));
  await delay(200);
  return shown;
}

/**
 * Runs one scenario's `gesture`, recording the frames and the toolbar's counters around it.
 */
async function measured(
  page: PlaywrightPage,
  scenario: ToolbarScenario,
  gesture: () => Promise<void>,
): Promise<ToolbarScenarioReading> {
  const shownBefore = await settled(page);
  const before = await page.evaluate<ToolbarCounters | null>(COUNTERS);
  const frames = await recordFrames(page, gesture);
  const after = await page.evaluate<ToolbarCounters | null>(COUNTERS);
  return {
    scenario,
    frames,
    shownBefore,
    ...perFrame(before, after, frames?.frames ?? 0),
  };
}

/**
 * A second of middle button panning round a small circle in the middle of the screen.
 */
async function pan(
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
 * A second of Ctrl wheel zooming, in and back out, one notch every 40 ms.
 */
async function zoom(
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
 * The right arrow held for HELD_MS, the key repeating every 33 ms as a keyboard's does.
 */
async function arrowHeld(page: PlaywrightPage): Promise<void> {
  const started = performance.now();
  while (performance.now() - started < HELD_MS) {
    await page.keyboard.down("ArrowRight");
    await delay(33);
  }
  await page.keyboard.up("ArrowRight");
}

/**
 * Runs every scenario on the page, which shows TOOLBAR_STORY with its play finished (a block
 * selected and the toolbar shown), and answers their readings.
 */
export async function measureToolbarScenarios(
  page: PlaywrightPage,
  viewport: { readonly width: number; readonly height: number },
): Promise<ToolbarScenarioReading[]> {
  const middle = { x: viewport.width / 2, y: viewport.height / 2 };
  const readings: ToolbarScenarioReading[] = [];
  // First the one selected block: pan, zoom, someone else's moves and a held arrow key.
  readings.push(
    await measured(page, "one-selected-pan", () => pan(page, middle)),
  );
  readings.push(
    await measured(page, "one-selected-zoom", () => zoom(page, middle)),
  );
  readings.push(
    await measured(
      page,
      "remote-moves",
      async () => void await page.evaluate(REMOTE_MOVES),
    ),
  );
  readings.push(await measured(page, "arrow-held", () => arrowHeld(page)));
  // Then every block selected, with the same pan and zoom.
  await page.evaluate<boolean>(SELECT_ALL);
  readings.push(
    await measured(page, "all-selected-pan", () => pan(page, middle)),
  );
  readings.push(
    await measured(page, "all-selected-zoom", () => zoom(page, middle)),
  );
  // Last, others' cursors moving over every block selected, the overlay's counters read just
  // around their moves.
  let counted: PeerCounters | null = null;
  const peers = await measured(page, "all-selected-peers", async () => {
    counted = await page.evaluate<PeerCounters | null>(PEERS_MOVING);
  });
  readings.push({ ...peers, overlay: overlayOfPeers(counted) });
  return readings;
}
