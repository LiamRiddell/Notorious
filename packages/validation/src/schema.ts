/**
 * @module
 *
 * The types other packages name when they describe values. They are written in Valibot's terms
 * here and nowhere else, so a package that holds a schema never imports Valibot itself.
 */
import type * as valibot from "valibot";

/**
 * A description of a value that reads anything and, when it matches, gives a value of type
 * `Output`.
 */
export type Schema<Output> = valibot.GenericSchema<unknown, Output>;

/**
 * The type of the value a schema gives: the one place a value's type comes from.
 */
export type Infer<Described extends Schema<unknown>> = valibot.InferOutput<Described>;

/**
 * `Value` with every field and list read-only, all the way down; bytes stay as they are. For a
 * message its code builds from read-only parts and only ever reads.
 */
export type DeepReadonly<Value> = Value extends Uint8Array ? Value
  : Value extends readonly (infer Item)[] ? readonly DeepReadonly<Item>[]
  : Value extends object ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
  : Value;

/**
 * The type of the value a schema gives, read-only all the way down: for messages, which their
 * code builds from read-only parts and never changes once read.
 */
export type InferReadonly<Described extends Schema<unknown>> = DeepReadonly<Infer<Described>>;

/**
 * The fields of an object schema: each name to the schema of its value.
 */
export type ObjectFields = valibot.ObjectEntries;

/**
 * An object with exactly the described fields. It stays an object schema (not a plain
 * `Schema`) so `variant` can read its tag field and `Infer` can see which fields are optional.
 */
export type ObjectSchema<Fields extends ObjectFields> = valibot.StrictObjectSchema<
  Fields,
  valibot.ErrorMessage<valibot.StrictObjectIssue>
>;

/**
 * A field that may be left out. When present it must match `Wrapped`; it is never
 * `undefined`, because JSON has no undefined.
 */
export type OptionalField<Wrapped extends Schema<unknown>> = valibot.ExactOptionalSchema<
  Wrapped,
  undefined
>;

/**
 * The objects a `variant` chooses between, each with a `Key` field that tells it apart.
 */
export type VariantOptions<Key extends string> = valibot.VariantOptions<Key>;
