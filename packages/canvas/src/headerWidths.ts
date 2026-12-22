/**
 * @module
 * How wide a block header's name pill is when it shows in full (design specification §3.10 item
 * 2): the pill's fixed parts plus its title, which the title's room caps. The neighbor rule
 * (`headerNeighbors.ts`) needs the width in screen pixels before anything is drawn, with no DOM
 * read, so a title is measured once with an offscreen 2D context in the label type and the width
 * is kept by title. Where no 2D context exists (a test, a worker) the width is estimated from the
 * title's length, which is a little wide for most text, so the rule errs toward a chip.
 *
 * ```mermaid
 * flowchart LR
 *   TITLE["Title"] --> KEPT{"Measured before?"}
 *   KEPT -->|yes| WIDTH["Width kept"]
 *   KEPT -->|no| MEASURE["Offscreen 2D context,<br/>else length times the estimate"]
 *   MEASURE --> WIDTH
 *   WIDTH --> FULL["Fixed parts plus the title, capped at the title's room"]
 * ```
 */

/**
 * The pill's parts that are not its title, in screen pixels: its 1 pixel edges, the 8 pixel start
 * padding (`block-header-padding-start`), the 16 pixel icon, the 8 pixel gap after it and the 8
 * pixel end padding.
 */
export const HEADER_FIXED_PIXELS = 42;

/**
 * The most room a title has in the pill, in screen pixels: the kit's `block-header-title-max`. A
 * longer title ends in an ellipsis.
 */
export const HEADER_TITLE_ROOM = 200;

/**
 * What one character of the 14 pixel label type is estimated to take, in screen pixels, where no
 * 2D context can measure it.
 */
export const ESTIMATED_CHARACTER_PIXELS = 8;

/**
 * The label type the title is measured in: the kit's `text-label`, 14 pixels.
 */
const LABEL_FONT = "500 14px system-ui, sans-serif";

/**
 * The most titles kept before the store is cleared.
 */
const MOST_KEPT = 20_000;

/**
 * The most characters of a title that are measured: past the room the pill ends in an ellipsis.
 */
const MEASURED_CHARACTERS = 64;

/**
 * The widths measured so far, by title.
 */
const KEPT = new Map<string, number>();

/**
 * What a 2D context measures with.
 */
interface Measuring {
  measureText(text: string): { readonly width: number };
}

/**
 * The context titles are measured with, made once; null where none can be made.
 */
let context: Measuring | null | undefined;

/**
 * The 2D context to measure with, or null where this thread has no offscreen canvas.
 */
function measuring(): Measuring | null {
  if (context !== undefined) return context;
  if (typeof OffscreenCanvas === "undefined") return (context = null);
  const made = new OffscreenCanvas(1, 1).getContext("2d");
  if (made === null) return (context = null);
  made.font = LABEL_FONT;
  return (context = made);
}

/**
 * How wide `title` draws in the label type, in screen pixels: measured once, and estimated from
 * its length where nothing can measure. A title that is no text is no width.
 */
export function titleWidth(title: string): number {
  if (typeof title !== "string" || title === "") return 0;
  const known = KEPT.get(title);
  if (known !== undefined) return known;
  const head = title.slice(0, MEASURED_CHARACTERS);
  const measured = measuring()?.measureText(head).width;
  const width = measured !== undefined && Number.isFinite(measured)
    ? measured
    : Array.from(head).length * ESTIMATED_CHARACTER_PIXELS;
  if (KEPT.size >= MOST_KEPT) KEPT.clear();
  KEPT.set(title, width);
  return width;
}

/**
 * The most room a header's summary has, in screen pixels: half of `HEADER_TITLE_ROOM` (§3.4,
 * `block-header-title-max` over two), past which it ends in an ellipsis of its own.
 */
export const HEADER_SUMMARY_ROOM = 100;

/**
 * The gap between a title and its summary, in screen pixels (`space-2`).
 */
export const HEADER_SUMMARY_GAP = 8;

/**
 * What one character of the 12 pixel mono summary is estimated to take, in screen pixels: the
 * summary is measured by length, since it is short and set in a face that every character shares.
 */
export const ESTIMATED_SUMMARY_CHARACTER_PIXELS = 7.2;

/**
 * The width of a block's full name pill, in screen pixels, before the block's own width caps it:
 * the fixed parts and the title, which has at most `HEADER_TITLE_ROOM`, and, when the header
 * has a summary, its gap and the summary, which has at most `HEADER_SUMMARY_ROOM`.
 */
export function fullHeaderWidth(title: string, summary = ""): number {
  const base = HEADER_FIXED_PIXELS + Math.min(HEADER_TITLE_ROOM, titleWidth(title));
  if (typeof summary !== "string" || summary === "") return base;
  const own = Array.from(summary.slice(0, MEASURED_CHARACTERS)).length *
    ESTIMATED_SUMMARY_CHARACTER_PIXELS;
  return base + HEADER_SUMMARY_GAP + Math.min(HEADER_SUMMARY_ROOM, own);
}

/**
 * Forgets every title measured, as when the interface size changes.
 */
export function forgetTitleWidths(): void {
  KEPT.clear();
}
