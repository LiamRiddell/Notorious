/**
 * @module
 * The record of what a kind's module threw (#95, ADR-0122): a card or an editor that failed to
 * draw, a toolbar section that failed to draw, a lifecycle hook or a lazy editor that failed to
 * load. Each failure is written once for the block, section or kind it happened on, however
 * often it happens again, so a card that throws on every frame never floods the log. The log
 * keeps the last `MAX_FAILURES_KEPT` failures in memory for a report and tells its listeners.
 */

/**
 * Which part of a kind's module failed.
 */
export type FailedPart = "card" | "editor" | "toolbar" | "hook" | "load";

/**
 * One failure, as the log keeps it.
 */
export interface BlockFailure {
  readonly part: FailedPart;
  /**
   * The kind whose module failed, or the toolbar section's id.
   */
  readonly kind: string;
  /**
   * The block it failed on, or empty for a failure of the whole kind.
   */
  readonly id: string;
  /**
   * What was thrown, as text: an error's message, or the value itself.
   */
  readonly message: string;
}

/**
 * The most failures the log keeps; the oldest go first.
 */
export const MAX_FAILURES_KEPT = 100;

/**
 * The longest message the log keeps for one failure.
 */
export const MAX_FAILURE_MESSAGE = 300;

/**
 * What was thrown, as text the log can hold: an error's name and message, or the value written
 * out. A value whose own conversion throws (a hostile `toString`) is named by its type alone.
 */
export function failureMessage(thrown: unknown): string {
  let text: string;
  try {
    text = thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown);
  } catch (unprintable) {
    // Its own conversion threw (a hostile toString): it is named by its type alone, and what its
    // conversion threw is named the same way, never read, since it may be as hostile.
    text = `a thrown ${typeof thrown}, unreadable (${typeof unprintable})`;
  }
  return [...text].slice(0, MAX_FAILURE_MESSAGE).join("");
}

/**
 * The failures of a page's kind modules, each written once.
 */
export class BlockFailureLog {
  // Each failure written, by its part, kind and block, to the block it was on.
  readonly #seen = new Map<string, string>();
  readonly #kept: BlockFailure[] = [];
  readonly #listeners = new Set<(failure: BlockFailure) => void>();

  /**
   * Writes a failure unless the same part already failed on the same block or section; true when
   * it was written.
   */
  record(part: FailedPart, kind: string, id: string, thrown: unknown): boolean {
    const key = JSON.stringify([part, kind, id]);
    if (this.#seen.has(key)) return false;
    this.#seen.set(key, id);
    const failure: BlockFailure = Object.freeze({
      part,
      kind,
      id,
      message: failureMessage(thrown),
    });
    this.#kept.push(failure);
    if (this.#kept.length > MAX_FAILURES_KEPT) this.#kept.shift();
    for (const listener of [...this.#listeners]) {
      try {
        listener(failure);
      } catch (error) {
        // A listener that throws must not stop the others, nor the module that failed: its failure
        // goes to the page's watchdog.
        reportError(error);
      }
    }
    return true;
  }

  /**
   * Lets every failure on the block be written again, after a reload drew it afresh.
   */
  forgetBlock(id: string): void {
    for (const [key, on] of [...this.#seen]) if (on === id) this.#seen.delete(key);
  }

  /**
   * The failures kept, oldest first.
   */
  entries(): readonly BlockFailure[] {
    return [...this.#kept];
  }

  /**
   * Tells `listener` each failure written from now on; answers how to stop.
   */
  listen(listener: (failure: BlockFailure) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/**
 * The page's one log.
 */
export const BLOCK_FAILURES = new BlockFailureLog();
