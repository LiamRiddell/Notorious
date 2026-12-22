/**
 * @module
 * The one path every request for a shape takes (agent chat step 4): `runChatCommand` reads a shape
 * command's input against its schema, asks the store's machine, and answers what happened or
 * refuses by name. The registered commands' handlers, the title bar's button, the pills and the
 * keys inside the chat all call it, so a key reaches nothing the command does not, and an agent over
 * MCP and a person with a pointer get the same answer.
 *
 * ```mermaid
 * flowchart LR
 *   AGENT["MCP tool app_chat_dock"] --> HANDLER["Handler"]
 *   KEY["Ctrl+J, Escape"] --> RUN["runChatCommand"]
 *   BUTTON["Title bar button, pills"] --> RUN
 *   HANDLER --> RUN
 *   RUN -->|"read the input"| SCHEMA["CHAT_VIEW_COMMANDS"]
 *   RUN --> STORE["ChatStore.apply"]
 *   STORE -->|"refusal"| ERROR["PageCommandError by name"]
 * ```
 */
import { PageCommandError, useAppStore } from "@notorious/app/plugin";
import { DEVICE_STATE_KEPT } from "@notorious/protocol";
import { requestModelMenu } from "./modelMenuBus.ts";
import { CHAT_VIEW_COMMANDS, RESIZE_MAX, RESIZE_MIN } from "./chatCommands.ts";
import { type ShapeEvent, type ShapeOutcome, type ShapeRefusal } from "./chatShape.ts";
import { CONTEXT_COMMAND_NAMES, type ContextSource, runContextCommand } from "./chatContextRun.ts";
import { type ChatStore, chatStore } from "./chatStore.ts";
import {
  REFUSAL_WORDS,
  reportUnexpected,
  type SendDeps,
  startSend,
  stopTurn,
  windowSendDeps,
} from "./chatSend.ts";
import type { ShowDeps } from "./stepBoard.ts";
import { windowShowDeps } from "./stepBoard.ts";
import { showAndSay, stepToShow } from "./stepShow.ts";
import { answerApproval, showTurn, stepTurn } from "./turnCommands.ts";

/**
 * The names of the approval, turn and asking commands.
 */
const TURN_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "app.chat.approve",
  "app.chat.deny",
  "app.chat.turn.undo",
  "app.chat.turn.redo",
  "app.chat.turn.show",
  "app.chat.ask",
]);

/**
 * What each refusal says, in plain words for the log and the agent.
 */
const REFUSALS: Readonly<Record<ShapeRefusal, string>> = Object.freeze({
  needsCanvas: "the chat floats and rests as a bar over a board, and this screen has no board",
  tooNarrow: "the window is too narrow to dock the chat beside the screen",
  nothingToDo: "the chat is not open",
});

/**
 * The shape request each command makes, by command name.
 */
const EVENTS: ReadonlyMap<string, (input: unknown) => ShapeEvent> = new Map<
  string,
  (input: unknown) => ShapeEvent
>([
  ["app.chat.toggle", () => ({ kind: "toggle" })],
  ["app.chat.close", () => ({ kind: "close" })],
  ["app.chat.leave", () => ({ kind: "leave" })],
  ["app.chat.expand", () => ({ kind: "expand" })],
  ["app.chat.collapse", () => ({ kind: "collapse" })],
  ["app.chat.dock", () => ({ kind: "dock" })],
  ["app.chat.float", () => ({ kind: "float" })],
  ["app.chat.full_screen", () => ({ kind: "fullScreen" })],
]);

/**
 * Reads `input` against the schema of the command `name`, which is one of the shape commands.
 */
function readInput(name: string, input: unknown): Readonly<Record<string, unknown>> {
  const command = CHAT_VIEW_COMMANDS.find((each) => each.name === name);
  if (command === undefined) throw new PageCommandError(`${name} is not a chat command`);
  const read: unknown = command.input.read(input ?? {}, "input");
  return typeof read === "object" && read !== null ? Object.fromEntries(Object.entries(read)) : {};
}

/**
 * The width a resize request names, or null when it asks for the default. Exactly one of `width` and
 * `reset` is allowed; both or neither is refused by name.
 */
function requestedWidth(fields: Readonly<Record<string, unknown>>): number | null {
  const { width, reset } = fields;
  const hasWidth = typeof width === "number";
  const hasReset = reset === true;
  if (hasWidth === hasReset) {
    throw new PageCommandError(
      "app.chat.resize takes either a width or reset, not both or neither",
    );
  }
  if (hasWidth && (width < RESIZE_MIN || width > RESIZE_MAX)) {
    throw new PageCommandError("app.chat.resize takes a width within the column's range");
  }
  return hasWidth ? width : null;
}

/**
 * Opens into the shape `fields` name, refusing a saved chat there is none of.
 */
function openEvent(fields: Readonly<Record<string, unknown>>): ShapeEvent {
  if (fields["chat"] !== undefined) {
    throw new PageCommandError("app.chat.open: there are no saved chats to open yet");
  }
  const shape = fields["shape"];
  return {
    kind: "open",
    shape: shape === "bar" || shape === "floating" || shape === "docked" || shape === "full_screen"
      ? shape
      : undefined,
  };
}

/**
 * Runs `app.chat.send` or `app.chat.stop`: a send opens the chat as the floating panel when it
 * was the bar or closed, and a refusal throws by name with nothing changed. The turn runs on after
 * the command returns; its end is the chat's own line.
 */
