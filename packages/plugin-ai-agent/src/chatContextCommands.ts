/**
 * @module
 * The chat's context commands (agent chat step 5, docs/features/agent-chat.md section 12): add
 * context, pin or unpin a chip, remove a chip and follow the selection again. Data only, as
 * `chatCommands.ts` is, so the core and its MCP gateway read it without the page. Each is a view
 * command: it changes what the next message carries and no board data. An id in an input is read
 * through the id patterns, so a prototype name, a look-alike or an oversize list is refused by name
 * before it reaches a chip.
 */
import {
  boolean,
  list,
  MAX_ASK_CONTEXT,
  object,
  oneOf,
  optional,
  text,
  type ViewCommand,
} from "@notorious/commands";
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "@notorious/protocol";
import { CHIP_ID_PATTERN } from "./chatContextState.ts";

/**
 * The kinds of context `app.chat.context.add` takes.
 */
export const ADD_KINDS = [
  "selection",
  "frame",
  "block",
  "view",
  "board",
  "project",
  "vault",
] as const;

/**
 * The input of `app.chat.context.add`: the kind, the block ids (the selection when left out for a
 * selection, the camera's for a view) and the board (the one on screen when left out).
 */
export const CONTEXT_ADD_INPUT = object({
  kind: oneOf(ADD_KINDS, "What to add to the chat's context"),
  ids: optional(
    list(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id" }), {
      max: MAX_ASK_CONTEXT,
    }),
  ),
  board: optional(text({ max: 26, pattern: BOARD_ID_PATTERN, description: "A board id" })),
});

/**
 * The input of the commands that act on one chip: its id, which is `selection`, `frame`, `board`,
 * `project`, `vault`, `view` or `pin-` and a number.
 */
export const CONTEXT_CHIP_INPUT = object({
  chip: text({ max: 16, pattern: CHIP_ID_PATTERN, description: "A chip's id" }),
});

/**
 * The input of `app.chat.context.pin`: the chip, and whether to pin it (the default) or unpin it.
 */
export const CONTEXT_PIN_INPUT = object({
  chip: text({ max: 16, pattern: CHIP_ID_PATTERN, description: "A chip's id" }),
  pinned: optional(boolean("Whether to pin the chip (the default) or take its pin off")),
});

/**
 * The input of `app.chat.context.follow`.
 */
export const CONTEXT_FOLLOW_INPUT = object({
  on: boolean("Whether the chip follows the selection"),
});

/**
 * The context commands, in the order the tool list shows them.
 */
export const CONTEXT_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  {
    kind: "view",
    name: "app.chat.context.add",
    title: "Add context to the agent chat",
    description:
      "Adds to what the agent chat sends with the next message, always pinned: the selection or " +
      "the named blocks (`ids`, at most 100, all on the board on screen), one block, a frame, what " +
      "is in view, or another board of the vault. A project or vault chip that was removed comes " +
      "back. Blocks that are not on the board on screen are refused by name. It sends nothing and " +
      "changes no board data.",
    effect: "write",
    input: CONTEXT_ADD_INPUT,
  } satisfies ViewCommand,
  {
    kind: "view",
    name: "app.chat.context.pin",
    title: "Pin a context chip",
    description:
      "Pins a chip of the agent chat so it keeps what it holds now (or, with `pinned` false, takes " +
      "its pin off). A chat holds up to 8 pinned items; a ninth is refused by name. It changes no " +
      "board data.",
    effect: "write",
    input: CONTEXT_PIN_INPUT,
  } satisfies ViewCommand,
  {
    kind: "view",
    name: "app.chat.context.remove",
    title: "Remove a context chip",
    description:
      "Takes a chip out of what the agent chat sends. Removing the live selection chip turns " +
      "following off until `app.chat.context.follow`. It changes no board data.",
    effect: "write",
    input: CONTEXT_CHIP_INPUT,
  } satisfies ViewCommand,
  {
    kind: "view",
    name: "app.chat.context.follow",
    title: "Follow the selection",
    description:
      "Turns on or off whether the agent chat's selection chip follows the board's selection. It " +
      "changes no board data.",
    effect: "write",
    input: CONTEXT_FOLLOW_INPUT,
  } satisfies ViewCommand,
]);
