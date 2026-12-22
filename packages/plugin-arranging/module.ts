/**
 * @module
 * @notorious/plugin-arranging: the arranging plugin, the ways a person or an agent lays blocks
 * out: align, distribute and tidy (#89), lay out by connectors or by size (#551, #1264), move
 * overlapping blocks apart and find them (#505, #554), measure between blocks (#164), restack
 * them (#191) and flip them (#163). Its code lives here and reaches the app only through the
 * interfaces the app owns (`@notorious/app/plugin`, `@notorious/commands`, `@notorious/plugins`);
 * the app's composition hands `ARRANGING_PAGE` to the page and `ARRANGING_COMMANDS` to the core
 * and the board worker (ADR-0364). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-arranging";

export { ARRANGING_PAGE } from "./src/arrangingPage.ts";
export { ARRANGING_COMMANDS } from "./src/arrangingCommands.ts";
