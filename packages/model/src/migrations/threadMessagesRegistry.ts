/**
 * @module
 * The thread messages migration registry (#1149, ADR-0305): every step from schema 1 to the schema this
 * build writes, in order. Schema 1 is the only one so far.
 *
 * Do not edit the two marked lines by hand. `deno task migration:new --for threadMessages "what changes"`
 * writes the step's file, its test and its fixture, adds the import and the entry here, and
 * raises `FORMAT_VERSIONS.threadMessagesSchema`.
 */
import type { Migration } from "./step.ts";
// migration:imports (the scaffold adds an import above this line)

/**
 * The registered steps, in order, each from the schema the one before reached.
 */
export const REGISTERED_THREAD_MESSAGES_STEPS: readonly Migration[] = Object.freeze([
  // migration:steps (the scaffold adds a step above this line)
]);

/**
 * Every thread messages step this build knows, in order.
 */
export const THREAD_MESSAGES_MIGRATIONS: readonly Migration[] = REGISTERED_THREAD_MESSAGES_STEPS;
