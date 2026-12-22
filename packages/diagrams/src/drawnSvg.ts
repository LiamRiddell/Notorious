/**
 * @module
 * The check every drawing passes before the page shows it (#1263, ADR-0334). The library draws
 * with its strictest security level, which encodes the markup in labels and turns click handlers
 * off, and the page only ever shows a drawing as a picture (an `img` from a `blob:` address, or
 * drawn into a canvas), where no script runs and nothing loads. This check is the third wall: a
 * drawing that holds a script, an event handler, an embedded page or an outside address is
 * refused whole, never cleaned and shown. It also reads the drawing's natural size from its
 * `viewBox` and writes it on the root as `width` and `height`, so a picture of it has a size.
 */
import { type DiagramProblem, diagramProblem } from "./renderer.ts";

/**
 * The longest drawing shown, in characters: far past any diagram Mermaid draws from 50,000
 * characters of source, and short of what a page should hold for one card.
 */
export const MAX_DRAWN_SVG = 8 * 1024 * 1024;

/**
 * The widest or tallest natural size a drawing may have, in CSS pixels.
 */
export const MAX_DRAWN_SIDE = 100_000;

/**
 * What every refusal of an unsafe drawing says.
 */
export const UNSAFE_DRAWING = "The drawing held a script or an outside address, so it is not shown";

/**
 * Elements no diagram needs that could run, embed a page or load something in another context.
 */
const ACTIVE_ELEMENTS =
  /<\s*(?:script|iframe|object|embed|frame|frameset|applet|link|meta|base|form|input|button|textarea|audio|video|portal)\b/i;

/**
 * An event handler attribute in a tag (`onclick=`, `onload =`).
 */
