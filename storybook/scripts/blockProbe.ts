/**
 * @module
 * The block half of the performance probe (performanceProbe.ts), on the 10,000 block board: a
 * note dragged with the whole board on screen and again at 100% where the kit's cards are
 * drawn, a note resized by its right handle at 100% (the canvas.drag.fps and canvas.resize.fps
 * budgets), and digits typed into a note of 400 lines being edited at 5% and at 400%
 * (canvas.keystroke) while the real Solve Engine works the note out in a worker and its answers
 * come back to the page (solveProbe.ts, #1502), and keys typed into a cell of a table of 1,000
 * rows (tableProbe.ts, #1409) and into a Mermaid diagram's source as its drawing follows
 * (mermaidProbe.ts, #1412) at the same zooms. Each reading
 * counts only when the gesture did what it should: the block moved, the block's width changed, the
 * keys were measured, and for the note an answer from Solve came back.
 */
import { delay } from "../../packages/common/module.ts";
import type { TypingProfile } from "./typingProfile.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import {
  KEYSTROKES,
  type KeystrokeStatistics,
  keystrokeStatistics,
  typeMeasured,
} from "./keystrokeProbe.ts";
import {
  answered,
  noteFirstLineScript,
  openProbeNote,
  PROBE_DIGITS,
  solveCounts,
  solveDuring,
  type SolveReading,
  typedIntoFirstLine,
} from "./solveProbe.ts";
import {
  blockChanged,
  blockPointScript,
  blockScript,
  dragGesture,
  nearestBlockScript,
  type PagePoint,
  type ProbeBlock,
  recordFrames,
  resizeGesture,
  showBlockScript,
} from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";

/**
 * The zooms keys are typed at: the furthest out an edit stays readable to the probe, and the
 * furthest in an edit brings text.
 */
export const KEYSTROKE_ZOOMS: readonly number[] = Object.freeze([0.05, 4]);

/**
 * One drag or resize: its frames, and whether it changed the block.
 */
export interface BlockGesture {
  readonly frames: FrameStatistics | undefined;
  readonly changed: boolean;
}

/**
 * Typing at one zoom.
 */
export interface ZoomTyping {
  readonly zoom: number;
  readonly statistics: KeystrokeStatistics | undefined;
  /**
   * What Solve did while the keys were typed: the notes sent to it, the answers that came back to
   * the page, the texts a newer one overtook and the work-outs that failed (#1502). Only typing
   * into a note has it.
   */
  readonly solve?: SolveReading;
  /**
   * Where the time of each key went, with `--profile` (#2835).
   */
  readonly profile?: TypingProfile;
}

/**
 * Everything the block half measured.
 */
export interface BlockMeasurements {
  readonly dragFar: BlockGesture;
  readonly dragNear: BlockGesture;
  readonly resizeNear: BlockGesture;
  readonly typing: readonly ZoomTyping[];
  /**
   * Typing into a cell of a table at its limit of 1,000 rows and 50 columns (#1409).
   */
  readonly tableTyping: readonly ZoomTyping[];
  /**
   * Typing into a field of a card of the same table shown as cards (#1428).
   */
  readonly tableCardTyping: readonly ZoomTyping[];
  /**
   * Typing into a Mermaid diagram's source as its drawing follows (#1412), and the keys of a
   * person who pauses long enough for a drawing between keys, reported beside the budget.
   */
  readonly mermaidTyping: {
    readonly typing: readonly ZoomTyping[];
    readonly pausing: ZoomTyping;
  };
}

/**
 * Answers a page script's value, failing with `what` when it is null.
 */
async function needed<Value>(
  page: PlaywrightPage,
  script: string,
  what: string,
): Promise<Value> {
  const value = await page.evaluate<Value | null>(script);
  if (value === null || value === false) {
    throw new NotFoundError({ message: `the probe found no ${what}` });
  }
  return value;
}

/**
 * Runs one gesture on block `id` from the point `where` names, and answers what it measured.
 */
async function gestureOn(
  page: PlaywrightPage,
  id: string,
  gesture: "drag" | "resize",
): Promise<BlockGesture> {
  const where = gesture === "drag" ? "middle" : "right-handle";
  // A block's handles show only while it is selected: a press on its middle selects it first, as
  // a person does, so the handle the gesture presses is there to be found.
  // A block a drag left selected keeps its handles: pressing it again would open its editor.
  const selected = gesture === "resize" && await page.evaluate<boolean>(
    `globalThis.notoriousStoryHarness?.selection().includes(${JSON.stringify(id)}) === true`,
  );
  if (gesture === "resize" && !selected) {
    const middle = await needed<PagePoint>(page, blockPointScript(id, "middle"), `middle of ${id}`);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.up();
    await delay(200);
  }
  const from = await needed<PagePoint>(
    page,
    blockPointScript(id, where),
    `${where} of ${id}`,
  );
  const before = await page.evaluate<ProbeBlock | null>(blockScript(id));
  const frames = await recordFrames(
    page,
    () => gesture === "drag" ? dragGesture(page, from) : resizeGesture(page, from),
  );
  const after = await page.evaluate<ProbeBlock | null>(blockScript(id));
  return { frames, changed: blockChanged(before, after, gesture) };
}

/**
 * Drags a note near the middle with the whole board on screen, then shows one at 100% and
 * drags it and resizes it by its right handle.
 */
