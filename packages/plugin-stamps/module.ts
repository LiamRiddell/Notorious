/**
 * @module
 * @notorious/plugin-stamps: the stamps plugin (#1310, ADR-0330), a small round mark from a fixed
 * set placed anywhere on the board, and the first plugin that owns a block kind. Its drawing, its
 * view, its card, its add tool and the tool's flyout, its toolbar's Stamp menu and its Select
 * similar row live here and reach the page only through the interfaces the layers own
 * (`@notorious/canvas/plugin`, `@notorious/app/plugin`); the app's composition hands `STAMPS_PAGE`
 * to the page (ADR-0364 and its addendum). Its model, the stamp's definition and its writers, is
 * the `./model` entry (ADR-0368); its wire shape stays the protocol's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-stamps";

export { STAMP_KIND, STAMPS_COMMANDS, STAMPS_PAGE } from "./src/stampsPage.ts";
