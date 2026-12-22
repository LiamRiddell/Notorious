/**
 * @module
 * Which form each block is drawn in (#159, docs/architecture/canvas.md, levels of detail),
 * picked from how big it is on screen as well as from the zoom, so a small block among large
 * ones turns simple first:
 *
 * - Far: under FAR_HEIGHT screen pixels high, or the zoom under FAR_ZOOM. A plain tile in the
 *   block's fill, no text.
 * - Middle: FAR_HEIGHT pixels or more and the zoom from FAR_ZOOM to CLOSE_ZOOM. The block's
 *   shape drawn by Pixi with its text, as glyphs where the text is BAR_TEXT_SIZE pixels or more
 *   on screen and as a bar a line where it is smaller.
 * - Close: the zoom CLOSE_ZOOM or more. The live kit card in the DOM layer.
 *
 * Every switch has hysteresis: a block goes up a form at a threshold and comes back down only
 * below STEP_DOWN of it, so a zoom that hovers at a threshold never flickers. A size or zoom that
 * is not a number above zero is the smallest there is: far, and bars.
 */

/**
 * One of the three forms a block is drawn in.
 */
export type BlockForm = "far" | "middle" | "close";

/**
 * How a middle block's text is drawn: as glyphs, or as one bar a line.
 */
export type TextForm = "glyphs" | "bars";

/**
 * Below this height on screen, in pixels, a block is drawn far.
 */
export const FAR_HEIGHT = 24;

/**
 * Below this zoom every block is drawn far.
 */
export const FAR_ZOOM = 0.15;

/**
 * From this zoom the blocks on screen are the kit's live cards (the app's card layer draws them
 * from the same zoom).
 */
export const CLOSE_ZOOM = 0.35;

/**
 * Below this size on screen, in pixels, a middle block's text is drawn as bars.
 */
export const BAR_TEXT_SIZE = 4;

/**
 * The share of a threshold a value must fall under to come back down a form.
 */
export const STEP_DOWN = 0.9;

/**
 * A size or zoom as the forms read it: a finite number above zero, or 0.
 */
function measure(value: number): number {
  return Number.isNaN(value) || value <= 0 ? 0 : value;
}

/**
 * Whether `value` is at `threshold`, counting it there down to STEP_DOWN of it when it was there
 * before (`above`).
 */
function reaches(value: number, threshold: number, above: boolean): boolean {
  return value >= (above ? threshold * STEP_DOWN : threshold);
}

/**
 * The form a block `screenHeight` pixels high on screen is drawn in at `zoom`, given the form it
 * was drawn in before (none for a block seen the first time).
 */
export function blockForm(screenHeight: number, zoom: number, previous?: BlockForm): BlockForm {
  const height = measure(screenHeight);
  const scale = measure(zoom);
  if (!Number.isFinite(scale)) return "close";
  if (reaches(scale, CLOSE_ZOOM, previous === "close")) return "close";
  const wasUp = previous === "middle" || previous === "close";
  return reaches(height, FAR_HEIGHT, wasUp) && reaches(scale, FAR_ZOOM, wasUp) ? "middle" : "far";
}

/**
 * How a middle block's text `screenSize` pixels high on screen is drawn, given how it was drawn
 * before.
 */
export function textForm(screenSize: number, previous?: TextForm): TextForm {
  return reaches(measure(screenSize), BAR_TEXT_SIZE, previous === "glyphs") ? "glyphs" : "bars";
}

/**
 * Whether the card layer draws the cards at `zoom`, by its own threshold (`draws`), counting it
 * as still drawing them down to STEP_DOWN of that zoom while it was (`drawing`).
 */
export function layerDraws(
  draws: (zoom: number) => boolean,
  zoom: number,
  drawing: boolean,
): boolean {
  if (draws(zoom)) return true;
  return drawing && Number.isFinite(zoom) && zoom > 0 && draws(zoom / STEP_DOWN);
}
