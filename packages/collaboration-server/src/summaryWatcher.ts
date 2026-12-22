/**
 * @module
 * Keeps a board's summary current from the changes its actor commits (docs/architecture/
 * core.md, "Derived data follows the board"). Every committed batch, whoever made it (the
 * person, an agent, an undo), calls `changed()`; once the board has rested for a delay the
 * watcher works the summary out once and sends it to the core. A burst of a thousand edits
 * therefore costs one summary, worked out on the board worker rather than the core.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Actor as Board actor
 *   participant Watcher as Summary watcher
 *   participant Core
 *   Actor->>Watcher: changed (batch 1)
 *   Actor->>Watcher: changed (batch 2)
 *   Note over Watcher: the board rests for SUMMARY_DELAY_MS
 *   Watcher->>Core: board.summary (edited)
 * ```
 */
import type { Block } from "@notorious/model";
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { boolean, literal, object, text } from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { BOARD_SUMMARY_SCHEMA, type BoardSummary, summarize } from "./boardSummary.ts";

/**
 * How long a board rests after a change before its summary is worked out again.
 */
export const SUMMARY_DELAY_MS = 1_000;

/**
 * The type of the message a summary goes out in.
 */
export const SUMMARY_MESSAGE = "board.summary";

/**
 * What the watcher sends: the board, its summary (with no edit time: the core stamps it) and
 * whether the board changed since the watcher started, rather than only opened.
 */
export interface SummaryMessage {
  readonly type: typeof SUMMARY_MESSAGE;
  readonly board: string;
  readonly summary: BoardSummary;
  readonly edited: boolean;
}

/**
 * The schema a summary message is read through on the core's side of the port.
 */
export const SUMMARY_MESSAGE_SCHEMA = object({
  type: literal(SUMMARY_MESSAGE),
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  summary: BOARD_SUMMARY_SCHEMA,
  edited: boolean(),
});

/**
 * Runs `run` after `delayMs` and answers a function that cancels it; tests pass their own.
 */
export type SummaryTimer = (run: () => void, delayMs: number) => () => void;

/**
 * The host's own timer.
 */
const HOST_TIMER: SummaryTimer = (run, delayMs) => {
  const timer = setTimeout(run, delayMs);
  return () => clearTimeout(timer);
};

/**
 * What a watcher needs: the board's id, where its blocks are read from, and where its
 * summaries go.
 */
export interface SummaryWatcherOptions {
  readonly board: string;
  readonly blocks: () => Iterable<Block>;
  readonly send: (message: SummaryMessage) => void;
  readonly delayMs?: number;
  readonly timer?: SummaryTimer;
}

/**
 * One open board's summary, sent after each burst of changes settles.
 */
export class SummaryWatcher {
  readonly #options: SummaryWatcherOptions;
  readonly #start: SummaryTimer;
  #cancel: (() => void) | null = null;
  #edited = false;
  #closed = false;

  constructor(options: SummaryWatcherOptions) {
    this.#options = options;
    this.#start = options.timer ?? HOST_TIMER;
  }

  /**
   * The board was opened: its summary goes out once it rests, keeping its last edit time.
   */
  opened(): void {
    this.#schedule();
  }

  /**
   * The actor committed a batch: the summary goes out once the board rests.
   */
  changed(): void {
    this.#edited = true;
    this.#schedule();
  }

  /**
   * Stops the watcher: a summary not yet sent is dropped, and later changes are ignored.
   */
  close(): void {
    this.#closed = true;
    this.#cancel?.();
    this.#cancel = null;
  }

  #schedule(): void {
    if (this.#closed) return;
    this.#cancel?.();
    this.#cancel = this.#start(() => this.#send(), this.#options.delayMs ?? SUMMARY_DELAY_MS);
  }

  #send(): void {
    this.#cancel = null;
    if (this.#closed) return;
    const edited = this.#edited;
    this.#edited = false;
    // A summary is a convenience: a board that cannot be read leaves its card as it was
    // rather than stopping the worker, and the next change tries again.
    try {
      const summary = summarize(this.#options.blocks(), null);
      this.#options.send({ type: SUMMARY_MESSAGE, board: this.#options.board, summary, edited });
    } catch (error) {
      this.#edited = this.#edited || edited;
      logError(UnexpectedError.from(error, "board-worker"));
    }
  }
}
