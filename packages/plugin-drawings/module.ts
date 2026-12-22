/**
 * @module
 * @notorious/plugin-drawings: the drawings plugin (#167, ADR-0106), freehand lines drawn with the
 * rail's Pen (P) or highlighter (Shift+P). Its drawing, its view, its card and the Pen flyout live
 * here and reach the page only through the interfaces the layers own (`@notorious/canvas/plugin`,
 * `@notorious/app/plugin`); the app's composition hands `DRAWINGS_PAGE` to the page (ADR-0364 and
 * its addendum). Its model, the stroke's definition and its writers, is the `./model` entry
 * (ADR-0368). Its wire shape, its points, its ink, the scene's live line under the pen, the eraser,
 * the lasso, Smart drawing and the pen's presets stay the core's (ADR-0390). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-drawings";

export { DRAWINGS_COMMANDS, DRAWINGS_PAGE, STROKE_KIND } from "./src/drawingsPage.ts";