export async function measureBlockGestures(page: PlaywrightPage): Promise<{
  readonly dragFar: BlockGesture;
  readonly dragNear: BlockGesture;
  readonly resizeNear: BlockGesture;
}> {
  const far = await needed<string>(
    page,
    nearestBlockScript("note"),
    "note near the middle",
  );
  const dragFar = await gestureOn(page, far, "drag");
  const near = await needed<string>(
    page,
    nearestBlockScript("note"),
    "note near the middle",
  );
  await needed<boolean>(page, showBlockScript(near, 1), `${near} at 100%`);
  // The kit draws at most four new cards a frame; let the screen fill before measuring.
  await delay(600);
  const dragNear = await gestureOn(page, near, "drag");
  await delay(300);
  const resizeNear = await gestureOn(page, near, "resize");
  return { dragFar, dragNear, resizeNear };
}

/**
 * Adds the 400 line note, opens its first line for an edit with Solve working the note out, then
 * types digits into it at each of KEYSTROKE_ZOOMS, measuring each key and what Solve answered
 * meanwhile, and leaves with Escape (#1502).
 */
export async function measureTyping(
  page: PlaywrightPage,
  profiled?: (type: () => Promise<unknown[]>) => Promise<{
    readonly times: unknown[];
    readonly profile: TypingProfile | undefined;
  }>,
): Promise<ZoomTyping[]> {
  const id = await openProbeNote(page, async (note) => {
    await needed<boolean>(page, showBlockScript(note, 1), `${note} at 100%`);
  });
  // At each zoom, wait for the view to settle and measure the keystrokes typed there.
  const typing: ZoomTyping[] = [];
  for (const zoom of KEYSTROKE_ZOOMS) {
    await needed<boolean>(
      page,
      showBlockScript(id, zoom),
      `${id} at ${zoom * 100}%`,
    );
    await delay(600);
    const before = await solveCounts(page);
    const run = profiled === undefined
      ? { times: await typeMeasured(page, PROBE_DIGITS), profile: undefined }
      : await profiled(() => typeMeasured(page, PROBE_DIGITS));
    const times = run.times;
    const solve = solveDuring(before, await solveCounts(page));
    // The digits must have reached the note on the board, or the keys measured nothing.
    const typed = typedIntoFirstLine(await page.evaluate<unknown>(noteFirstLineScript()));
    typing.push({
      zoom,
      statistics: typed ? keystrokeStatistics(times) : undefined,
      ...(solve === undefined ? {} : { solve }),
      ...(run.profile === undefined ? {} : { profile: run.profile }),
    });
  }
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  return typing;
}

/**
 * The lowest frame rate of gestures that each did what it should, or 0 when any did not or
 * measured nothing, so a gesture that never reached the block can never pass.
 */
export function lowestOf(gestures: readonly BlockGesture[]): number {
  if (gestures.length === 0) return 0;
  if (
    gestures.some((gesture) => !gesture.changed || gesture.frames === undefined)
  ) return 0;
  return Math.min(...gestures.map((gesture) => gesture.frames?.lowestFps ?? 0));
}

/**
 * The longest 95th percentile keystroke over the zooms typed at, or Infinity when a zoom
 * measured fewer than most of its keys, so typing that never reached the editor never passes.
 * With `withSolve` (typing into a note, whose text Solve works out) it is also Infinity when a
 * zoom saw no answer come back, or a work-out fail, so typing that never reached Solve never
 * passes either (#1502).
 */
export function slowestKeystroke(typing: readonly ZoomTyping[], withSolve = false): number {
  if (typing.length === 0) return Number.POSITIVE_INFINITY;
  const enough = typing.every((entry) =>
    (entry.statistics?.keystrokes ?? 0) >= Math.ceil(KEYSTROKES * 0.8)
  );
  if (!enough) return Number.POSITIVE_INFINITY;
  if (withSolve && !typing.every((entry) => answered(entry.solve))) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(
    ...typing.map((entry) => entry.statistics?.p95Ms ?? Number.POSITIVE_INFINITY),
  );
}

/**
 * Whether a reading meets a budget on a board of at least `minimumBlocks`; a missing budget or
 * a reading that is not finite never passes.
 */
export function readingPasses(
  budget: { readonly limit: number; readonly kind: "min" | "max" } | undefined,
  reading: number,
  blocks: number,
  minimumBlocks: number,
): boolean {
  if (
    budget === undefined || !Number.isFinite(reading) ||
    !Number.isFinite(blocks) ||
    !(blocks >= minimumBlocks)
  ) {
    return false;
  }
  return budget.kind === "min" ? reading >= budget.limit : reading <= budget.limit;
}

/**
 * The block half's report: each gesture and each zoom typed at, and the three budgets beside
 * their readings.
 */
export function blockReport(
  budgets: unknown,
  measured: BlockMeasurements,
  blocks: number,
  minimumBlocks: number,
): Record<string, unknown> {
  const dragFps = lowestOf([measured.dragFar, measured.dragNear]);
  const resizeFps = lowestOf([measured.resizeNear]);
  // The slowest of a note, a table's cell or card field and a Mermaid source is the keystroke the
  // budget holds.
  const keystrokeMs = Math.max(
    slowestKeystroke(measured.typing, true),
    slowestKeystroke(measured.tableTyping),
    slowestKeystroke(measured.tableCardTyping),
    slowestKeystroke(measured.mermaidTyping.typing),
  );
  const budget = (id: string, reading: number) => {
    const found = budgetOf(budgets, id);
    const passes = readingPasses(found, reading, blocks, minimumBlocks);
    return found === undefined ? null : { id, ...found, reading, passes };
  };
  return {
    drag: { far: measured.dragFar, near: measured.dragNear },
    resize: measured.resizeNear,
    typing: measured.typing,
    tableTyping: measured.tableTyping,
    tableCardTyping: measured.tableCardTyping,
    mermaidTyping: measured.mermaidTyping,
    budgets: [
      budget("canvas.drag.fps", dragFps),
      budget("canvas.resize.fps", resizeFps),
      budget("canvas.keystroke", keystrokeMs),
    ],
  };
}