function runTurnCommand(
  name: string,
  fields: Readonly<Record<string, unknown>>,
  store: ChatStore,
  deps: SendDeps,
): void {
  if (name === "app.chat.stop") {
    stopTurn(store, deps);
    return;
  }
  const said = typeof fields["text"] === "string" ? fields["text"] : undefined;
  const started = startSend(store, deps, said);
  if (!started.ok) throw new PageCommandError(`${name}: ${REFUSAL_WORDS[started.why]}`);
  // The reply is seen where the question was asked: the bar and a closed chat grow into the panel.
  const shape = store.snapshot().shape.shape;
  if (shape === "bar" || shape === "closed") store.apply({ kind: "expand" });
}

/**
 * Runs `app.chat.new`: the chat starts again, and the core is told the old chat was left behind so
 * the board's earlier conversation does not come back after a reload (ADR-0670). A refusal throws by
 * name with nothing changed. The core's answer is awaited by nobody: a failure is the watchdog's.
 */
function runNewChat(store: ChatStore, deps: SendDeps): void {
  const left = store.startAgain();
  if (left === null) {
    const busy = store.snapshot().session.turn !== null;
    throw new PageCommandError(
      busy
        ? "app.chat.new: the agent is still answering, so wait or stop it first"
        : "app.chat.new: this chat has nothing said yet",
    );
  }
  const value = JSON.stringify({ forget: left });
  deps.commands()?.command("app.device.keep", { key: "chat.turns", value }, DEVICE_STATE_KEPT)
    .catch(reportUnexpected);
}

/**
 * Runs `app.chat.step.show`: the step is looked up and checked now, so a refusal throws by name; the
 * board is opened and the blocks shown after the command returns.
 */
function runStepShow(
  fields: Readonly<Record<string, unknown>>,
  store: ChatStore,
  deps: ShowDeps,
): void {
  const id = fields["step"];
  if (typeof id !== "string") throw new PageCommandError("app.chat.step.show needs a step id");
  // A failure after the refusals is the watchdog's; the command has answered by then.
  showAndSay(stepToShow(id, store), deps).catch((error: unknown) => reportError(error));
}

/**
 * Runs the approval, turn and asking commands. A refusal by name is thrown now; the work goes on
 * after the command returns, and a failure of it is the watchdog's, never an unhandled promise.
 */
function runTurnControl(
  name: string,
  fields: Readonly<Record<string, unknown>>,
  store: ChatStore,
  deps: SendDeps,
  show: ShowDeps,
): void {
  const request = fields["request"];
  const turn = fields["turn"];
  const failed = (error: unknown): void => reportError(error);
  if (name === "app.chat.ask") {
    store.setAsk(fields["scope"] === "device" ? "device" : "chat", fields["on"] === true);
  } else if (name === "app.chat.approve" || name === "app.chat.deny") {
    const answer = name === "app.chat.deny" ? "deny" : fields["scope"] === "chat" ? "chat" : "once";
    if (typeof request !== "string") throw new PageCommandError(`${name} needs a request id`);
    answerApproval(store, deps, request, answer).catch(failed);
  } else if (typeof turn !== "string") {
    throw new PageCommandError(`${name} needs a turn id`);
  } else if (name === "app.chat.turn.show") {
    showTurn(store, turn, show).catch(failed);
  } else {
    stepTurn(store, deps, turn, name === "app.chat.turn.undo").catch(failed);
  }
}

/**
 * What a request came to, for a caller that moves the keyboard or says words.
 */
export interface ChatRun {
  readonly outcome: ShapeOutcome | null;
  /**
   * The docked width after a resize, or null for any other command.
   */
  readonly width: number | null;
}

/**
 * Runs the shape command `name` with `input` on `store`: reads the input, asks the machine and
 * answers the outcome. A refusal throws a PageCommandError naming why, and nothing changes.
 */
export function runChatCommand(
  name: string,
  input: unknown = {},
  store: ChatStore = chatStore,
  source?: ContextSource,
  deps: SendDeps = windowSendDeps(store),
  show: ShowDeps = windowShowDeps(),
): ChatRun {
  // The input is read against the command's own schema before anything is run.
  const fields = readInput(name, input);
  if (name === "app.chat.step.show") {
    runStepShow(fields, store, show);
    return { outcome: null, width: null };
  }
  if (name === "app.chat.new") {
    runNewChat(store, deps);
    return { outcome: null, width: null };
  }
  if (name === "app.chat.send" || name === "app.chat.stop") {
    runTurnCommand(name, fields, store, deps);
    return { outcome: null, width: null };
  }
  if (TURN_COMMAND_NAMES.has(name)) {
    runTurnControl(name, fields, store, deps, show);
    return { outcome: null, width: null };
  }
  if (CONTEXT_COMMAND_NAMES.has(name)) {
    runContextCommand(name, fields, store, source);
    return { outcome: null, width: null };
  }
  if (name === "app.chat.model.menu") {
    if (!requestModelMenu()) {
      throw new PageCommandError(`${name}: the chat shows no model chip, so there is no menu`);
    }
    return { outcome: null, width: null };
  }
  if (name === "app.chat.provider.open") {
    // The one way forward for a provider that needs the person: Settings, Agents.
    useAppStore.getState().openSettings("agents");
    return { outcome: null, width: null };
  }
  if (name === "app.chat.resize") {
    const width = requestedWidth(fields);
    return { outcome: null, width: width === null ? store.resetWidth() : store.setWidth(width) };
  }
  const event = name === "app.chat.open" ? openEvent(fields) : EVENTS.get(name)?.(fields);
  if (event === undefined) throw new PageCommandError(`${name} is not a chat command`);
  const outcome = store.apply(event);
  if (outcome.refusal !== null) throw new PageCommandError(`${name}: ${REFUSALS[outcome.refusal]}`);
  return { outcome, width: null };
}
