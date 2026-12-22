/**
 * @module
 * @notorious/plugin-sub-boards: the sub boards plugin (ADR-0072, ADR-0395), New sub board, which
 * makes a board inside the board shown and its card. Its code lives here and reaches the app only
 * through the interfaces the app owns (`@notorious/app/plugin`, `@notorious/commands`); the app's
 * composition hands `SUB_BOARDS_PAGE` to the page and `SUB_BOARDS_COMMANDS` to the core
 * (ADR-0364). Board links, their cards, opening a board from one and the way back are the core's
 * (the links plugin). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-sub-boards";

export { SUB_BOARDS_HANDLERS, SUB_BOARDS_PAGE } from "./src/subBoardsPage.ts";
export { NEW_SUB_BOARD_VIEW, SUB_BOARDS_COMMANDS } from "./src/subBoardCommands.ts";