const EVENT_HANDLER = /[\s"'/]on[a-z]+\s*=/i;

/**
 * An attribute in a tag that points at an address that is not inside the drawing: a script, a
 * page, a file, or anything on the network. A drawing refers only to its own parts (`#id`).
 */
const OUTSIDE_ATTRIBUTE =
  /[\s"'/](?:href|src|action|formaction|xlink:href)\s*=\s*["']?\s*(?!#)[^\s"'>]+/i;

/**
 * A style that loads something: a `url()` that is not one of the drawing's own parts, or an
 * `@import`.
 */
const OUTSIDE_STYLE =
  /url\(\s*["']?\s*(?!#)[a-z][a-z0-9+.-]*:|url\(\s*["']?\s*\/\/|url\(\s*["']?\s*(?!#)[^)\s"'#]|@import/i;

/**
 * A script address, even split by entities a browser would read through.
 */
const SCRIPT_ADDRESS = /(?:java|vb)\s*script\s*:|&#0*(?:106|74);|&#x0*(?:6a|4a);/i;

/**
 * Whether one tag of a drawing, its name and attributes, could run or load something.
 */
function unsafeTag(tag: string): boolean {
  return EVENT_HANDLER.test(tag) || OUTSIDE_ATTRIBUTE.test(tag) || SCRIPT_ADDRESS.test(tag) ||
    OUTSIDE_STYLE.test(tag);
}

/**
 * Whether a drawing holds anything that could run or load something: an active element, a tag
 * with a handler or an outside address, or a style sheet that loads one. Words in its labels are
 * text between tags, where the library has encoded any markup, so they are not read as either.
 */
function unsafeDrawing(svg: string): boolean {
  if (ACTIVE_ELEMENTS.test(svg)) return true;
  // Each tag, from its `<` to the next `>`, found by walking the text once: a hostile document of
  // millions of `<` with no `>` costs one pass, never one pass for each `<`.
  let lower: string | null = null;
  for (let at = svg.indexOf("<"); at >= 0;) {
    const close = svg.indexOf(">", at);
    if (close < 0) break;
    const tag = svg.slice(at, close + 1);
    if (unsafeTag(tag)) return true;
    let next = close + 1;
    if (/^<style\b/i.test(tag)) {
      // The sheet is read whole, once, and the walk goes on from its closing tag: the tags
      // inside a sheet are its text, so a million `<style>` before one `</style>` cost one read.
      lower ??= svg.toLowerCase();
      const end = lower.indexOf("</style", close + 1);
      const sheet = svg.slice(close + 1, end < 0 ? svg.length : end);
      if (OUTSIDE_STYLE.test(sheet) || SCRIPT_ADDRESS.test(sheet)) return true;
      // A sheet with no closing tag runs to the end of the text.
      if (end < 0) break;
      next = end;
    }
    at = svg.indexOf("<", next);
  }
  return false;
}

/**
 * The problem with a drawing that is not safe to show, or null for one that is: it must be SVG
 * text within MAX_DRAWN_SVG holding no active element, no event handler and no address outside
 * itself.
 */
export function drawnSvgProblem(svg: string): DiagramProblem | null {
  if (svg.length > MAX_DRAWN_SVG) {
    return diagramProblem("The drawing is too large to show; split the diagram in two");
  }
  if (!/^\s*<svg[\s>]/i.test(svg)) return diagramProblem("The library drew no SVG");
  return unsafeDrawing(svg) ? diagramProblem(UNSAFE_DRAWING) : null;
}

/**
 * A drawing's natural size: the width and height of the `viewBox` on its root, or of its `width`
 * and `height` when both are plain numbers; null when it has neither, or a side that is not a
 * number from 1 to MAX_DRAWN_SIDE.
 */
export function drawnSize(svg: string): { readonly width: number; readonly height: number } | null {
  const root = /^\s*<svg\b[^>]*>/i.exec(svg)?.[0];
  if (root === undefined) return null;
  const box = /\sviewBox\s*=\s*["']\s*([^"']*)["']/i.exec(root)?.[1]?.trim().split(/[\s,]+/);
  const fromBox = box?.length === 4 ? { width: Number(box[2]), height: Number(box[3]) } : null;
  const attribute = (name: string) =>
    Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, "i").exec(root)?.[1]);
  const size = fromBox ?? { width: attribute("width"), height: attribute("height") };
  const fits = (side: number) => Number.isFinite(side) && side >= 1 && side <= MAX_DRAWN_SIDE;
  if (!fits(size.width) || !fits(size.height)) return null;
  return { width: Math.ceil(size.width), height: Math.ceil(size.height) };
}

/**
 * The drawing with its natural size written on its root as `width` and `height` in place of any
 * it had, and the `max-width` of its root's style taken off (Mermaid writes `width="100%"` and a
 * `max-width`, which leave a picture of it with no size of its own); the rest of the style, a
 * background among it, stays.
 */
export function sizedSvg(
  svg: string,
  size: { readonly width: number; readonly height: number },
): string {
  return svg.replace(/^\s*<svg\b[^>]*>/i, (root) => {
    const bare = root
      .replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/(\sstyle\s*=\s*["'][^"']*?)max-width\s*:[^;"']*;?\s*/i, "$1");
    return bare.replace(/^\s*<svg/i, `<svg width="${size.width}" height="${size.height}"`);
  });
}

/**
 * A picture a board's SVG embeds: an `image` element whose address is a `data:` PNG, JPEG, GIF
 * or WebP, and nothing else (a `data:` SVG could hold a script).
 */
const EMBEDDED_PICTURE =
  /(<image\b[^<>]*?\sxlink:href=")data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}(")/gi;

/**
 * The problem with the SVG picture of a board (#1735, ADR-0513), or null for one that is safe to
 * write into a person's folder and hand to an agent. It passes the drawing check with one
 * exception: an `image` element may carry its picture as a `data:` raster address, the way the
 * board's SVG embeds the pictures its blocks show. Everything else, an address outside the
 * drawing, a script, a handler, a `data:` page or a `data:` SVG, is refused whole.
 */
export function boardSvgProblem(svg: string): DiagramProblem | null {
  if (svg.length > MAX_BOARD_SVG) {
    return diagramProblem("The picture is too large to export; draw a smaller area");
  }
  // The embedded pictures are set aside, so only the drawing's own markup is read for danger.
  const bare = svg.replace(EMBEDDED_PICTURE, "$1#$2");
  if (!/^\s*<svg[\s>]/i.test(bare)) return diagramProblem("The library drew no SVG");
  // The board's SVG has its own size limit (MAX_BOARD_SVG, above), so only danger is read here.
  return unsafeDrawing(bare) ? diagramProblem(UNSAFE_DRAWING) : null;
}

/**
 * The longest SVG picture of a board, in characters, embedded pictures included: what a window
 * answers at most (16 MB).
 */
export const MAX_BOARD_SVG = 16 * 1024 * 1024;
