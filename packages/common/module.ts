/**
 * @module
 * @notorious/common: the small pure helpers every package shares, so each piece of repeated logic
 * has one copy. It sits at the bottom of the dependency graph: every package may import it and it
 * imports nothing of ours, no library and no `Deno` API, so the page, the workers and the core can
 * all use it. See README.md for what is here (ADR-0360).
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/common";

export {
  delay,
  heldDelayMs,
  MAX_DELAY_MS,
  nextTimerTurn,
  TIMER_TURN_EVERY_MS,
  yieldToEventLoop,
} from "./src/async.ts";
export { bytesToHex, sameBytes } from "./src/bytes.ts";
export { lowerBoundOfNumbers, lowerBoundOfWords } from "./src/collections.ts";
export {
  colorToHex,
  contrastRatio,
  hexToColor,
  INK_MUTED_SHARE,
  mixColors,
  mutedInk,
  relativeLuminance,
} from "./src/color.ts";
export { PEN_INK_CONTRAST, penInkColor } from "./src/penInk.ts";
export {
  centerOf,
  containsPoint,
  type Point,
  type Rect,
  sameRect,
  segmentDistance,
} from "./src/geometry.ts";
export { MAX_RANDOM_BYTES, randomHex, randomLettersAndDigits } from "./src/ids.ts";
export { clamp, roundToHundredths } from "./src/math.ts";
export { escapeMarkup, hasLoneSurrogate } from "./src/text.ts";
export { isoTimeOf } from "./src/time.ts";
