/**
 * @module
 *
 * The schema library for command input and the Core API's messages, built on
 * `@notorious/validation` and so on Valibot (ADR-0045). One description of a value does two jobs:
 * it reads an untrusted value (an MCP tool call, a page's request) into a typed value, refusing
 * anything else by name, and it writes the JSON Schema an MCP client shows its model and a client
 * in another language is checked against. It lives here, in the protocol, so the commands package
 * and the Core API (coreApi.ts) describe values one way.
 *
 * Each schema here is a validation schema that also carries the two members its callers use,
 * `read(value, path)` and `json`, so they read it as before. Inputs are plain JSON: objects with
 * known fields, strings, numbers, booleans, lists and null. A field that is not described is
 * refused, so a typo or an injected `__proto__` never reaches a command.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import * as validation from "@notorious/validation";

/**
 * The JSON Schema an input is described by, as MCP sends it to clients.
 */
export type JsonSchema = validation.JsonSchema;

/**
 * What a schema here carries beside being a validation schema.
 */
export interface Readable<Value> {
  /**
   * Reads an untrusted value at `path` (for messages), or throws an InputError.
   */
  read(value: unknown, path: string): Value;
  /**
   * The value as JSON Schema.
   */
  readonly json: JsonSchema;
}

/**
 * A description of one kind of value: how to read it and how to describe it.
 */
export type Schema<Value> = validation.Schema<Value> & Readable<Value>;

/**
 * The type a schema reads.
 */
export type Infer<Described extends validation.Schema<unknown>> = validation.Infer<Described>;

/**
 * The fields of an object schema: each one's schema, or an `optional` one.
 */
export type Fields = validation.ObjectFields;

/**
 * A field that may be left out.
 */
export type Optional<Value> = validation.OptionalField<validation.Schema<Value>>;

/**
 * The type an object schema with these fields reads: required fields, then optional ones.
 */
export type ObjectOf<Described extends Fields> = validation.Infer<
  validation.ObjectSchema<Described>
>;

/**
 * An input that does not match its schema, with the path to the first problem.
 */
export class InputError extends validation.ValidationError {
  constructor(path: string, message: string) {
    super({ path, message });
    this.name = "InputError";
  }
}

/**
 * `schema` with `read` and `json` attached. The JSON Schema is written the first time `json` is
 * read and kept: schemas are made when their module loads, thousands of them, and only the MCP
 * gateway and the Core API document ever read the JSON Schema. `json` is not listed among the
 * schema's own properties, so copying a schema does not write it.
 */
function readable<Value>(schema: validation.Schema<Value>): Schema<Value> {
  let written: JsonSchema | undefined;
  Object.defineProperties(schema, {
    read: {
      enumerable: true,
      configurable: true,
      value(value: unknown, path: string): Value {
        const result = validation.check(schema, value, path);
        if (!result.ok) throw new InputError(result.problem.path, result.problem.message);
        return result.value;
      },
    },
    json: {
      configurable: true,
      get(): JsonSchema {
        written ??= validation.jsonSchema(schema);
        return written;
      },
    },
  });
  if (!hasReadable(schema)) {
    throw new InvalidOperationError({ message: "a schema could not be made readable" });
  }
  return schema;
}

/**
 * Whether `schema` carries `read` and `json`, checked by name so that `json` is not written.
 */
function hasReadable<Value>(schema: validation.Schema<Value>): schema is Schema<Value> {
  return "read" in schema && "json" in schema;
}

/**
 * Text, with a length limit and an optional pattern it must match.
 */
export function text(options: validation.TextOptions): Schema<string> {
  return readable(validation.text(options));
}

/**
 * A finite number within bounds, optionally whole. Minus zero is read as zero.
 */
export function number(options: validation.NumberOptions): Schema<number> {
  return readable(validation.number(options));
}

/**
 * True or false.
 */
export function boolean(description?: string): Schema<boolean> {
  return readable(validation.boolean(description));
}

/**
 * One of a fixed set of text values.
 */
export function oneOf<const Choice extends string>(
  values: readonly Choice[],
  description?: string,
): Schema<Choice> {
  return readable(validation.oneOf(values, description));
}

/**
 * A value that may also be null.
 */
export function nullable<Value>(inner: validation.Schema<Value>): Schema<Value | null> {
  return readable(validation.nullable(inner));
}

/**
 * A list of values, with a length limit, optionally with no value twice.
 */
export function list<Value>(
  item: validation.Schema<Value>,
  options: validation.ListOptions,
): Schema<Value[]> {
  return readable(validation.list(item, options));
}

/**
 * An object whose field names are not known ahead, such as summaries by board, each value
 * matching `value`, with a limit on how many fields it holds.
 */
export function dictionary<Value>(
  value: validation.Schema<Value>,
  options: validation.DictionaryOptions,
): Schema<Record<string, Value>> {
  return readable(validation.dictionary(value, options));
}

/**
 * A value matching any one of `options`, tried in order.
 */
export function union<const Options extends readonly validation.Schema<unknown>[]>(
  options: Options,
): Schema<validation.Infer<Options[number]>> {
  return readable(validation.union(options));
}

/**
 * One of several objects told apart by their `key` field, such as a reply's `ok`. Only the
 * object whose tag matches is read, so a refusal names that object's own field.
 */
export function variant<
  const Key extends string,
  const Options extends validation.VariantOptions<Key>,
>(key: Key, options: Options): Schema<validation.Infer<Options[number]>> {
  return readable(validation.variant(key, options));
}

/**
 * Marks a field as one that may be left out.
 */
export function optional<const Wrapped extends validation.Schema<unknown>>(
  schema: Wrapped,
): validation.OptionalField<Wrapped> {
  return validation.optional(schema);
}

/**
 * An object with exactly these fields: every required one present, no other field allowed.
 */
export function object<const Described extends Fields>(
  fields: Described,
  description?: string,
): Schema<ObjectOf<Described>> {
  return readable(validation.describe(validation.object(fields), description));
}

/**
 * Any value, read as it is: for a field another schema reads later, such as a command's input,
 * which the board actor reads against that command's own schema.
 */
export function anything(description?: string): Schema<unknown> {
  return readable(validation.unknownValue(description));
}

/**
 * No value: what a method that only does something answers, null or left out.
 */
export function nothing(description?: string): Schema<unknown> {
  const empty = validation.refine(
    validation.unknownValue(),
    (value) => value === null || value === undefined,
    "must be nothing",
  );
  return readable(validation.describe(empty, description));
}

/**
 * Exactly one value: a message's `type`, or a reply's `ok`.
 */
export function constant<const Value extends string | number | boolean>(
  expected: Value,
  description?: string,
): Schema<Value> {
  return readable(validation.literal(expected, description));
}
