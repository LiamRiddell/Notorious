/**
 * @module
 * Runs the chat's context commands (agent chat step 5): reads the input against the command's
 * schema, reads the window's context once, asks the pure state functions and publishes the one
 * change, or refuses by name with a `PageCommandError`. The chips' buttons, the keys on a focused
 * chip and an agent over MCP all come through `runChatCommand`, which hands the context commands
 * here, so a press and a tool call get the same answer.
 */
import { PageCommandError } from "@notorious/app/plugin";
import {
  addContext,
  type AddRequest,
  type ContextChange,
  type ContextRefusal,
  pinLive,
  removeChip,
  setFollow,
  unpin,
} from "./chatContextState.ts";
import { KNOWN_KINDS, readContextInput, readViewIds } from "./chatContextSource.ts";
import { ADD_KINDS } from "./chatContextCommands.ts";
import type { ContextInput } from "./chatContext.ts";
import type { ChatStore } from "./chatStore.ts";

/**
 * What the commands read of the window, which a test replaces.
 */
export interface ContextSource {
  input(): ContextInput;
  viewIds(): readonly string[];
}

/**
 * The window's own source.
 */
export const WINDOW_SOURCE: ContextSource = Object.freeze({
  input: readContextInput,
  viewIds: readViewIds,
});

/**
 * What each refusal says, in plain words for the log and the agent.
 */
export const CONTEXT_REFUSALS: Readonly<Record<ContextRefusal, string>> = Object.freeze({
  pinLimit: "a chat holds up to 8 pinned items, so remove one first",
  noSuchChip: "there is no such chip in the chat's context",
  noBoard: "no board is on screen",
  noVault: "no vault is open",
  notOnBoard: "those blocks are not on the board on screen",
  nothingToPin: "there is nothing there to add",
  needsOneBlock: "a block chip takes exactly one block",
  notAFrame: "a frame chip takes the id of one frame",
  noSuchBoard: "the vault has no such board",
  notPinnable: "that chip cannot be pinned",
});

/**
 * The names of the context commands.
 */
export const CONTEXT_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "app.chat.context.add",
  "app.chat.context.pin",
  "app.chat.context.remove",
  "app.chat.context.follow",
]);

/**
 * Makes the change `name` asks for on the context as it is now.
 */
function changeFor(
  name: string,
  fields: Readonly<Record<string, unknown>>,
  source: ContextSource,
): (state: Parameters<typeof removeChip>[0]) => ContextChange {
  const chip = typeof fields["chip"] === "string" ? fields["chip"] : "";
  if (name === "app.chat.context.follow") return (state) => setFollow(state, fields["on"] === true);
  if (name === "app.chat.context.remove") return (state) => removeChip(state, chip);
  if (name === "app.chat.context.pin") {
    return (state) =>
      fields["pinned"] === false
        ? unpin(state, chip)
        : pinLive(state, chip, source.input(), KNOWN_KINDS);
  }
  const request: AddRequest = {
    kind: addKind(fields["kind"]),
    ...(Array.isArray(fields["ids"]) ? { ids: fields["ids"].filter(isText) } : {}),
    ...(typeof fields["board"] === "string" ? { board: fields["board"] } : {}),
  };
  return (state) =>
    addContext(
      state,
      request,
      source.input(),
      request.kind === "view" ? source.viewIds() : [],
      KNOWN_KINDS,
    );
}

/**
 * Whether `value` is text.
 */
function isText(value: unknown): value is string {
  return typeof value === "string";
}

/**
 * The kind an add request names, which the schema has already limited to the known ones.
 */
function addKind(value: unknown): AddRequest["kind"] {
  const known = ADD_KINDS.find((kind) => kind === value);
  if (known !== undefined) return known;
  throw new PageCommandError("app.chat.context.add takes a kind it knows");
}

/**
 * Runs the context command `name` with its already read `fields` on `store`. A refusal throws a
 * PageCommandError that names why, and nothing changes.
 */
export function runContextCommand(
  name: string,
  fields: Readonly<Record<string, unknown>>,
  store: ChatStore,
  source: ContextSource = WINDOW_SOURCE,
): void {
  const result = store.changeContext(changeFor(name, fields, source));
  if (!result.ok) {
    throw new PageCommandError(`${name}: ${CONTEXT_REFUSALS[result.refusal]}`);
  }
}
