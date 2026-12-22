/**
 * @module
 *
 * Schemas for single values: text, numbers, true or false, one fixed value, one of a set, and
 * anything at all. Each refusal says what the value must be in plain words, and none repeats the
 * value back, so a hostile input never reaches a message.
 */
import * as valibot from "valibot";
import { describe } from "./description.ts";
import { countOf } from "./words.ts";
import type { Schema } from "./schema.ts";

/**
 * The limits on a text value.
 */
export interface TextOptions {
  /**
   * The most characters (UTF-16 code units) it may hold.
   */
  readonly max: number;
  /**
   * The fewest characters it may hold; none when left out.
   */
  readonly min?: number;
  /**
   * A pattern the whole text must match.
   */
  readonly pattern?: RegExp;
  /**
   * What the value is, for people and for the JSON Schema an MCP client reads.
   */
  readonly description?: string;
}

/**
 * The limits on a number.
 */
export interface NumberOptions {
  readonly min: number;
  readonly max: number;
  /**
   * When true, only whole numbers are read.
   */
  readonly whole?: boolean;
  /**
   * What the value is, for people and for the JSON Schema an MCP client reads.
   */
  readonly description?: string;
  /**
   * One refusal for every way the value can be wrong, for a number that reads better as a
   * sentence ("must be a positive whole number") than as a range up to 2^53 - 1.
   */
  readonly refusal?: string;
}

/**
 * Text of at most `max` characters, holding no broken character (a lone surrogate, which cannot
 * be stored or sent as UTF-8), optionally at least `min` long and matching `pattern`.
 */
export function text(options: TextOptions): Schema<string> {
  let schema: Schema<string> = valibot.pipe(
    valibot.string("must be text"),
    valibot.maxLength(options.max, `must be at most ${countOf(options.max, "character")}`),
    valibot.check((value) => value.isWellFormed(), "holds a broken character (a lone surrogate)"),
  );
  // Each limit is added only when asked for, so the JSON Schema states only real limits.
  if (options.min !== undefined) {
    schema = valibot.pipe(
      schema,
      valibot.minLength(options.min, `must be at least ${countOf(options.min, "character")}`),
    );
  }
  if (options.pattern !== undefined) {
    schema = valibot.pipe(schema, valibot.regex(options.pattern, "is not in the expected form"));
  }
  return describe(schema, options.description);
}

/**
 * A finite number from `min` to `max`, optionally whole. Minus zero is read as zero, so every
 * replica stores and prints the same value.
 */
export function number(options: NumberOptions): Schema<number> {
  const range = options.refusal ?? `must be from ${options.min} to ${options.max}`;
  // A whole number's refusals all say so, whatever the value was instead.
  const kindWord = options.refusal ??
    (options.whole === true ? "must be a whole number" : "must be a number");
  const finite = valibot.pipe(
    valibot.number(kindWord),
    valibot.finite(kindWord),
  );
  const kind: Schema<number> = options.whole === true
    ? valibot.pipe(finite, valibot.integer(kindWord))
    : finite;
  return describe(
    valibot.pipe(
      kind,
      valibot.minValue(options.min, range),
      valibot.maxValue(options.max, range),
      valibot.transform((value: number) => Object.is(value, -0) ? 0 : value),
    ),
    options.description,
  );
}

/**
 * True or false.
 */
export function boolean(description?: string): Schema<boolean> {
  return describe(valibot.boolean("must be true or false"), description);
}

/**
 * Exactly `value`: a message's tag, such as `"ping"`.
 */
export function literal<const Value extends string | number | boolean>(
  value: Value,
  description?: string,
): Schema<Value> {
  return describe(valibot.literal(value, `must be ${JSON.stringify(value)}`), description);
}

/**
 * One of a fixed set of text values. A refusal lists the choices, or says `refusal` when one is
 * given, for a list that reads better as a sentence ("a block is a note, a sticky or a frame").
 */
export function oneOf<const Choice extends string>(
  choices: readonly Choice[],
  description?: string,
  refusal?: string,
): Schema<Choice> {
  const message = refusal ?? `must be one of ${choices.join(", ")}`;
  return describe(valibot.picklist(choices, message), description);
}

/**
 * Any value at all, left `unknown` for the code that reads it next (a command's free-form
 * payload, a reply's result).
 */
export function unknownValue(description?: string): Schema<unknown> {
  return describe(valibot.unknown(), description);
}

/**
 * The limits on a run of bytes.
 */
export interface BytesOptions {
  /**
   * The most bytes it may hold.
   */
  readonly max: number;
  /**
   * The fewest bytes it may hold; none when left out.
   */
  readonly min?: number;
  /**
   * What the value is, for people.
   */
  readonly description?: string;
}

/**
 * A `Uint8Array` of `options.min` to `options.max` bytes, such as a board's history handed to a
 * worker. JSON has no bytes, so it reaches a reader only in process or through a worker message.
 */
export function bytes(options: BytesOptions): Schema<Uint8Array> {
  const fewest = options.min ?? 0;
  return describe(
    valibot.pipe(
      valibot.instance(Uint8Array, "must be bytes"),
      valibot.maxLength(options.max, `must be at most ${countOf(options.max, "byte")}`),
      valibot.minLength(fewest, `must hold at least ${countOf(fewest, "byte")}`),
    ),
    options.description,
  );
}
