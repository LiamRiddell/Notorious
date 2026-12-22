/**
 * @module
 * The sub boards plugin's command (ADR-0072, ADR-0395): New sub board, `app.board.new_sub_board`,
 * which makes an empty board beside the board shown and puts a card linking to it on this board.
 * Data only, read by the core, its MCP gateway and the page alike, so this file imports nothing
 * but the command interface. Its input, where the card goes, is the core's
 * (`LINK_PLACE_INPUT`), since Link a board, a core link command, reads the same.
 */
import { type CommandPlugin, LINK_PLACE_INPUT, type ViewCommand } from "@notorious/commands";

/**
 * `app.board.new_sub_board`, the person's New sub board (#417), a view command the window runs.
 */
export const NEW_SUB_BOARD_VIEW: ViewCommand = Object.freeze({
  kind: "view",
  name: "app.board.new_sub_board",
  title: "New sub board",
  description: "Makes an empty board in this board's project, puts a card linking to it where " +
    "asked (or in the middle of the view), selects the card and opens the new board's name on it.",
  effect: "write",
  input: LINK_PLACE_INPUT,
});

/**
 * What the sub boards plugin hands the command registry of every process (ADR-0364).
 */
export const SUB_BOARDS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "subBoards",
  commands: Object.freeze([NEW_SUB_BOARD_VIEW]),
});
