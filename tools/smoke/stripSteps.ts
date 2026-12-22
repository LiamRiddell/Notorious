/**
 * @module
 * The frame strip of Home to a board on the built app with the bridge slowed (#3313,
 * `stripPlan.ts`): the run slows the core's answers to the page, opens a board from Home as a
 * person does, keeps a picture of the page every few milliseconds while the page records the
 * rectangle of the board's landmarks in each animation frame, and reports each layout change after
 * a landmark first appeared. The pictures are written beside the report as `strip-<n>.png`.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Strip run
 *   participant Page as The app's page
 *   Run->>Page: wrap the bridge before the page's scripts, reload
 *   Run->>Page: arm the strip, press the board's card
 *   Page->>Page: each frame: landmark rectangles
 *   Run->>Page: a picture every few milliseconds
 *   Page-->>Run: the frames
 * ```
 */
import { join } from "@std/path";
import {
  dictionary,
  fieldsOf,
  type Infer,
  list,
  nullable,
  number,
  optional,
  read,
  text,
} from "@notorious/validation";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  IOError,
  TimeoutError,
} from "@notorious/validation/errors";
import type { RunningApp } from "./appProcess.ts";
import { appState } from "./everydaySteps.ts";
import { type PageDriver, pause, waitFor } from "./pageDriver.ts";
import { printLine } from "../terminal.ts";
import { notesCanvas, START_BOARD } from "./paintPlan.ts";
import { backToHome, importBoard } from "./paintSteps.ts";
import type { StepRecorder } from "./runReport.ts";
import type { ScratchLayout } from "./scratchFolders.ts";
import {
  BRIDGE_DELAY_MS,
  firstSeen,
  firstZoomReading,
  slowBridgeScript,
  STRIP_WATCH_MS,
  type StripFrame,
  stripProblems,
  stripScript,
  swapTiming,
} from "./stripPlan.ts";

/**
 * The name of the board the strip opens, and how many notes it holds, so its content takes a
 * moment to arrive.
 */
export const STRIP_BOARD = "Strip board";

/**
 * The notes of the board the strip opens.
 */
export const STRIP_BLOCKS = 200;

/**
 * How long between two pictures of the page, in milliseconds.
 */
export const PICTURE_PAUSE_MS = 40;

/**
 * The most pictures kept of one strip.
 */
export const MAX_PICTURES = 40;

/**
 * A rectangle as the page answers it.
 */
const RECTANGLE = fieldsOf({
  x: number({ min: -100_000, max: 100_000 }),
  y: number({ min: -100_000, max: 100_000 }),
  width: number({ min: 0, max: 100_000 }),
  height: number({ min: 0, max: 100_000 }),
});

/**
 * One landmark of one frame, as the page answers it.
 */
const LANDMARK = nullable(RECTANGLE);

/**
 * What the page answers once its strip is over.
 */
const STRIP_READING = fieldsOf({
  frames: list(
    fieldsOf({
      at: number({ min: 0, max: 86_400_000 }),
      landmarks: dictionary(LANDMARK, { max: 64 }),
      zoomText: optional(nullable(text({ max: 200 }))),
      zoomAlpha: nullable(number({ min: 0, max: 1 })),
      zoomSwapMs: nullable(number({ min: 0, max: 600_000 })),
    }),
    { max: 100_000 },
  ),
  shifts: list(
    fieldsOf({ at: number({ min: 0, max: 86_400_000 }), value: number({ min: 0, max: 1_000 }) }),
    { max: 10_000 },
  ),
});

/**
 * The script that reads the strip once it is over: null before.
 */
const READ_STRIP = `(() => {
  const strip = globalThis.notoriousStrip;
  if (strip === undefined || strip === null || strip.done !== true) return null;
  return { frames: strip.frames, shifts: strip.shifts };
})()`;

/**
 * What the strip run found.
 */
export interface StripReading {
  readonly frames: number;
  readonly pictures: number;
  readonly firstSeenMs: Readonly<Record<string, number>>;
  /**
   * What the zoom card showed in the first frame that had it: a percent or "skeleton" (#3372).
   */
  readonly firstZoomReading: string | null;
  /**
   * The least and most milliseconds the zoom card's number took to settle from a skeleton, as the
   * frames allow (#3575), or null when it was not seen swapping.
   */
  readonly swapLeastMs: number | null;
  readonly swapMostMs: number | null;
  readonly layoutShifts: number;
  readonly layoutShiftScore: number;
  readonly problems: readonly string[];
}

/**
 * Makes the bridge answer `BRIDGE_DELAY_MS` late from the next load of the page, and reloads the
 * page so the bridge the app makes holds the slowed functions, then waits for the app to answer.
 */
async function slowTheBridge(page: PageDriver): Promise<void> {
  await page.protocol("Page.enable");
  await page.protocol("Page.addScriptToEvaluateOnNewDocument", {
    source: slowBridgeScript(BRIDGE_DELAY_MS),
  });
  await page.protocol("Page.reload");
  await waitFor("the app after the reload", async () => {
    try {
      return (await appState(page)).vault === null ? null : true;
    } catch (error) {
      // The page answers nothing while it reloads; the wait asks again.
      return fallbackWhenExpected(error, null, IOError, TimeoutError);
    }
  }, 60_000);
}

