/**
 * @module
 * The chat's shape commands (agent chat step 4, docs/features/agent-chat.md section 12): open,
 * close, toggle, leave, expand, collapse, dock, float, full screen and resize. Each is a view
 * command the page runs and the one path every key, button and pill takes. No outside agent is
 * offered them while ADR-0051 keeps view commands from agents (ADR-0534). They change what the person sees and no board data. The
 * commands that spend a key (`app.chat.send`, and `app.chat.stop` with it) are the person's alone
 * (ADR-0536); the commands that answer an approval arrive with their step. This file is data only, read by the core and its MCP gateway
 * as well as the page, so it imports nothing but the command interface and the protocol.
 *
 * Ctrl+J is `app.chat.toggle`. Escape and Ctrl+Shift+Enter belong to the chat while the keyboard is
 * inside it, which no key scope of the registry says, so the chat's own host runs `app.chat.leave`
 * and `app.chat.full_screen` for them (section 6.2).
 */
import {
  boolean,
  type KeyBinding,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  type ViewCommand,
} from "@notorious/commands";
import { ITEM_ID_PATTERN, MAX_AGENT_QUESTION } from "@notorious/protocol";
import { CONTEXT_VIEW_COMMANDS } from "./chatContextCommands.ts";
import { OPEN_SHAPES } from "./chatShape.ts";

/**
 * The narrowest width `app.chat.resize` takes, in pixels: the comments panel's (360), which a test
 * holds to the token.
 */
export const RESIZE_MIN = 360;

/**
 * The widest width `app.chat.resize` takes, in pixels: the board's widest side panel's (560), which
 * a test holds to the token.
 */
export const RESIZE_MAX = 560;

/**
 * An input-less command's input.
 */
const NOTHING = object({});

/**
 * What `app.chat.send` takes: the message, or the draft in the composer when none is given.
 */
export const CHAT_SEND_INPUT = object({
  text: optional(text({
    min: 1,
    max: MAX_AGENT_QUESTION,
    description: "The message to send; the draft in the composer when left out",
  })),
});

/**
 * The input of `app.chat.open`: a saved chat to open (none exist yet, so naming one is refused when
 * it runs) and the shape to open into, the screen's default when left out.
 */
