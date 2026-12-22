/**
 * @module
 * Home's commands (#1732, ADR-0446): how Home shows the open vault's boards, as a grid or a list
 * (`app.home.view`) and in which order, starred only or every board (`app.home.sort`), kept for
 * the vault on this device; and one board's details (`app.board.details`), which the board
 * details dialog shows. They are app commands, so agents are not offered them: the layout is the
 * person's own, and an agent reads a board's details through the vault tools.
 */
import { BOARD_ID_PATTERN, HOME_SORTS, HOME_VIEWS } from "@notorious/protocol";
import { boolean, object, oneOf, optional, text } from "./schema.ts";
import type { AppCommand } from "./registry.ts";

/**
 * Home's commands.
 */
export const HOME_COMMANDS: readonly AppCommand[] = [
  {
    kind: "app",
    name: "app.home.view",
    title: "Show boards as a grid or a list",
    description: "Shows the open vault's boards on Home as a grid of cards or a list of rows, " +
      "kept for the vault on this device. Answers the vault's Home choices.",
    effect: "write",
    input: object({ view: oneOf(HOME_VIEWS, "`grid` or `list`") }),
  },
  {
    kind: "app",
    name: "app.home.sort",
    title: "Sort the boards on Home",
    description: "Orders the open vault's boards on Home by `opened` (last opened), `changed` " +
      "(last changed), `name` or `made` (the date made), and with `starredOnly` shows only the " +
      "starred ones, kept for the vault on this device. Answers the vault's Home choices.",
    effect: "write",
    input: object({
      sort: oneOf(HOME_SORTS, "The order the boards are in"),
      starredOnly: optional(boolean("Whether only the starred boards show")),
    }),
  },
  {
    kind: "app",
    name: "app.board.details",
    title: "Read a board's details",
    description: "One board of the open vault as the board details dialog shows it: its name " +
      "and project, when it was made and last changed, how many blocks and notes it holds and " +
      "its folder in the vault.",
    effect: "read",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
    }),
  },
  {
    kind: "app",
    name: "app.board.open_in_new_window",
    title: "Open a board in a new window",
    description:
      "Opens a board of the open vault in a window of its own, as Home's Open in a new " +
      "window row and Ctrl+Enter do (#3035). A vault shows in one window at a time (ADR-0271), " +
      "so a board of the vault on screen opens in the window that holds it and the person is " +
      "told so. A board the open vault does not hold is refused.",
    effect: "write",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
    }),
  },
  {
    kind: "app",
    name: "app.board.copy_link",
    title: "Copy a board's link",
    description: "Answers a board's own link, `notorious://boards/{board}`, which Home's Copy " +
      "board link row puts on the clipboard (#3036). A board link block, Go to block and an " +
      "agent's resource read take it back to the same board. A board the open vault does not " +
      "hold, or one in Recently deleted, is refused.",
    effect: "read",
    input: object({
      board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
    }),
  },
];
