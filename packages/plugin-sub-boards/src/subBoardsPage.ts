/**
 * @module
 * Everything the sub boards plugin hands the page (ADR-0364, ADR-0395): its command, and how New
 * sub board runs on the board's screen. What it does, making the board, its card and the name
 * ready to type, is the board link's own (`boardLinkActions.ts`), since the board picker's New
 * board does the same and links are core; the handler reaches it through
 * `PluginPort.links.newSubBoard`. The rows that run it (More blocks on the rail, the board's Add
 * menu and the empty board's More list) are the board link view's ways to make a card, shown only
 * while the plugin is on (`pluginRows.ts`).
 */
import type { PagePlugin, PluginHandler, PluginPort } from "@notorious/app/plugin";
import { LINK_PLACE_INPUT } from "@notorious/commands";
import { SUB_BOARDS_COMMANDS } from "./subBoardCommands.ts";

/**
 * `app.board.new_sub_board`: a new board beside the board shown and its card, where asked or in
 * the middle of the view.
 */
function newSubBoard(input: unknown, port: PluginPort): void {
  void port.links.newSubBoard(LINK_PLACE_INPUT.read(input, "input").at ?? null);
}

/**
 * The sub boards plugin's view command handlers, by name.
 */
export const SUB_BOARDS_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.board.new_sub_board": { run: newSubBoard },
});

/**
 * The sub boards plugin's page parts.
 */
export const SUB_BOARDS_PAGE: PagePlugin = Object.freeze({
  plugin: "subBoards",
  commands: SUB_BOARDS_COMMANDS,
  handlers: SUB_BOARDS_HANDLERS,
});
