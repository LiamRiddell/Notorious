/**
 * @module
 * Reads a text command's input the way the board does, through the command fields
 * `@notorious/commands` declares, so a test that applies the commands to a string reads the
 * same shape the board would and fails by name on one it would refuse.
 */
import { FIELDS } from "@notorious/commands";
import { fieldsOf, type Infer, optional, ownField, read } from "@notorious/validation";
import type { CommandCall } from "../src/edits.ts";

/**
 * The fields the text commands carry: where an insert or a delete lands, how much a delete
 * takes, the text an insert adds and the title a rename sets. Each command carries only its
 * own, and the block id is left unread.
 */
const TEXT_CALL_INPUT = fieldsOf({
  at: optional(FIELDS.position),
  length: optional(FIELDS.position),
  text: optional(FIELDS.text),
  title: optional(FIELDS.title),
});

/**
 * A text command's input, read through the board's own fields.
 */
export type TextCallInput = Infer<typeof TEXT_CALL_INPUT>;

/**
 * Reads `call`'s input, or throws a validation error naming the command and the field the
 * board would refuse.
 */
export function textCallInput(call: CommandCall): TextCallInput {
  return read(TEXT_CALL_INPUT, call.input, call.command);
}

/**
 * Reads `call`'s input as it is, without the board's limits: for a test that types into the
 * middle of a character on purpose to prove two sides still converge, which the board itself
 * would refuse. A field that is missing or of another type is left out.
 */
export function rawTextCallInput(call: CommandCall): TextCallInput {
  const number = (name: string): number | undefined => {
    const value = ownField(call.input, name);
    return typeof value === "number" ? value : undefined;
  };
  const string = (name: string): string | undefined => {
    const value = ownField(call.input, name);
    return typeof value === "string" ? value : undefined;
  };
  return {
    at: number("at"),
    length: number("length"),
    text: string("text"),
    title: string("title"),
  };
}
