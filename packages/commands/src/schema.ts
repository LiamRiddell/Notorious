/**
 * @module
 * The schema library, which lives in `@notorious/protocol` so the Core API's messages are
 * described the same way as command inputs (docs/architecture/core.md, The Core API). Command
 * modules keep importing it from here.
 */
export {
  anything,
  boolean,
  type Fields,
  type Infer,
  InputError,
  type JsonSchema,
  list,
  nullable,
  number,
  object,
  type ObjectOf,
  oneOf,
  type Optional,
  optional,
  type Schema,
  text,
  union,
} from "@notorious/protocol";
