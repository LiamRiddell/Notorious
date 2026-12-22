/**
 * @module
 * What the page is told of Code Mode (#3429, #3559): whether Code Mode is paused, and the runs under
 * way or lately ended, each with a count of its output lines and its last line and, for a preview,
 * the blocks it would add, change and remove. Read at the boundary through a schema, so a core that
 * sends too much or something odd is refused, never drawn.
 */
import {
  boolean,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";

/**
 * The most runs the page is told of; the core keeps at most this many.
 */
export const MAX_CODE_MODE_RUNS = 8;

/**
 * The most block ids told for each of added, changed and removed.
 */
export const MAX_RUN_BLOCK_IDS = 200;

const BLOCK_IDS = list(text({ max: 64 }), { max: MAX_RUN_BLOCK_IDS });

/**
 * One Code Mode run as the page is told it.
 */
export const CODE_MODE_RUN = object({
  id: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  agent: text({ max: 200 }),
  phase: oneOf(["running", "done", "preview", "failed"] as const),
  lines: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  lastLine: text({ max: 200 }),
  preview: optional(object({
    board: nullable(text({ max: 64 })),
    added: BLOCK_IDS,
    changed: BLOCK_IDS,
    removed: BLOCK_IDS,
  })),
});

/**
 * The snapshot fields about Code Mode, spread into the app snapshot; both absent from an older core.
 */
export const CODE_MODE_SNAPSHOT_FIELDS = {
  codeModePaused: optional(boolean()),
  codeModeRuns: optional(list(CODE_MODE_RUN, { max: MAX_CODE_MODE_RUNS })),
};
