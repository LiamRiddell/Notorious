/**
 * @module
 * The guard on the setup a reading was taken in (open question 45): the display's refresh rate
 * and the renderer are read before a reading's first gesture and after its last (never between
 * the pan and the zoom, where idle seconds would change what the cold zoom measures), and a
 * reading whose rate moved by more than `RATE_DRIFT_HZ`, whose renderer changed, or whose rate or renderer was not
 * answered is refused (it never passes a budget), whatever frame rate it shows. Each figure
 * carries its rate, so a reading is never quoted without the pace it was taken at. Fixing the
 * refresh rate and turning variable refresh rate off stay the owner's (the guard only says when
 * the setup moved), and no budget changes.
 */
import { DISPLAY_HZ, RENDERER } from "./probeFacts.ts";

/**
 * The part of a page the guard reads: a script answered as whatever the page returns, which the
 * guard reads without trusting.
 */
export interface SetupPage {
  evaluate(script: string): Promise<unknown>;
}

/**
 * The most the refresh rate may differ between the start and the end of a reading, in hertz.
 */
export const RATE_DRIFT_HZ = 2;

/**
 * The setup a reading was taken in: the refresh rate and the renderer before the gesture and
 * after it, each null when the page did not answer.
 */
export interface RateReading {
  readonly startHz: number | null;
  readonly endHz: number | null;
  readonly startRenderer: string | null;
  readonly endRenderer: string | null;
}

/**
 * The reading of a gesture whose setup was not read: nothing answered, so it never counts.
 */
export const NO_RATE: RateReading = Object.freeze({
  startHz: null,
  endHz: null,
  startRenderer: null,
  endRenderer: null,
});

/**
 * A rate as the page answered it: a number of hertz above zero, or null for anything else (no
 * answer, zero, infinity, not a number).
 */
export function rateOf(answer: unknown): number | null {
  return typeof answer === "number" && Number.isFinite(answer) && answer > 0 ? answer : null;
}

/**
 * A renderer as the page answered it: a non-empty string, or null for anything else.
 */
export function rendererOf(answer: unknown): string | null {
  return typeof answer === "string" && answer !== "" ? answer : null;
}

/**
 * Reads the refresh rate and the renderer now, on an idle page (about a second).
 */
async function sampleSetup(
  page: SetupPage,
): Promise<{ readonly hertz: number | null; readonly renderer: string | null }> {
  const renderer = rendererOf(await page.evaluate(RENDERER));
  return { hertz: rateOf(await page.evaluate(DISPLAY_HZ)), renderer };
}

/**
 * Runs `reading` between a read of the setup before it and a read after it, and answers what it
 * returned with the setup it was taken in.
 */
export async function withSetup<Result>(
  page: SetupPage,
  reading: () => Promise<Result>,
): Promise<{ readonly result: Result; readonly rate: RateReading }> {
  const start = await sampleSetup(page);
  const result = await reading();
  const end = await sampleSetup(page);
  return {
    result,
    rate: {
      startHz: start.hertz,
      endHz: end.hertz,
      startRenderer: start.renderer,
      endRenderer: end.renderer,
    },
  };
}

/**
 * How far the rate moved during a reading, in hertz, or null when either end is missing.
 */
export function rateDrift(reading: RateReading): number | null {
  const start = rateOf(reading.startHz);
  const end = rateOf(reading.endHz);
  return start === null || end === null ? null : Math.abs(end - start);
}

/**
 * Whether the setup held for a reading: both rates and both renderers answered, the rates
 * within `RATE_DRIFT_HZ` of each other and the renderer the same. A missing answer is not steady.
 */
export function rateSteady(reading: RateReading): boolean {
  const drift = rateDrift(reading);
  return drift !== null && drift <= RATE_DRIFT_HZ &&
    rendererOf(reading.startRenderer) !== null &&
    reading.startRenderer === reading.endRenderer;
}

/**
 * The setup as the report keeps it, beside the figure it belongs to: both rates, how far they
 * moved, both renderers and whether the reading may count.
 */
export function rateReport(reading: RateReading): {
  readonly startHz: number | null;
  readonly endHz: number | null;
  readonly driftHz: number | null;
  readonly startRenderer: string | null;
  readonly endRenderer: string | null;
  readonly steady: boolean;
} {
  return {
    startHz: reading.startHz,
    endHz: reading.endHz,
    driftHz: rateDrift(reading),
    startRenderer: reading.startRenderer,
    endRenderer: reading.endRenderer,
    steady: rateSteady(reading),
  };
}
