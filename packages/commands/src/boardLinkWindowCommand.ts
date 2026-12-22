/**
 * @module
 * Open in new window on a board link (#1745, board-link.md section 13, ADR-0460):
 * `app.board.open_link_window`. A vault shows in one window at a time (ADR-0271), so no second
 * window can show the card's board: the command opens the board in the window the card is in, with
 * the way back kept as Open board keeps it, and says so in plain words. Its title and description
 * say what it does, never a new window. It changes the person's screen, so it is the person's
 * alone and is no MCP tool.
 */
import type { ViewCommand } from "./registry.ts";
import { type Infer } from "./schema.ts";
import { LINK_BLOCK_INPUT } from "./viewCommandInputs.ts";

/**
 * `app.board.open_link_window`: the board a board link card points at, for Open in new window.
 */
export const OPEN_LINK_WINDOW_COMMAND: ViewCommand<Infer<typeof LINK_BLOCK_INPUT>> & {
  readonly name: "app.board.open_link_window";
} = {
  kind: "view",
  name: "app.board.open_link_window",
  title: "Open board in this window",
  description: "Opens the board a board link card points at in this window, keeping the way back " +
    "as Open board keeps it, and says that it opened here: a vault shows in one window " +
    "(ADR-0271), so it never opens a second one. Refused as Open board is.",
  effect: "write",
  input: LINK_BLOCK_INPUT,
};

/**
 * The board link window command, joined to the view commands.
 */
export const BOARD_LINK_WINDOW_COMMANDS = [
  OPEN_LINK_WINDOW_COMMAND,
] as const satisfies readonly ViewCommand[];

/**
 * The board link window command's name, which a menu row may run.
 */
export type BoardLinkWindowCommandName = (typeof BOARD_LINK_WINDOW_COMMANDS)[number]["name"];
