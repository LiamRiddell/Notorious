/**
 * @module
 * @notorious/plugin-shapes: the shapes plugin (#49, ADR-0082), a block drawn as one of the outline
 * library's outlines with text inside it. Its drawing, its view, its card and editor, its add tool
 * and the Shapes flyout, its toolbar's shape type and its `board.shape.switch` command live here
 * and reach the page only through the interfaces the layers own (`@notorious/canvas/plugin`,
 * `@notorious/app/plugin`, `@notorious/app/noteEditor` for the editor loaded on first use); the
 * app's composition hands `SHAPES_PAGE` to the page and `SHAPES_COMMANDS` to the core (ADR-0364
 * and its addendum). Its model, the shape's definition and its writers, is the `./model` entry
 * (ADR-0368); its wire shape and the outlines a connector attaches to stay the core's. See
 * README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-shapes";

export { SHAPE_KIND, SHAPES_PAGE } from "./src/shapesPage.ts";
export { SHAPE_KIND_ROWS, shapeMenuRows } from "./src/shapeMenu.ts";
