/**
 * @module
 * A registered command as the tool `tools/list` describes, the same bytes whichever mode a session is
 * in: its own input, with the arguments the gateway adds (the board every board command acts on, and
 * for an edit the note and the edit session), and what it answers when it says so.
 */
import {
  type Command,
  type JsonSchema,
  list,
  offeredWithout,
  optional,
  text,
  toolName,
  unavailableKinds,
} from "@notorious/commands";
import { BOARD_ID_PATTERN, EDIT_GROUP_PATTERN, MAX_NOTE } from "@notorious/protocol";
import { check, dictionary, fieldsOf, unknownValue } from "@notorious/validation";
import type { Tool, ToolContext } from "./tools.ts";

/**
 * The `board` argument every board tool takes.
 */
export const BOARD = text({
  max: 26,
  pattern: BOARD_ID_PATTERN,
  description: "The board's id, as board_list gives it",
});

/**
 * The `note` argument an edit's tool takes.
 */
export const NOTE = text({
  max: MAX_NOTE,
  description: "Why you are making this change, for the activity log",
});

/**
 * The `editSession` argument an edit's tool takes.
 */
export const EDIT_SESSION = text({
  max: 64,
  pattern: EDIT_GROUP_PATTERN,
  description: "An id you choose for one editing session (letters, digits and hyphens). " +
    "Consecutive text edits of one session to the same blocks are undone as one change.",
});

/**
 * The parts of an object's JSON Schema a tool's schema builds on: its fields, and the names of
 * the ones it requires.
 */
const OBJECT_JSON_SCHEMA = fieldsOf({
  properties: dictionary(unknownValue(), { max: 1_000 }),
  required: optional(list(text({ max: 200 }), { max: 1_000 })),
});

/**
 * A command's input schema (`json`) with the board, and for an edit the note, added.
 */
function boardSchema(command: Command, json: JsonSchema = command.input.json): JsonSchema {
  // Every command's input is an object schema, so its JSON Schema names its fields and the
  // ones required; one that does not adds nothing but the board.
  const read = check(OBJECT_JSON_SCHEMA, json);
  const properties = read.ok ? read.value.properties : {};
  const required = read.ok ? read.value.required ?? [] : [];
  return {
    ...json,
    properties: {
      board: BOARD.json,
      ...properties,
      ...(command.kind === "edit" ? { note: NOTE.json, editSession: EDIT_SESSION.json } : {}),
    },
    required: ["board", ...required],
  };
}

/**
 * The tool of one command, the same in either mode: its own input, with the board when it acts on
 * one, and what it answers when it says so.
 */
export function toolOf(context: ToolContext, command: Command): Tool {
  const { description, input } = offeredWithout(command, unavailableKinds(context.registry));
  return {
    name: toolName(command.name),
    title: command.title,
    description,
    inputSchema: command.kind === "edit" || command.kind === "request" ||
        command.kind === "selection" || command.kind === "render"
      ? boardSchema(command, input)
      : input,
    ...(command.output === undefined ? {} : { outputSchema: command.output.json }),
    annotations: { readOnlyHint: command.effect === "read" },
  };
}