/**
 * Reads how late the page's bridge answers now, in milliseconds.
 */
async function bridgeLateness(page: PageDriver): Promise<number> {
  const late = await page.evaluate(`(async () => {
    const start = performance.now();
    await window.bindings.notoriousRequest(JSON.stringify({ type: "request", id: 1, method: "app.state", params: {} }));
    return performance.now() - start;
  })()`);
  return read(number({ min: 0, max: 600_000 }), late, "the bridge's lateness");
}

/**
 * Takes pictures of the page until its strip is over or `MAX_PICTURES` are kept, and writes them.
 */
async function takePictures(page: PageDriver, folder: string): Promise<number> {
  await Deno.mkdir(folder, { recursive: true });
  let taken = 0;
  while (taken < MAX_PICTURES) {
    const bytes = await page.screenshot();
    await Deno.writeFile(join(folder, `strip-${String(taken).padStart(2, "0")}.png`), bytes);
    taken += 1;
    const done = await page.evaluate("globalThis.notoriousStrip?.done === true");
    if (done === true) break;
    await pause(PICTURE_PAUSE_MS);
  }
  return taken;
}

/**
 * Makes the fixture boards, slows the bridge, checks the slowdown took hold and goes back to Home.
 */
async function prepareStrip(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<void> {
  const page = app.page;
  // The start board is made first so Home has a card to go back to; the strip board is the one opened.
  await recorder.step(
    `import "${START_BOARD}"`,
    () => importBoard(page, layout, START_BOARD, notesCanvas(1, START_BOARD), 1),
  );
  await recorder.step(
    `import "${STRIP_BOARD}", ${STRIP_BLOCKS} notes`,
    () =>
      importBoard(
        page,
        layout,
        STRIP_BOARD,
        notesCanvas(STRIP_BLOCKS, STRIP_BOARD),
        STRIP_BLOCKS,
      ),
  );
  await recorder.step(`slow the bridge by ${BRIDGE_DELAY_MS} ms`, () => slowTheBridge(page));
  const late = await bridgeLateness(page);
  if (late < BRIDGE_DELAY_MS) {
    throw new InvalidOperationError({
      message: `the bridge answered in ${Math.round(late)} ms, not ${BRIDGE_DELAY_MS} ms late`,
    });
  }
  await backToHome(page);
}

/**
 * What the page recorded while the board opened, with the pictures taken.
 */
interface RawStrip {
  readonly pictures: number;
  readonly found: Infer<typeof STRIP_READING>;
}

/**
 * Opens the board from Home with the strip armed, takes pictures and reads what the page recorded.
 */
async function openAndRead(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<RawStrip> {
  const page = app.page;
  const folder = join(layout.root, "strip");
  return await recorder.step("open the board from Home, with the strip", async () => {
    const card = await waitFor(
      `the card of "${STRIP_BOARD}" on Home`,
      () => page.elementCenter('button, a, [role="link"], [role="button"]', STRIP_BOARD),
      60_000,
    );
    await page.evaluate(stripScript(STRIP_WATCH_MS));
    await page.click(card);
    const pictures = await takePictures(page, folder);
    const found = await waitFor(
      "the strip to end",
      async () => await page.evaluate(READ_STRIP),
      STRIP_WATCH_MS + 10_000,
    );
    return { pictures, found: read(STRIP_READING, found, "the strip") };
  });
}

/**
 * Turns what the page recorded into the run's reading, with the strip's problems.
 */
function summarizeStrip(reading: RawStrip): StripReading {
  const frames = reading.found.frames.map((frame): StripFrame => ({
    at: frame.at,
    landmarks: frame.landmarks,
    zoomText: frame.zoomText,
    zoomAlpha: frame.zoomAlpha,
    zoomSwapMs: frame.zoomSwapMs,
  }));
  const swap = swapTiming(frames);
  return {
    frames: frames.length,
    pictures: reading.pictures,
    firstSeenMs: firstSeen(frames),
    firstZoomReading: firstZoomReading(frames),
    swapLeastMs: swap === null ? null : Math.round(swap.leastMs),
    swapMostMs: swap === null ? null : Math.round(swap.mostMs),
    layoutShifts: reading.found.shifts.length,
    layoutShiftScore: Math.round(
      reading.found.shifts.reduce((sum, shift) => sum + shift.value, 0) * 10_000,
    ) / 10_000,
    problems: stripProblems(frames),
  };
}

/**
 * Makes the fixture, slows the bridge, opens the board from Home with the strip armed and reads
 * what the page recorded. The strip's problems are recorded as the run's.
 */
export async function measureStrip(
  app: RunningApp,
  layout: ScratchLayout,
  recorder: StepRecorder,
): Promise<StripReading> {
  await prepareStrip(app, layout, recorder);
  const result = summarizeStrip(await openAndRead(app, layout, recorder));
  printLine(`strip: ${JSON.stringify(result)}`);
  return result;
}
