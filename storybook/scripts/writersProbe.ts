/**
 * @module
 * The others-writing half of the performance probe (performanceProbe.ts, #270), on the story of
 * 10,000 blocks at 50% with its kit cards drawn and others' changes reaching the scene once a
 * frame, merged (`Canvas/Board/Large board, 10,000 blocks, others writing`):
 *
 * - Twenty writers each move a block on screen every frame for WRITERS_MS: every frame's apply of
 *   the merged patch is timed against `page.frame-apply` (4 ms), with the frame rate.
 * - One card is renamed by someone else RENAMES times, between the writers' frames: the time from
 *   the frame's apply starting to React drawing that card is held to `page.card-commit` (2 ms),
 *   and each rename must draw that card and no other.
 * - The cards the twenty move are watched for writes to their `style` attribute while they
 *   do: none are allowed (`canvas.card-move.style-writes`, #1103). The kit's stylesheet has
 *   rules that read the attribute, so each write makes Chromium style the whole card again.
 * - A note is edited while the twenty write, and keys typed into it are held to
 *   `canvas.keystroke` (16 ms).
 * - The chat's highlight is held over 10,000 ids (the board's blocks the twenty are not moving,
 *   padded with names the board lacks) while the twenty write and the camera pans, inside the
 *   highlight's hold (agent chat step 3, issue 3091): the lowest frame rate is held to
 *   `canvas.pan-zoom.fps` and the frames the highlight asked for of its own during the hold must
 *   be none, or the reading does not count.
 */
import { delay } from "../../packages/common/module.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import {
  doubleClickAt,
  EDITOR_FOCUSED,
  keystrokeStatistics,
  typeMeasured,
} from "./keystrokeProbe.ts";
import type { KeystrokeStatistics } from "./keystrokeProbe.ts";
import { measuredPan, panMovedCamera, type PanReading } from "./panelProbe.ts";
import { blockPointScript, nearestBlockScript, recordFrames } from "./probeGestures.ts";
import type { PagePoint } from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The story the writers write on.
 */
export const WRITERS_STORY = "canvas-board--largest-board-writers";

/**
 * How many writers move blocks.
 */
export const WRITERS = 20;

/**
 * How long the writers move blocks, in milliseconds.
 */
export const WRITERS_MS = 3_000;

/**
 * How many times one card is renamed for its commit time.
 */
export const RENAMES = 30;

/**
 * A script for the page that starts twenty writers moving a block each every frame (leaving out
 * the block named `spare`), and answers whether it could.
 */
