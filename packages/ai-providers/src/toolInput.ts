/**
 * @module
 * Reads what a model sent for a tool call (ADR-0530 decision 5). A model is untrusted input: its
 * tool name must be a plain identifier and not a prototype name, and its arguments must be one
 * JSON object of bounded size and depth that holds no prototype key at any level. A call that
 * fails any of this is refused by name and never reaches the gateway.
 */
import { ModelRequestError } from "./modelErrors.ts";
import { TOOL_NAME_PATTERN } from "./providerTypes.ts";

/**
 * The longest tool input read, in characters.
 */
export const MAX_TOOL_INPUT_CHARACTERS = 64 * 1024;

/**
 * The deepest a tool input may nest.
 */
export const MAX_TOOL_INPUT_DEPTH = 32;

/**
 * Names that would reach the prototype chain if used as a key or a lookup.
 */
const PROTOTYPE_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

/**
 * True when `name` is a plain tool name and not a name on the prototype chain.
 */
export function isToolName(name: string): boolean {
  return TOOL_NAME_PATTERN.test(name) && !PROTOTYPE_NAMES.has(name);
}

/**
 * True when a value holds a prototype key at any level, or nests deeper than the limit.
 */
function isHostile(value: unknown, depth: number): boolean {
  if (depth > MAX_TOOL_INPUT_DEPTH) return true;
  if (Array.isArray(value)) return value.some((item) => isHostile(item, depth + 1));
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, item]) =>
    PROTOTYPE_NAMES.has(key) || isHostile(item, depth + 1)
  );
}

/**
 * Reads a tool call's arguments as JSON text into an object, or throws a `ModelRequestError`. An
 * empty text is an empty object, which is what a model with no arguments sends.
 */
export function readToolInput(text: string): Readonly<Record<string, unknown>> {
  if (text.length > MAX_TOOL_INPUT_CHARACTERS) {
    throw new ModelRequestError("the tool input is too long", { limit: MAX_TOOL_INPUT_CHARACTERS });
  }
  if (text.trim() === "") return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) throw new ModelRequestError("the tool input is not JSON");
    throw error;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ModelRequestError("the tool input is not an object");
  }
  if (isHostile(value, 0)) throw new ModelRequestError("the tool input holds a prototype key");
  // A fresh object with the default prototype, so nothing of the parsed value's own is kept.
  return Object.fromEntries(Object.entries(value));
}
