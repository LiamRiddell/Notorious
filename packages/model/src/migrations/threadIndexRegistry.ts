/**
 * @module
 * The thread index migration registry (#1149, ADR-0305): every step from schema 1 to the schema this
 * build writes, in order. Vault format 3 started the index again at schema 1 with no step behind it
 * (ADR-0404 §1).
 *
 * Do not edit the two marked lines by hand. `deno task migration:new --for threadIndex "what changes"`
 * writes the step's file, its test and its fixture, adds the import and the entry here, and
 * raises `FORMAT_VERSIONS.threadIndexSchema`.
 */
import type { Migration } from "./step.ts";
// migration:imports (the scaffold adds an import above this line)

/**
 * The registered steps, in order, each from the schema the one before reached.
 */
export const REGISTERED_THREAD_INDEX_STEPS: readonly Migration[] = Object.freeze([
  // migration:steps (the scaffold adds a step above this line)
]);

/**
 * Every thread index step this build knows, in order.
 */
export const THREAD_INDEX_MIGRATIONS: readonly Migration[] = REGISTERED_THREAD_INDEX_STEPS;
