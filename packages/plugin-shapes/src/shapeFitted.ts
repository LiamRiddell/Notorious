/**
 * @module
 * A shape's text fitted in its outline (#68) on the page, from the same `shapeFit` the canvas draws
 * with below 35%, so the card, its editor and Pixi show one size: the page's typefaces, read as the
 * canvas reads them (`pageFonts`), and the shape's line height.
 */
import { pageFonts } from "@notorious/app/plugin";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { SHAPE_LEADING, type ShapeFit, shapeFit } from "./shapeDrawing.ts";

/**
 * A shape's text fitted in its outline's text box with the page's typefaces (#68): what its card,
 * its editor and its readable size all draw from.
 */
export function fittedShape(
  block: Pick<SceneBlock, "w" | "h" | "text" | "style" | "flipX" | "flipY">,
): ShapeFit {
  return shapeFit(block, pageFonts());
}

/**
 * A shape's line height as a share of its type size, as the canvas lays it out.
 */
export const SHAPE_LINE_HEIGHT = SHAPE_LEADING;
