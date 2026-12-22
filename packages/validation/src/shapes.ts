/**
 * @module
 *
 * Schemas for values made of other values: objects with known fields, optional and nullable
 * values, lists, and choices between shapes. An object reads exactly its described fields: a
 * field it does not describe (a typo, an injected `__proto__`) is refused, and what it gives is
 * a new plain object holding only the described fields, so nothing the input carried along can
 * reach the code that uses it. Only a plain object is read: an array, an instance of a class or
 * an object made from another prototype is refused, so no field can be inherited.
 */
import { ArgumentError } from "./errors/notoriousError.ts";
import * as valibot from "valibot";
import type {
  Infer,
  ObjectFields,
  ObjectSchema,
  OptionalField,
  Schema,
  VariantOptions,
} from "./schema.ts";
import { describe } from "./description.ts";
import { countOf } from "./words.ts";

/**
 * The limits on a list.
 */
export interface ListOptions {
  /**
   * The most items it may hold. It is checked before any item is read, so a huge list is
   * refused at once.
   */
  readonly max: number;
  /**
   * The fewest items it may hold; none when left out.
   */
  readonly min?: number;
  /**
   * When true, no value may appear twice (compared as `Set` compares them).
   */
  readonly unique?: boolean;
  /**
   * What the value is, for people and for the JSON Schema an MCP client reads.
   */
  readonly description?: string;
}

/**
 * The limits on a dictionary.
 */
export interface DictionaryOptions {
  /**
   * The most fields it may hold, counted before any value is read.
   */
  readonly max: number;
  /**
   * What every field name must match, such as a board id; any name when left out.
   */
  readonly names?: RegExp;
  /**
   * What the value is, for people and for the JSON Schema an MCP client reads.
   */
  readonly description?: string;
}

/**
 * Field names a dictionary refuses because they name what every object inherits: reading them
 * into a new object would change its prototype or shadow its constructor.
 */
const INHERITED_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * The words for an object schema's own refusals: not an object, a field it does not describe,
 * or a described field that is missing.
 */
function objectMessage(issue: valibot.StrictObjectIssue): string {
  if (issue.expected === "never") {
    return `unexpected field ${JSON.stringify(String(issue.input).slice(0, 64))}`;
  }
  if (issue.expected.startsWith('"')) return `missing field ${issue.expected}`;
  return "must be an object";
}

/**
 * The names every plain object inherits (`toString`, `constructor`, `valueOf` and the rest).
 * Valibot counts an inherited name as a present field, so an object schema never describes one.
 */
const OBJECT_MEMBERS: ReadonlySet<string> = new Set(Object.getOwnPropertyNames(Object.prototype));

/**
 * True for a plain object: one written as `{}`, parsed from JSON, or made with a null
 * prototype. Arrays, class instances and objects made from another prototype are not.
 */
