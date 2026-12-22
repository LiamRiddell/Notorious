/**
 * @module
 * The keystroke half of the performance probe (performanceProbe.ts): with an edit open on a
 * note of the 10,000 block board, it types with Playwright's real keyboard and measures each
 * key from its `keydown` to the end of the next frame the page draws, the time a person waits
 * to see the letter (the canvas.keystroke budget in benchmarks/budgets.json). The end of the
 * frame is taken as the first task after the frame's `requestAnimationFrame` callbacks, which
 * the browser runs once the frame is painted.
 */
import { delay } from "../../packages/common/module.ts";
import { percentile } from "./frameStatistics.ts";
import type { PagePoint } from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * How many keys are typed at each zoom, and how long apart, in milliseconds: slower than the
 * fastest typist, so each key is measured alone.
 */
export const KEYSTROKES = 30;

/**
 * The time between two keys, in milliseconds.
 */
export const KEY_GAP_MS = 80;

/**
 * The keys typed, in turn.
 */
const KEYS = "notorious";

/**
 * Starts measuring keys: every `keydown` from now on records the time to the end of the next
 * frame. The listener is added once per page; starting again clears what was measured.
 */
export const START_KEYSTROKES = `(() => {
  globalThis.notoriousProbeKeys = [];
  if (globalThis.notoriousProbeListening === true) return true;
  globalThis.notoriousProbeListening = true;
  addEventListener("keydown", (event) => {
    const started = event.timeStamp;
    // With the stages on (--stages), each key also has an entry that the harness and the end of
    // the frame add their moments to (stageProbe.ts).
    const log = globalThis.notoriousProbeStages;
    const stage = log === undefined ? undefined : { key: started };
    if (stage !== undefined) log.push(stage);
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const now = performance.now();
        globalThis.notoriousProbeKeys?.push(now - started);
        if (stage !== undefined) stage.paint = now;
      };
      channel.port2.postMessage(0);
    });
  }, { capture: true });
  return true;
})()`;

/**
 * Stops measuring keys and answers what was measured, in milliseconds.
 */
export const STOP_KEYSTROKES = `(() => {
  const keys = globalThis.notoriousProbeKeys ?? [];
  globalThis.notoriousProbeKeys = null;
  return keys;
})()`;

/**
 * True once the keyboard is in an editor's text, as it is when an edit opened.
 */
export const EDITOR_FOCUSED = `document.activeElement?.closest?.(".cm-content") != null`;

/**
 * What typing measured at one zoom.
 */
export interface KeystrokeStatistics {
  /**
   * How many keys were measured.
   */
  readonly keystrokes: number;
  /**
   * The 95th percentile time from a key to the end of the frame showing it, in milliseconds,
   * the reading the budget is held to.
   */
  readonly p95Ms: number;
  /**
   * The longest such time, in milliseconds.
   */
  readonly longestMs: number;
}

/**
 * The statistics of measured key times, or undefined when none can be read. Times that are not
 * finite, negative or longer than ten seconds (a page that stalled) are left out.
 */
export function keystrokeStatistics(
  times: unknown,
): KeystrokeStatistics | undefined {
  const listed: readonly unknown[] = Array.isArray(times) ? times : [];
  const usable = listed.filter(
    (time): time is number =>
      typeof time === "number" && Number.isFinite(time) && time >= 0 &&
      time <= 10_000,
  );
  if (usable.length === 0) return undefined;
  const sorted = [...usable].sort((left, right) => left - right);
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    keystrokes: sorted.length,
    p95Ms: round(percentile(sorted, 0.95)),
    longestMs: round(sorted.at(-1) ?? Number.NaN),
  };
}

/**
 * Two clicks at `at` 60 milliseconds apart, a double click as the board counts one.
 */
export async function doubleClickAt(
  page: PlaywrightPage,
  at: PagePoint,
): Promise<void> {
  await page.mouse.move(at.x, at.y);
  for (let click = 0; click < 2; click++) {
    await page.mouse.down();
    await page.mouse.up();
    await delay(60);
  }
}

/**
 * Types KEYSTROKES keys KEY_GAP_MS apart into the open edit, taken in turn from `keys` (the letters
 * of "notorious" by default), measuring each, and answers the times measured.
 */
export async function typeMeasured(
  page: PlaywrightPage,
  keys: string = KEYS,
): Promise<unknown[]> {
  await page.evaluate<boolean>(START_KEYSTROKES);
  for (let index = 0; index < KEYSTROKES; index++) {
    const key = keys[index % Math.max(1, keys.length)] ?? "";
    await page.keyboard.down(key);
    await page.keyboard.up(key);
    await delay(KEY_GAP_MS);
  }
  // The last key's frame ends a frame or two after its gap.
  await delay(100);
  return await page.evaluate<unknown[]>(STOP_KEYSTROKES);
}
