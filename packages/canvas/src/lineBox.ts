/**
 * @module
 * Where a line's glyphs sit inside its line (#1419), as the page's `line-height` sets them: the
 * line holds the font's box, its ascent over its descent, and shares the rest of its height half
 * above the box and half below. The kit's sticky and shape cards set their text that way, so the
 * canvas and an exported picture place each fitted line's glyphs the same, rather than at the
 * line's top, which drew a sticky's text about a quarter of its type size higher in a picture.
 *
 * Each renderer draws text from its own origin: a 2D canvas with `textBaseline` "top" from the
 * top of the em box, Pixi from the top of the texture it paints, where its baseline sits at the
 * ink ascent it measured. `glyphDrop` takes the font box measured from that origin and answers
 * how far below the line's top the origin goes, so both land on the page's baseline.
 *
 * ```mermaid
 * flowchart LR
 *   CSS["line-height L, font box A over D"] --> DROP["glyphDrop: (L - (A + D)) / 2 + above"]
 *   PICTURE["2D canvas: measureText at textBaseline top"] --> BOX["FontBox above, below"]
 *   PIXI["Pixi: ink ascent of its metrics string"] --> BOX
 *   BOX --> DROP
 *   DROP --> Y["origin = line top + drop"]
 * ```
 */
import { fontStringFromTextStyle, TextStyle } from "pixi.js";
import { fontsVersion, measuringContext } from "./fontWidths.ts";

/**
 * A font's box, its ascent and descent as the page lays text out with them, measured from where a
 * renderer draws a line from, in board units at the line's type size: `above` how far its top
 * sits above that origin (negative when below it), `below` how far its bottom sits below it.
 */
export interface FontBox {
  readonly above: number;
  readonly below: number;
}

/**
 * How far below a line's top a renderer draws its glyphs from, so they sit as the page's
 * `line-height` sets them: the font box centered in the line, `lineHeight` tall, its share of
 * the leading above it. With no box measured (a test, a worker with no canvas), the em box of
 * `size` stands in for it, drawn from its top. A line height that is not a positive number drops
 * nothing.
 */
export function glyphDrop(lineHeight: number, size: number, box: FontBox | null): number {
  if (!(Number.isFinite(lineHeight) && lineHeight > 0)) return 0;
  if (box !== null && Number.isFinite(box.above) && Number.isFinite(box.below)) {
    const tall = box.above + box.below;
    if (tall > 0) return (lineHeight - tall) / 2 + box.above;
  }
  const em = Number.isFinite(size) && size > 0 ? size : lineHeight;
  return (lineHeight - em) / 2;
}

/**
 * Where an exported title is drawn from, so its font box sits where the board's does. A title's `top`
 * is where Pixi puts its texture's top, which lies `pixi.above` over the font box's top
 * (`pixiFontBox`); an exported title is drawn from the em box's top (`textBaseline` "top"), the font
 * box's top lying `exported.above` over that. The font box's top, `top` less `pixi.above`, is what
 * the card's words start at, so the export starts the em box `exported.above` under it. With either
 * box unmeasured (a test, a worker with no canvas) the top is left as it is, and a top that is not
 * a number is drawn from 0.
 */
export function exportTitleTop(
  top: number,
  pixi: FontBox | null,
  exported: FontBox | null,
): number {
  const start = Number.isFinite(top) ? top : 0;
  if (pixi === null || exported === null) return start;
  const lift = Number.isFinite(pixi.above) ? pixi.above : 0;
  const drop = Number.isFinite(exported.above) ? exported.above : 0;
  return start - lift + drop;
}

/**
 * The top an exported title is drawn from on `context`, whose font and `textBaseline` "top" are
 * set: its `y` moved by the font boxes of Pixi's text and of this context (`exportTitleTop`).
 */
export function exportedTitleTop(
  context: { measureText(text: string): FontMetrics },
  title: { readonly y: number; readonly fontFamily: string; readonly fontSize: number },
): number {
  return exportTitleTop(
    title.y,
    pixiFontBox(title.fontFamily, title.fontSize),
    fontBoxOf(context.measureText("M")),
  );
}