export function startWritersScript(spare: string | null): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    const box = harness.canvas.getBoundingClientRect();
    const onScreen = harness.blocks().filter((block) => {
      const at = harness.blockOnScreen(block.id);
      return block.id !== ${JSON.stringify(spare)} && at !== undefined && at.x > 0 &&
        at.y > 0 && at.x < box.width && at.y < box.height;
    }).slice(0, ${WRITERS});
    const state = { running: true, ids: onScreen.map((block) => block.id) };
    globalThis.notoriousWriters = state;
    const step = (time) => {
      if (!state.running) return;
      const shift = Math.sin(time / 160) * 6;
      for (const [index, block] of onScreen.entries()) {
        harness.remote([{ command: "board.block.move", input: { id: block.id, x: block.x + shift, y: block.y } }], "Writer " + index);
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return onScreen.length === ${WRITERS};
  })()`;
}

/**
 * Stops the writers.
 */
export const STOP_WRITERS = `(() => {
  if (globalThis.notoriousWriters !== undefined) globalThis.notoriousWriters.running = false;
  return true;
})()`;

/**
 * A script that starts counting the writes to a card's `style` attribute (the element with a
 * `data-block`), and answers true.
 */
export const WATCH_CARD_STYLES = `(() => {
  const state = { writes: 0, observer: null };
  state.observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof Element && record.target.hasAttribute("data-block")) state.writes++;
    }
  });
  state.observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["style"] });
  globalThis.notoriousCardStyles = state;
  return true;
})()`;

/**
 * A script that stops counting the writes to a card's `style` attribute and answers how many
 * there were, or null when nothing was counting.
 */
export const READ_CARD_STYLES = `(() => {
  const state = globalThis.notoriousCardStyles;
  if (state === undefined) return null;
  state.writes += state.observer.takeRecords().filter((record) =>
    record.target instanceof Element && record.target.hasAttribute("data-block")
  ).length;
  state.observer.disconnect();
  globalThis.notoriousCardStyles = undefined;
  return state.writes;
})()`;

/**
 * A script that renames block \`id\` as someone else RENAMES times, a frame apart, and answers for
 * each the milliseconds from its frame's apply to React drawing that card, and the cards drawn.
 */
export function renamesScript(id: string): string {
  return `(async () => {
    const harness = globalThis.notoriousStoryHarness;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const commits = [];
    const drawn = [];
    for (let index = 0; index < ${RENAMES}; index++) {
      await frame();
      harness.clearDrawLog();
      harness.remote([{ command: "board.block.rename", input: { id: ${
    JSON.stringify(id)
  }, title: "Renamed " + index } }], "Probe");
      await frame();
      await frame();
      const apply = harness.frameApplies()[0];
      const card = harness.cardDraws().find((draw) => draw.id === ${JSON.stringify(id)});
      if (apply !== undefined && card !== undefined) commits.push(card.at - apply.at);
      drawn.push(harness.cardDraws().map((draw) => draw.id));
    }
    return { commits, drawn };
  })()`;
}

/**
 * How many ids the held highlight is given.
 */
export const HIGHLIGHT_IDS = 10_000;

/**
 * How long the board pans while the highlight is held, in milliseconds. With the settle below it
 * ends well inside the hold, which lasts eight `duration-slow` (2,400 ms) after the fade in.
 */
export const HIGHLIGHT_PAN_MS = 1_500;

/**
 * How long the highlight settles after its fade in (`duration-fast`) before the pan, in
 * milliseconds.
 */
export const HIGHLIGHT_SETTLE_MS = 300;

/**
 * The longest a reading may take from the highlight being asked for and still be inside the hold:
 * `duration-fast` (120) and eight `duration-slow` (300), in milliseconds.
 */
export const HIGHLIGHT_HOLD_END_MS = 120 + 8 * 300;

/**
 * A script that highlights HIGHLIGHT_IDS ids as the chat does: the board's blocks the twenty are
 * not moving, then names the board lacks to make up the count. Answers whether the scene accepted
 * it and how many ids it was given.
 */
export const HIGHLIGHT_HELD = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  const moving = new Set(globalThis.notoriousWriters?.ids ?? []);
  const ids = harness.blocks().map((block) => block.id).filter((id) => !moving.has(id))
    .slice(0, ${HIGHLIGHT_IDS});
  for (let at = 0; ids.length < ${HIGHLIGHT_IDS}; at++) ids.push("absent-" + at);
  const accepted = harness.scene().chat.highlight(ids, "assistant");
  globalThis.notoriousHold = { start: performance.now() };
  return { accepted, count: ids.length };
})()`;

/**
 * A script that answers how many frames the highlight has asked for, and the milliseconds since it
 * was asked for.
 */
export const READ_HIGHLIGHT_ASKED = `(() => {
  const hold = globalThis.notoriousHold;
  return {
    asked: globalThis.notoriousStoryHarness.scene().chat.framesAsked,
    since: hold === undefined ? null : performance.now() - hold.start,
  };
})()`;

/**
 * What the held highlight measured.
 */
export interface HighlightHoldMeasurement {
  readonly accepted: boolean;
  readonly ids: number;
  readonly pan: PanReading;
  /**
   * The frames the highlight asked for of its own during the pan: none while it holds.
   */
  readonly framesAsked: number | null;
  /**
   * The milliseconds from the highlight being asked for to the end of the pan; null when not read.
   */
  readonly endedAtMs: number | null;
}

/**
 * What the writers' half measured.
 */
export interface WritersMeasurement {
  readonly started: boolean;
  readonly frames: FrameStatistics | undefined;
  readonly applies: readonly number[];
  readonly merged: readonly number[];
  readonly commits: readonly number[];
  readonly drawnAlone: boolean;
  /**
   * How many times a card's `style` attribute was written while the twenty moved their blocks;
   * null when it could not be counted.
   */
  readonly cardStyleWrites: number | null;
  readonly typing: KeystrokeStatistics | undefined;
  /**
   * The highlight held over 10,000 ids while the twenty write and the camera pans; absent from a
   * run that did not measure it.
   */
  readonly highlightHold?: HighlightHoldMeasurement | undefined;
}