export const CHAT_OPEN_INPUT = object({
  chat: optional(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A saved chat" })),
  shape: optional(oneOf(OPEN_SHAPES, "The shape to open the chat in")),
});

/**
 * The input of `app.chat.step.show`: the id of a step of this chat, which is the model's call id.
 */
export const CHAT_STEP_SHOW_INPUT = object({
  step: text({
    min: 1,
    max: 200,
    description: "The key of a step in this chat: its run, a slash and its call id",
  }),
});

/**
 * The input of `app.chat.approve`: the request the card carries and how far the person allows it.
 */
export const CHAT_APPROVE_INPUT = object({
  request: text({ min: 1, max: 64, description: "The request id the approval card carries" }),
  scope: oneOf(["once", "chat"], "Allow this turn's changes once, or for the rest of this chat"),
});

/**
 * The input of `app.chat.deny`: the request the card carries.
 */
export const CHAT_DENY_INPUT = object({
  request: text({ min: 1, max: 64, description: "The request id the approval card carries" }),
});

/**
 * The input of the turn commands: the id of a turn of this chat, as its summary carries it.
 */
export const CHAT_TURN_INPUT = object({
  turn: text({
    min: 1,
    max: 64,
    description: "The id of a turn of this chat that changed a board",
  }),
});

/**
 * The input of `app.chat.ask`: whether the agent asks before it edits, for this chat or as the
 * device's default.
 */
export const CHAT_ASK_INPUT = object({
  on: boolean("Whether the agent asks before it edits"),
  scope: optional(
    oneOf(["chat", "device"], "This chat only (the default), or the device's default"),
  ),
});

/**
 * The input of `app.chat.resize`: a width in pixels within the docked column's range, or `reset`
 * to give it its default. Exactly one of them.
 */
export const CHAT_RESIZE_INPUT = object({
  width: optional(
    number({
      min: RESIZE_MIN,
      max: RESIZE_MAX,
      whole: true,
      description: "The docked column's width in pixels",
    }),
  ),
  reset: optional(boolean("Whether to give the column its default width")),
});

/**
 * The input of `app.chat.provider.open`: the provider whose settings to open, or none for the list
 * of them.
 */
export const CHAT_PROVIDER_OPEN_INPUT = object({
  provider: optional(text({ min: 26, max: 26, description: "The provider to open" })),
});

/**
 * Builds a view command from its parts.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[] = [],
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * The chat's shape commands, in the order the tool list shows them.
 */
export const CHAT_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.chat.toggle",
    "Agent chat",
    "Opens the agent chat, or closes it. On a board it grows the bar into the floating panel with " +
      "the keyboard in its field, or collapses an open chat back to the bar and gives the " +
      "keyboard back. On a screen with no canvas it opens or closes the docked chat. It changes " +
      "no board data.",
    NOTHING,
    [{ keys: "Ctrl+J", when: "always" }],
  ),
  view(
    "app.chat.open",
    "Open the agent chat",
    "Opens the agent chat in `shape` (bar, floating, docked or full_screen), or in the screen's " +
      "default when none is given: floating on a board, docked elsewhere, full screen where the " +
      "window is too narrow to dock. A shape the screen does not offer is refused by name. It " +
      "changes no board data.",
    CHAT_OPEN_INPUT,
  ),
  view(
    "app.chat.close",
    "Close the agent chat",
    "Closes the agent chat: back to the bar on a board, away on a screen with no canvas. With " +
      "the chat closed already it does nothing.",
    NOTHING,
  ),
  view(
    "app.chat.leave",
    "Leave the agent chat",
    "Steps back out of the agent chat the way Escape does: the floating panel collapses to the " +
      "bar, full screen exits to the shape it came from, and a docked chat gives the keyboard " +
      "back to the screen. Never closes a docked chat.",
    NOTHING,
  ),
  view(
    "app.chat.expand",
    "Expand the agent chat",
    "Grows the bar into the floating panel, with the keyboard in the same field. From closed it " +
      "opens as `app.chat.open` does; from any other shape it does nothing.",
    NOTHING,
  ),
  view(
    "app.chat.collapse",
    "Collapse the agent chat",
    "Shrinks the agent chat to the bar on a board, or closes it on a screen with no canvas.",
    NOTHING,
  ),
  view(
    "app.chat.dock",
    "Dock the agent chat to the side",
    "Docks the agent chat as a column at the window's end, beside the board, which refits once. " +
      "Refused by name in a window narrower than the docking breakpoint.",
    NOTHING,
  ),
  view(
    "app.chat.float",
    "Float the agent chat over the board",
    "Floats the agent chat over the board from the bar's place. Refused by name on a screen " +
      "with no canvas.",
    NOTHING,
  ),
  view(
    "app.chat.full_screen",
    "Full screen agent chat",
    "Shows the agent chat over the whole area under the title bar, or leaves full screen for " +
      "the shape it came from when it is full screen already.",
    NOTHING,
  ),
  view(
    "app.chat.send",
    "Send to the agent chat",
    "Sends `text`, or the draft in the composer when none is given, to the person's default model " +
      "with the context the chat's chips name (the ids, never the blocks' text). The chat opens " +
      "as the floating panel first if it was the bar or closed. Refused by name, with nothing " +
      "changed, for an empty message, a turn still running, no model set up and no board on " +
      "screen. It spends the person's own key, so it is theirs alone and is not offered to " +
      "agents.",
    CHAT_SEND_INPUT,
  ),
  view(
    "app.chat.stop",
    "Stop the agent chat's turn",
    "Stops the turn that is running: what the agent did is kept, the person's message stays and " +
      "the chat says it stopped. Does nothing while no turn is running.",
    NOTHING,
  ),
  view(
    "app.chat.new",
    "New chat",
    "Starts the conversation again: the transcript is emptied, the chat takes a new id (so Allow " +
      "for this chat ends and the earlier conversation is not carried into the next question), and " +
      "the keyboard goes to the composer. The draft stays, and the earlier conversation does not " +
      "come back after a reload. Its messages stay in the vault. Refused by name while a turn is " +
      "running and while the chat has nothing said.",
    NOTHING,
  ),
  view(
    "app.chat.approve",
    "Allow the agent's changes",
    "Answers the approval card of the turn that waits: `once` lets this turn's changes run, `chat` " +
      "lets them run and stops asking in this chat until it is turned back on (`app.chat.ask`). " +
      "Refused by name when no card of this chat waits under `request`. It is the person's " +
      "decision: no agent is offered it, over MCP or otherwise, and the core refuses an answer " +
      "that does not come from the window of the run.",
    CHAT_APPROVE_INPUT,
  ),
  view(
    "app.chat.deny",
    "Don't allow the agent's changes",
    "Answers the approval card with no: the calls the turn holds are refused, the agent is told " +
      "by name that they were, and nothing is changed. Refused by name when no card of this chat " +
      "waits under `request`. It is the person's decision, offered to no agent.",
    CHAT_DENY_INPUT,
  ),
  view(
    "app.chat.turn.undo",
    "Undo the agent's turn",
    "Takes one whole turn of the agent back in one step: the blocks it touched go back as they " +
      "were before the turn, except blocks someone else changed since, which stay and are " +
      "counted. Refused by name for a turn this chat did not have. It is the person's decision, " +
      "offered to no agent.",
    CHAT_TURN_INPUT,
  ),
  view(
    "app.chat.turn.redo",
    "Redo the agent's turn",
    "Gives a turn back after its Undo, leaving the board as it was after the turn. Allowed only " +
      "while the Undo is still the last step of the person's history. Refused by name for a turn " +
      "that is not undone. It is the person's decision, offered to no agent.",
    CHAT_TURN_INPUT,
  ),
  view(
    "app.chat.turn.show",
    "Show what the agent's turn changed",
    "Selects and rings, on its board, the blocks a turn of the agent changed that are still " +
      "there, opening the board first when it is not on screen. Changes only the person's own " +
      "selection and view, never board data. Refused by name for a turn this chat did not have.",
    CHAT_TURN_INPUT,
  ),
  view(
    "app.chat.ask",
    "Ask before the agent edits",
    "Turns asking before edits on or off for this chat (the default), or as the device's default " +
      "with `scope: device`. Turning it on again is the way back from Allow for this chat. It " +
      "takes effect from the next turn and is the person's decision, offered to no agent.",
    CHAT_ASK_INPUT,
  ),
  view(
    "app.chat.step.show",
    "Show a step of the agent on the board",
    "Shows the blocks one step of the agent touched: opens the step's board when it is not on " +
      "screen, selects the blocks that are still there, frames them above the chat and rings them " +
      "in the agent's color. Refused by name for a step this chat does not have, one that named no " +
      "blocks, or one of a board that is not in this vault. It changes only the person's own " +
      "selection and view, never board data.",
    CHAT_STEP_SHOW_INPUT,
  ),
  view(
    "app.chat.resize",
    "Resize the agent chat",
    "Sets the docked column's width in pixels (from 360 to 560) with `width`, or gives it its " +
      "default with `reset`. Takes one of the two. The width is kept for the window.",
    CHAT_RESIZE_INPUT,
  ),
  view(
    "app.chat.model.menu",
    "Open the chat's model menu",
    "Opens the menu of models the agent chat's agent can be set to, with the keyboard in its " +
      "search field: the favorites, the models used last and the models each provider offers. " +
      "Choosing one is `app.agent.model.set`. Refused by name when the chat shows no model " +
      "chip. It changes no data until a model is chosen.",
    NOTHING,
  ),
  view(
    "app.chat.provider.open",
    "Open a provider's settings from the chat",
    "Opens Settings, Agents, where a provider's key is replaced and a provider is removed or " +
      "set up. The one way forward for an agent that is turned off because its provider's key " +
      "is gone or its provider cannot be reached. It changes nothing by itself.",
    CHAT_PROVIDER_OPEN_INPUT,
  ),
  ...CONTEXT_VIEW_COMMANDS,
]);

/**
 * The names of the shape commands, for the model entry and the tests.
 */
export const CHAT_COMMAND_NAMES: readonly string[] = Object.freeze(
  CHAT_VIEW_COMMANDS.map((command) => command.name),
);
