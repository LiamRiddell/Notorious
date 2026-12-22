/**
 * @module
 * @notorious/plugin-groups: the groups plugin (#1544, ADR-0392), blocks gathered so they select,
 * move, resize and stack as one. The group's drawing and view, `board.block.group` and
 * `board.block.ungroup` with their plans, and Group and Ungroup on the selection
 * (`app.selection.group`, `app.selection.ungroup`) live here and reach the app only through the
 * interfaces the layers own (`@notorious/canvas/plugin`, `@notorious/app/plugin`,
 * `@notorious/commands`); the app's composition hands `GROUPS_PAGE` to the page and
 * `GROUPS_COMMANDS` to the core and the board worker (ADR-0364). What a group is and what it holds
 * (its definition, membership, a move or resize reaching its members, its box fitted after every
 * change) is the core's, kept, moved and exported whether the plugin is on or off. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-groups";

export { GROUP_KIND, GROUPS_PAGE } from "./src/groupsPage.ts";
export { GROUPS_COMMANDS } from "./src/groupCommands.ts";
export { GROUP_DRAWING } from "./src/groupDrawing.ts";
export { GROUP_MENU_ROWS, GROUP_VIEW, UNGROUP_SECTION } from "./src/groupView.ts";
export { GROUP_HANDLERS, groupHost } from "./src/groupHandlers.ts";