/**
 * A number list read back from the page; anything else is dropped.
 */
function numbers(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === "number" && Number.isFinite(item))
    : [];
}

/**
 * The value at a share of sorted numbers, by the nearest rank; Infinity for none, so nothing
 * measured never passes.
 */
export function rankOf(values: readonly number[], share: number): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...values].sort((one, other) => one - other);
  return sorted[
    Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil(share * sorted.length) - 1),
    )
  ] ??
    Number.POSITIVE_INFINITY;
}

/**
 * Runs the writers' half on a page that shows WRITERS_STORY.
 */
export async function measureWriters(
  page: PlaywrightPage,
): Promise<WritersMeasurement> {
  await page.evaluate<boolean>(
    `globalThis.notoriousStoryHarness.clearDrawLog() ?? true`,
  );
  let started = false;
  let cardStyleWrites: number | null = null;
  const frames = await recordFrames(page, async () => {
    await page.evaluate<boolean>(WATCH_CARD_STYLES);
    started = await page.evaluate<boolean>(startWritersScript(null));
    await delay(WRITERS_MS);
    await page.evaluate<boolean>(STOP_WRITERS);
    const written = await page.evaluate<unknown>(READ_CARD_STYLES);
    cardStyleWrites = typeof written === "number" && Number.isFinite(written) ? written : null;
  });
  const log = await page.evaluate<unknown>(
    `globalThis.notoriousStoryHarness.frameApplies().map((apply) => [apply.ms, apply.patches])`,
  );
  const pairs = Array.isArray(log) ? log.filter(Array.isArray) : [];
  const applies = numbers(pairs.map((pair) => pair[0]));
  const merged = numbers(pairs.map((pair) => pair[1]));
  // One card renamed between frames, its commit timed and its draws counted.
  const note = await page.evaluate<string | null>(nearestBlockScript("note"));
  const renames = note === null ? null : await page.evaluate<unknown>(renamesScript(note));
  const commits = numbers(Reflect.get(Object(renames), "commits"));
  const drawnLists: unknown = Reflect.get(Object(renames), "drawn");
  const drawnAlone = Array.isArray(drawnLists) &&
    drawnLists.length === RENAMES &&
    drawnLists.every((list) => Array.isArray(list) && list.length === 1 && list[0] === note);
  const typing = note === null ? undefined : await typeWhileWriting(page, note);
  const highlightHold = await measureHighlightHold(page);
  return {
    started,
    frames,
    applies,
    merged,
    commits,
    drawnAlone,
    cardStyleWrites,
    typing,
    highlightHold,
  };
}

/**
 * A number out of a read object, or null.
 */
function numberField(value: unknown, name: string): number | null {
  const read: unknown = typeof value === "object" && value !== null
    ? Reflect.get(value, name)
    : undefined;
  return typeof read === "number" && Number.isFinite(read) ? read : null;
}

/**
 * Holds a highlight of HIGHLIGHT_IDS ids while the twenty write and the board pans, and reads the
 * frame rate and the frames the highlight asked for of its own over the pan.
 */
async function measureHighlightHold(
  page: PlaywrightPage,
): Promise<HighlightHoldMeasurement> {
  await page.evaluate<boolean>(startWritersScript(null));
  try {
    // The highlight is asked for, then left to finish its fade in so the pan is all hold.
    const given = await page.evaluate<unknown>(HIGHLIGHT_HELD);
    await delay(HIGHLIGHT_SETTLE_MS);
    // The frames asked for are counted over the pan alone, with the twenty writing meanwhile.
    const before = numberField(
      await page.evaluate<unknown>(READ_HIGHLIGHT_ASKED),
      "asked",
    );
    const pan = await measuredPan(
      page,
      HIGHLIGHT_PAN_MS,
      () => Promise.resolve(),
    );
    const after = await page.evaluate<unknown>(READ_HIGHLIGHT_ASKED);
    // Anything the page answers that is not what was asked reads as not measured.
    const asked = numberField(after, "asked");
    return {
      accepted: typeof given === "object" && given !== null &&
        Reflect.get(given, "accepted") === true,
      ids: numberField(given, "count") ?? 0,
      pan,
      framesAsked: before === null || asked === null ? null : asked - before,
      endedAtMs: numberField(after, "since"),
    };
  } finally {
    await page.evaluate<boolean>(STOP_WRITERS);
  }
}

