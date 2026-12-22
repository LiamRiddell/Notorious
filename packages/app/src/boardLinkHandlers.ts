/**
 * @module
 * The handlers of the board link commands (ADR-0072, #1745), each run on the board shown through
 * its link actions (`boardLinkActions.ts`): Open board, Open in new window, Link a board, Change
 * board, Restore board and Rename linked board. Each reads its input through the command's schema,
 * so a bad one is refused before anything reaches the board.
 */
import { LINK_BLOCK_INPUT, LINK_NAME_INPUT, LINK_PLACE_INPUT } from "@notorious/commands";
import type { ViewHandler } from "./pageCommands/pageCommandTypes.ts";

/**
 * The board link commands' handlers, by name.
 */
export const BOARD_LINK_HANDLERS = {
  "app.board.open_link": {
    run: (input, port) => port.links.open(LINK_BLOCK_INPUT.read(input, "input").block),
    available: (input, port) => port.links.canOpen(LINK_BLOCK_INPUT.read(input, "input").block),
  },
  "app.board.open_link_window": {
    run: (input, port) => port.links.openInWindow(LINK_BLOCK_INPUT.read(input, "input").block),
    available: (input, port) => port.links.canOpen(LINK_BLOCK_INPUT.read(input, "input").block),
  },
  "app.board.link_board": {
    run: (input, port) => port.links.pick({ at: LINK_PLACE_INPUT.read(input, "input").at ?? null }),
  },
  "app.board.change_link": {
    run: (input, port) => port.links.pick({ block: LINK_BLOCK_INPUT.read(input, "input").block }),
  },
  "app.board.restore_link": {
    run: (input, port) => void port.links.restore(LINK_BLOCK_INPUT.read(input, "input").block),
  },
  "app.board.rename_link": {
    run: (input, port) => {
      const { block, name } = LINK_NAME_INPUT.read(input, "input");
      void port.links.rename(block, name);
    },
  },
} as const satisfies Readonly<Record<string, ViewHandler>>;

/**
 * The names of the board link commands the page handles here.
 */
export type BoardLinkCommandName = keyof typeof BOARD_LINK_HANDLERS;
