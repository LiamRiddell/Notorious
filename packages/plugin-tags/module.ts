/**
 * @module
 * @notorious/plugin-tags: the tags plugin (#231, ADR-0123), named tags in palette colors that a
 * person or an agent puts on stickies, and the highlight that makes the stickies of chosen tags
 * stand out (#987, ADR-0236). Its code lives here and reaches the app only through the interfaces
 * the app owns (`@notorious/app/plugin`, `@notorious/commands`, `@notorious/plugins`); the app's
 * composition hands `TAGS_PAGE` to the page and `TAGS_COMMANDS` to the core and the board worker
 * (ADR-0364). The tags a board stores are the core's (the protocol's shapes, the model's list),
 * kept and drawn whether the plugin is on or off. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-tags";

export { TAGS_PAGE } from "./src/tagsPage.ts";
export { TAGS_COMMANDS } from "./src/tagCommands.ts";