/**
 * The reading of the held highlight against `canvas.pan-zoom.fps`, or none when it was not
 * measured. It counts only when the scene accepted all HIGHLIGHT_IDS ids, the camera moved, the
 * pan ended inside the highlight's hold and the highlight asked for no frame of its own.
 */
function highlightRows(
  budgets: unknown,
  run: WritersMeasurement,
): Record<string, unknown>[] {
  const hold = run.highlightHold;
  if (hold === undefined) return [];
  const counts = run.started && hold.accepted && hold.ids >= HIGHLIGHT_IDS &&
    panMovedCamera(hold.pan) && hold.pan.frames !== undefined &&
    hold.framesAsked === 0 &&
    hold.endedAtMs !== null && hold.endedAtMs < HIGHLIGHT_HOLD_END_MS;
  const reading = hold.pan.frames?.lowestFps ?? null;
  const budget = budgetOf(budgets, "canvas.pan-zoom.fps");
  const passes = counts && budget !== undefined && reading !== null &&
    (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
  return [{
    id: "canvas.pan-zoom.fps",
    case: "highlight held, 10,000 ids, writers on",
    ...budget,
    reading,
    framesAsked: hold.framesAsked,
    passes,
  }];
}

/**
 * Opens an edit of note \`id\` and types into it while the twenty write.
 */
async function typeWhileWriting(
  page: PlaywrightPage,
  id: string,
): Promise<KeystrokeStatistics | undefined> {
  const middle = await page.evaluate<PagePoint | null>(
    blockPointScript(id, "middle"),
  );
  if (middle === null) return undefined;
  await doubleClickAt(page, middle);
  await page.waitForFunction(EDITOR_FOCUSED, undefined, {
    timeout: 5_000,
    polling: "raf",
  });
  await page.evaluate<boolean>(startWritersScript(id));
  try {
    return keystrokeStatistics(await typeMeasured(page));
  } finally {
    await page.evaluate<boolean>(STOP_WRITERS);
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
  }
}

/**
 * The writers' report: each reading against its budget. A reading passes only when the writers
 * started, every rename drew its card alone, and it is within its budget.
 */
export function writersReport(
  budgets: unknown,
  run: WritersMeasurement,
): Record<string, unknown> {
  const readings: [string, number][] = [
    ["page.frame-apply", rankOf(run.applies, 0.95)],
    ["page.card-commit", rankOf(run.commits, 0.95)],
    ["canvas.keystroke", run.typing?.p95Ms ?? Number.POSITIVE_INFINITY],
    ["canvas.card-move.style-writes", run.cardStyleWrites ?? Number.POSITIVE_INFINITY],
  ];
  // Nothing counts unless the twenty wrote and every rename drew its card alone.
  const valid = run.started && run.drawnAlone;
  return {
    story: WRITERS_STORY,
    writers: WRITERS,
    frames: run.frames ?? null,
    applies: {
      count: run.applies.length,
      p95Ms: rankOf(run.applies, 0.95),
      mostMs: rankOf(run.applies, 1),
    },
    mergedPerApply: {
      p50: rankOf(run.merged, 0.5),
      most: rankOf(run.merged, 1),
    },
    commits: {
      count: run.commits.length,
      p95Ms: rankOf(run.commits, 0.95),
      mostMs: rankOf(run.commits, 1),
    },
    drawnAlone: run.drawnAlone,
    cardStyleWrites: run.cardStyleWrites,
    typing: run.typing ?? null,
    highlightHold: run.highlightHold === undefined ? null : {
      ids: run.highlightHold.ids,
      framesAsked: run.highlightHold.framesAsked,
      endedAtMs: run.highlightHold.endedAtMs,
      frames: run.highlightHold.pan.frames ?? null,
    },
    budgets: [
      ...readings.map(([id, reading]) => {
        const budget = budgetOf(budgets, id);
        const passes = valid && budget !== undefined &&
          Number.isFinite(reading) &&
          (budget.kind === "max" ? reading <= budget.limit : reading >= budget.limit);
        return {
          id,
          ...budget,
          reading: Number.isFinite(reading) ? reading : null,
          passes,
        };
      }),
      ...highlightRows(budgets, run),
    ],
  };
}
