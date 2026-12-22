/**
 * @module
 * @notorious/plugin-images: the images plugin (#176, #180, ADR-0117, ADR-0124), a picture on the
 * board. Its drawing, its view, its card, its toolbar's Crop, Replace and Alt text, its Image make
 * row and its edits live here and reach the page only through the interfaces
 * the layers own (`@notorious/canvas/plugin`, `@notorious/app/plugin`, `@notorious/commands`);
 * the app's composition hands `IMAGES_PAGE` to the page (ADR-0364 and its addendum, ADR-0388). Its
 * model, the image's definition and its writers, is the `./model` entry (ADR-0368), and its
 * commands for the processes that draw nothing are the `./commands` entry. The vault's storage of
 * picture files, their checks and what a picture is stay the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-images";

export { IMAGE_KIND, IMAGES_PAGE } from "./src/imagesPage.ts";
export { IMAGES_COMMANDS } from "./src/imagesCommands.ts";
