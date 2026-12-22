/**
 * @module
 * @notorious/plugin-comments: the comments plugin (#208, ADR-0192; #209, ADR-0188), threads a
 * person or an agent pins to the board, a block or a connector, with replies, mentions, resolving
 * and each person's unread state, and the pins, cards, panel and button that show them. Its code
 * lives here and reaches the app only through the interfaces the app owns (`@notorious/app/plugin`,
 * `@notorious/commands`, `@notorious/plugins`); the app's composition hands `COMMENTS_PAGE` to the
 * page and `COMMENTS_COMMANDS` to the core and the board worker (ADR-0364). The threads a board
 * stores are the core's (the protocol's shapes, the model's threads), kept, read and exported
 * whether the plugin is on or off. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-comments";

export { COMMENTS_PAGE } from "./src/commentsPage.ts";
export { COMMENTS_COMMANDS } from "./src/commentCommands.ts";
