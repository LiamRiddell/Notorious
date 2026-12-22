/**
 * @module
 * The messages of the content benchmark's hop (#1661, review finding A12 of ADR-0404): the main
 * thread opens a content actor in a worker of its own, as ADR-0414 §3 runs actors in a content
 * worker pool, and starts a board worker beside it, and the board
 * worker sends keystroke-sized cell edits to the content actor through a message port and waits
 * for each one's update. Every message is read through its schema on arrival.
 */
import { bytes, type Infer, list, literal, number, object, text } from "@notorious/validation";
import { MAX_BLOB_BYTES } from "@notorious/model";
import { MAX_BUCKETS } from "./contentDataset.ts";

/**
 * The most edits one run sends.
 */
export const MAX_EDITS = 100_000;

/**
 * Main thread to the content actor: open this dataset snapshot; edits arrive on the port sent
 * with it.
 */
export const OPEN_MESSAGE = object({
  type: literal("open"),
  snapshot: bytes({ max: MAX_BLOB_BYTES }),
});

/**
 * The content actor to the main thread: the dataset is open, and its cells are in `buckets`
 * buckets.
 */
export const READY_MESSAGE = object({
  type: literal("ready"),
  buckets: number({ min: 1, max: MAX_BUCKETS, whole: true }),
});

/**
 * Main thread to the board worker: send `edits` edits to cells of a dataset of `rows` rows and
 * `columns` columns through the port sent with it.
 */
export const RUN_MESSAGE = object({
  type: literal("run"),
  edits: number({ min: 1, max: MAX_EDITS, whole: true }),
  rows: number({ min: 1, max: 10_000_000, whole: true }),
  columns: number({ min: 1, max: 10_000, whole: true }),
});

/**
 * The board worker to the content actor: set the cell of `row` and `column` to `value`.
 */
export const EDIT_MESSAGE = object({
  type: literal("edit"),
  row: text({ max: 64 }),
  column: text({ max: 64 }),
  value: text({ max: 256 }),
});

/**
 * The content actor to the board worker: the edit is in, and this is the update it made.
 */
export const APPLIED_MESSAGE = object({
  type: literal("applied"),
  update: bytes({ max: 1_000_000 }),
});

/**
 * The board worker to the main thread: each round trip's milliseconds and each update's bytes.
 */
export const DONE_MESSAGE = object({
  type: literal("done"),
  latencies: list(number({ min: 0, max: Number.MAX_VALUE }), { max: MAX_EDITS }),
  updateBytes: list(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }), {
    max: MAX_EDITS,
  }),
});

/**
 * The board worker's report, typed from `DONE_MESSAGE`.
 */
export type DoneMessage = Infer<typeof DONE_MESSAGE>;