function isPlainObject(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Why `value` is not a plain object, in the words an object schema's refusal uses.
 */
function notPlainMessage(value: unknown): string {
  return typeof value === "object" && value !== null
    ? "must be a plain object"
    : "must be an object";
}

/**
 * The refusal of a value that is not a plain object, in the shape Valibot reports an object's
 * own problems.
 */
function notPlain(
  value: unknown,
  config: valibot.Config<valibot.BaseIssue<unknown>>,
): valibot.FailureDataset<valibot.StrictObjectIssue> {
  const issue: valibot.StrictObjectIssue = {
    kind: "schema",
    type: "strict_object",
    input: value,
    expected: "Object",
    received: Array.isArray(value) ? "Array" : "Object",
    message: notPlainMessage(value),
    lang: config.lang,
    abortEarly: config.abortEarly,
    abortPipeEarly: config.abortPipeEarly,
  };
  return { typed: false, value, issues: [issue] };
}

/**
 * The same refusal, for a schema that reads some fields of an object.
 */
function notPlainForFields(
  value: unknown,
  config: valibot.Config<valibot.BaseIssue<unknown>>,
): valibot.FailureDataset<valibot.ObjectIssue> {
  const issue: valibot.ObjectIssue = {
    kind: "schema",
    type: "object",
    input: value,
    expected: "Object",
    received: Array.isArray(value) ? "Array" : "Object",
    message: notPlainMessage(value),
    lang: config.lang,
    abortEarly: config.abortEarly,
    abortPipeEarly: config.abortPipeEarly,
  };
  return { typed: false, value, issues: [issue] };
}

/**
 * Refuses `fields` when one is named after a member every object inherits, which `{}` would
 * otherwise appear to hold.
 */
function refuseInheritedNames(fields: ObjectFields): void {
  const inherited = Object.keys(fields).find((name) => OBJECT_MEMBERS.has(name));
  if (inherited !== undefined) {
    throw new ArgumentError({
      message: `an object schema cannot describe the inherited name "${inherited}"`,
    });
  }
}

/**
 * An object with exactly `fields`: each described field is read with its schema, a field
 * wrapped in `optional` may be left out, and any other field is refused. Only a plain object
 * is read. Valibot counts an inherited name as a present field, so a value from another
 * prototype is refused before its fields are read, and a field named after a member every
 * object inherits is refused when the schema is made: `{}` would otherwise appear to hold it.
 */
export function object<const Fields extends ObjectFields>(fields: Fields): ObjectSchema<Fields> {
  refuseInheritedNames(fields);
  const schema = valibot.strictObject(fields, objectMessage);
  const readFields = schema["~run"];
  // The plainness check runs inside the schema itself, so it holds wherever the schema is used:
  // nested in another object, in a list, or as an option of a variant.
  const readPlain: typeof readFields = (dataset, config) =>
    isPlainObject(dataset.value)
      ? readFields.call(schema, dataset, config)
      : notPlain(dataset.value, config);
  return Object.assign(schema, { "~run": readPlain });
}

/**
 * The words for the refusals of a schema that reads some fields: not an object, or a described
 * field that is missing.
 */
function fieldsMessage(issue: valibot.ObjectIssue): string {
  return issue.expected.startsWith('"') ? `missing field ${issue.expected}` : "must be an object";
}

/**
 * Reads only `fields` from a plain object and leaves every other field unread, for a value
 * that is looked at before it is read in full, such as a message's `type` or `id`. What it
 * gives holds only the described fields.
 */
export function fieldsOf<const Fields extends ObjectFields>(
  fields: Fields,
): Schema<Infer<ObjectSchema<Fields>>> {
  refuseInheritedNames(fields);
  const schema = valibot.object(fields, fieldsMessage);
  const readFields = schema["~run"];
  const readPlain: typeof readFields = (dataset, config) =>
    isPlainObject(dataset.value)
      ? readFields.call(schema, dataset, config)
      : notPlainForFields(dataset.value, config);
  return Object.assign(schema, { "~run": readPlain });
}

/**
 * A field that may be left out of its object. When present it must match `wrapped`.
 */
export function optional<const Wrapped extends Schema<unknown>>(
  wrapped: Wrapped,
): OptionalField<Wrapped> {
  return valibot.exactOptional(wrapped);
}

/**
 * A value that is either `null` or matches `wrapped`.
 */
export function nullable<const Wrapped extends Schema<unknown>>(
  wrapped: Wrapped,
): Schema<Infer<Wrapped> | null> {
  return valibot.nullable(wrapped);
}

/**
 * True for a list with no holes and no named fields beside its items: a sparse list, or one
 * with extra named fields, could hide entries from a reader.
 */
function isPlainList(items: readonly unknown[]): boolean {
  return Object.keys(items).length === items.length;
}

/**
 * True when no value appears twice in `items`.
 */
function allDifferent(items: readonly unknown[]): boolean {
  return new Set(items).size === items.length;
}

/**
 * A list of `options.min` to `options.max` items, each matching `item`, optionally with no
 * value twice. Its size and plainness are checked before any item is read.
 */
export function list<const Item extends Schema<unknown>>(
  item: Item,
  options: ListOptions,
): Schema<Infer<Item>[]> {
  const most = `must hold at most ${countOf(options.max, "item")}`;
  const fewest = `must hold at least ${countOf(options.min ?? 0, "item")}`;
  // The size is checked before the items and again after them: the JSON Schema is written
  // from the actions after the last schema in a pipe, so only the second copy reaches it.
  let schema: Schema<Infer<Item>[]> = valibot.pipe(
    valibot.custom<unknown[]>((value) => Array.isArray(value), "must be a list"),
    valibot.maxLength(options.max, most),
    valibot.minLength(options.min ?? 0, fewest),
    valibot.check<unknown[], string>(isPlainList, "must be a plain list"),
    valibot.array(item, "must be a list"),
    valibot.maxLength(options.max, most),
  );
  if (options.min !== undefined) {
    schema = valibot.pipe(schema, valibot.minLength(options.min, fewest));
  }
  if (options.unique === true) {
    schema = valibot.pipe(
      schema,
      valibot.check<Infer<Item>[], string>(allDifferent, "names a value twice"),
      valibot.metadata<Infer<Item>[], { readonly uniqueItems: true }>({ uniqueItems: true }),
    );
  }
  return describe(schema, options.description);
}

/**
 * The first field name in `value` that names what every object inherits, if any.
 */
function inheritedName(value: object): string | undefined {
  return Object.keys(value).find((name) => INHERITED_NAMES.has(name));
}

/**
 * An object whose field names are not known ahead (a tool call's parameters), each value
 * matching `value`. It holds at most `options.max` fields, counted before any value is read,
 * and never one named `__proto__`, `constructor` or `prototype`.
 */
export function dictionary<const Value extends Schema<unknown>>(
  value: Value,
  options: DictionaryOptions,
): Schema<Record<string, Infer<Value>>> {
  const most = `must hold at most ${countOf(options.max, "field")}`;
  const schema = valibot.pipe(
    valibot.custom<Record<string, unknown>>(isPlainObject, (issue) => notPlainMessage(issue.input)),
    valibot.maxEntries(options.max, most),
    valibot.check(
      (input) => inheritedName(input) === undefined,
      (issue) => `has a field named "${inheritedName(issue.input)}", which is not allowed`,
    ),
    valibot.record(fieldName(options.names), value, "must be an object"),
    valibot.maxEntries(options.max, most),
  );
  return describe(schema, options.description);
}

/**
 * The schema a dictionary's field names are read through: any text, or text matching `names`.
 */
function fieldName(names: RegExp | undefined): valibot.GenericSchema<string, string> {
  if (names === undefined) return valibot.string();
  return valibot.pipe(
    valibot.string(),
    valibot.regex(
      names,
      (issue) => `has a field named ${JSON.stringify(issue.input)}, which is not allowed`,
    ),
  );
}

/**
 * A value matching any one of `options`, tried in order. When the options are objects told
 * apart by one field, `variant` reads faster and refuses more clearly.
 */
export function union<const Options extends readonly Schema<unknown>[]>(
  options: Options,
): Schema<Infer<Options[number]>> {
  return valibot.union(options, "is not in any of the accepted forms");
}

/**
 * One of several objects told apart by the text in their `key` field, such as a message's
 * `type`. Only the object whose tag matches is read.
 */
export function variant<
  const Key extends string,
  const Options extends VariantOptions<Key>,
>(key: Key, options: Options): Schema<Infer<Options[number]>> {
  return valibot.variant(
    key,
    options,
    (issue) => issue.path === undefined ? "must be an object" : `has no accepted ${key}`,
  );
}
