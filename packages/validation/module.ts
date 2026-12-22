/**
 * @module
 *
 * Validation for every package: describe a value once with the schemas here, read untrusted
 * input through `check` or `read`, and take the value's type from the schema with `Infer`.
 * Valibot does the work behind this interface (ADR-0045); no other package imports it.
 */
export type {
  DeepReadonly,
  Infer,
  InferReadonly,
  ObjectFields,
  ObjectSchema,
  OptionalField,
  Schema,
  VariantOptions,
} from "./src/schema.ts";
export {
  boolean,
  bytes,
  type BytesOptions,
  literal,
  number,
  type NumberOptions,
  oneOf,
  text,
  type TextOptions,
  unknownValue,
} from "./src/values.ts";
export {
  dictionary,
  type DictionaryOptions,
  fieldsOf,
  list,
  type ListOptions,
  nullable,
  object,
  optional,
  union,
  variant,
} from "./src/shapes.ts";
export { describe } from "./src/description.ts";
export { convert } from "./src/conversion.ts";
export { refine } from "./src/refinement.ts";
export { withFallback } from "./src/fallback.ts";
export { type JsonSchema, jsonSchema } from "./src/jsonSchema.ts";
export {
  check,
  checkJson,
  is,
  ownField,
  read,
  ValidationError,
  type ValidationProblem,
  type ValidationResult,
} from "./src/reading.ts";