/**
 * The measures of a font a 2D canvas answers, each optional, since a test's context may give none.
 */
export interface FontMetrics {
  readonly fontBoundingBoxAscent?: number;
  readonly fontBoundingBoxDescent?: number;
  readonly actualBoundingBoxAscent?: number;
}

/**
 * The font box a 2D canvas measured for the font it is set to, from its `textBaseline` now, or
 * null when it measured none (an older engine, a test's context).
 */
export function fontBoxOf(metrics: FontMetrics): FontBox | null {
  const above = metrics.fontBoundingBoxAscent;
  const below = metrics.fontBoundingBoxDescent;
  if (above === undefined || below === undefined) return null;
  return Number.isFinite(above) && Number.isFinite(below) ? { above, below } : null;
}

/**
 * The text Pixi measures a font's ink ascent with (`CanvasTextMetrics.METRICS_STRING` and its
 * baseline symbol): its texture puts the baseline that far below its top.
 */
const PIXI_METRICS_TEXT = "|ÉqÅM";

/**
 * The font boxes measured for Pixi's text, by the font version, the size and the family, so a font
 * that loads is measured again; at most MAX_KEPT_BOXES kept.
 */
const PIXI_BOXES = new Map<string, FontBox | null>();

/**
 * The most font boxes kept before the measures start again.
 */
const MAX_KEPT_BOXES = 256;

/**
 * The ink ascents measured for Pixi's text, kept as the font boxes are.
 */
const INK_ASCENTS = new Map<string, number | null>();

/**
 * How far below the top of the texture Pixi paints for a line in `family` at `size` its baseline
 * sits, in board units: the ink ascent of its metrics string. A text block's first baseline is its
 * inset plus this (#1877). Null where there is no canvas to measure with, or no usable size.
 */
export function pixiInkAscent(family: string, size: number): number | null {
  if (!(Number.isFinite(size) && size > 0)) return null;
  const key = `${fontsVersion()}|${size}|${family}`;
  const kept = INK_ASCENTS.get(key);
  if (kept !== undefined) return kept;
  const context = measuringContext();
  let ink: number | null = null;
  if (context !== null) {
    context.font = fontStringFromTextStyle(new TextStyle({ fontFamily: family, fontSize: size }));
    context.textBaseline = "alphabetic";
    const measured = context.measureText(PIXI_METRICS_TEXT).actualBoundingBoxAscent;
    ink = Number.isFinite(measured) ? measured : null;
  }
  if (INK_ASCENTS.size >= MAX_KEPT_BOXES) INK_ASCENTS.clear();
  INK_ASCENTS.set(key, ink);
  return ink;
}

/**
 * The font box of Pixi's text in `family` at `size`, from the top of the texture it paints: the
 * page's ascent over its descent, with the baseline where Pixi puts it, at the ink ascent of its
 * metrics string. Null where there is no canvas to measure with.
 */
export function pixiFontBox(family: string, size: number): FontBox | null {
  if (!(Number.isFinite(size) && size > 0)) return null;
  const key = `${fontsVersion()}|${size}|${family}`;
  const kept = PIXI_BOXES.get(key);
  if (kept !== undefined) return kept;
  const context = measuringContext();
  let box: FontBox | null = null;
  if (context !== null) {
    // Measured in the font Pixi sets for a line's Text, so the face is the one it paints.
    context.font = fontStringFromTextStyle(new TextStyle({ fontFamily: family, fontSize: size }));
    context.textBaseline = "alphabetic";
    const metrics = context.measureText(PIXI_METRICS_TEXT);
    const page = fontBoxOf(metrics);
    const ink = metrics.actualBoundingBoxAscent;
    // From the texture's top, where Pixi's baseline is `ink` below: the box's top is its ascent
    // above the baseline, its bottom its descent below it.
    box = page === null || !Number.isFinite(ink)
      ? null
      : { above: page.above - ink, below: ink + page.below };
  }
  if (PIXI_BOXES.size >= MAX_KEPT_BOXES) PIXI_BOXES.clear();
  PIXI_BOXES.set(key, box);
  return box;
}
