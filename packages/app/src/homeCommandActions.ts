/**
 * @module
 * What Home asks of the core through its own commands (ADR-0446): how it shows the boards
 * (`app.home.view`, `app.home.sort`), Open in a new window (`app.board.open_in_new_window`, #3035)
 * and Copy board link (`app.board.copy_link`, #3036). The core checks the board against the open
 * vault, so a board it does not hold is refused and the refusal reaches the person as the notice.
 */
import {
  BOARD_LINK_ANSWER,
  BOARD_WINDOW_ANSWER,
  HOME_CHOSEN,
  type HomeChosen,
} from "@notorious/protocol";
import type { Bridge } from "./bridge.ts";
import type { HomeChoiceCommand } from "./homeBoards.tsx";
import type { TreeEntry } from "./types.ts";

/**
 * Home's three commands over `bridge`: the board is opened once the core has allowed it, in the
 * window that holds the vault, since a vault shows in one window at a time (ADR-0271).
 */
export function homeCommandActions(bridge: Bridge, openBoard: (entry: TreeEntry) => void): {
  readonly homeChoice: (
    command: HomeChoiceCommand,
    input: Record<string, unknown>,
  ) => Promise<HomeChosen>;
  readonly openBoardInWindow: (entry: TreeEntry) => Promise<void>;
  readonly copyBoardLink: (entry: TreeEntry) => Promise<string>;
} {
  return {
    homeChoice: (command, input) => bridge.command(command, input, HOME_CHOSEN),
    openBoardInWindow: async (entry) => {
      const input = { board: entry.documentId };
      await bridge.command("app.board.open_in_new_window", input, BOARD_WINDOW_ANSWER);
      openBoard(entry);
    },
    copyBoardLink: async (entry) => {
      const input = { board: entry.documentId };
      return (await bridge.command("app.board.copy_link", input, BOARD_LINK_ANSWER)).link;
    },
  };
}
