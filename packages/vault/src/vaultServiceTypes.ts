/**
 * @module
 *
 * The limits, delays and records the vault service works with.
 */
import { DocumentStore } from "./document.ts";

/**
 * The most rounds `unload` saves for a board that keeps taking changes before it refuses.
 */
export const UNLOAD_ROUNDS = 8;

/**
 * How long a board's changes wait before they are saved as one chunk, so a burst of edits
 * makes one file rather than many.
 */
export const SAVE_DELAY_MS = 500;

/**
 * How long a board whose save failed (a full disk, a drive that went away) waits before it
 * tries again. Its changes stay in memory until then.
 */
export const SAVE_RETRY_MS = 10_000;

/**
 * A board's edits not yet saved (the tree's when `board` is null), carried to the same vault at
 * its new place when the old one can't be reached.
 */
export interface UnsavedChanges {
  readonly board: string | null;
  readonly update: Uint8Array;
}

/**
 * The largest batch of unsaved changes taken in at once: 256 MB.
 */
export const MAX_UNSAVED_BYTES = 256 * 1024 * 1024;

/**
 * How long a save relies on the last look at the other devices' files before it looks again, so
 * a burst of saves lists a board's folder once (ADR-0304).
 */
export const WATCH_BEFORE_SAVE_MS = 1_000;

/**
 * A board open on the board worker: its document on disk and the save waiting to happen.
 */
export interface LoadedBoard {
  readonly store: DocumentStore;
  timer: ReturnType<typeof setTimeout> | null;
  /**
   * The stamp of the other devices' files at the last look at them (boardStamp.ts).
   */
  seen: string;
  /**
   * When the other devices' files were last looked at, in `performance.now()` milliseconds.
   */
  looked: number;
}
