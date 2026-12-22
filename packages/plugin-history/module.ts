/**
 * @module
 * @notorious/plugin-history: the history plugin (ADR-0362, ADR-0378): the History panel's lane
 * graph and its view of the board as it was (#453, ADR-0191), restoring a board to a point of its
 * history (#454, ADR-0244) and undoing one writer's changes since a time (#456, ADR-0245). Its
 * code lives here and reaches the app only through the interfaces the app owns
 * (`@notorious/app/plugin`, `@notorious/commands`); the app's composition hands `HISTORY_PAGE` to
 * the page and `HISTORY_COMMANDS` to the core (ADR-0364). The board's change log, the person's own
 * undo and redo, and the core's answer to a restore are the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-history";

export { HISTORY_PAGE } from "./src/historyPage.ts";
export { HISTORY_COMMANDS } from "./src/historyCommands.ts";
