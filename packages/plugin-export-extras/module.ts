/**
 * @module
 * @notorious/plugin-export-extras: the export extras plugin (ADR-0362), a board or its blocks as a
 * PNG or a PDF, for a person (Copy as image) and for an agent (`board.clipboard.copy_image`,
 * `board.export.image`, `board.export.pdf`). Its code lives here and reaches the app only through
 * the interfaces the app owns (`@notorious/app/plugin`, `@notorious/commands`); the app's
 * composition hands `EXPORT_EXTRAS_PAGE` to the page and `EXPORT_EXTRAS_COMMANDS` to the core
 * (ADR-0364). The painting, the core's answer to each command and the board, project and vault
 * exports are the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-export-extras";

export { EXPORT_EXTRAS_PAGE } from "./src/exportExtrasPage.ts";
export { EXPORT_EXTRAS_COMMANDS } from "./src/exportCommands.ts";
