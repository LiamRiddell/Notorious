/**
 * @module
 * A fence on a loaded board's port, so a copy of the board's history holds every change already
 * made. The board worker sends each batch of changes to the vault worker on the board's port
 * before it answers the edit, but a request from the core (a replay opening, the search worker's
 * read) comes on another channel and can overtake batches still on their way. So before copying
 * a loaded board's history the vault worker asks `{ fence: n }` on the port, and the board worker
 * answers `{ fenced: n }` on the same port. A port keeps its messages in order, so once the answer
 * is in, so is every batch the board worker sent before it heard the fence: every change it had
 * answered by the time the core asked.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Board as Board worker
 *   participant Vault as Vault worker
 *   Board->>Vault: batch 5 (on the board's port, still on its way)
 *   Board-->>Core: the edit is done
 *   Core->>Vault: vault.board.history
 *   Vault->>Board: fence 1
 *   Board->>Vault: fenced 1 (after batch 5)
 *   Vault-->>Core: the history, with batch 5
 * ```
 *
 * A board worker that does not answer (stopped, or busy past `FENCE_WAIT_MS`) is not waited for
 * longer: the copy is then what has come in, as it was before fences.
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { ownField } from "@notorious/validation";

/**
 * The longest a history copy waits for the board worker's answer before it copies what has come
 * in: far longer than a board worker takes between edits, short enough that a stopped one never
 * holds a replay or a search read for long.
 */
export const FENCE_WAIT_MS = 1_000;

/**
 * The fences asked on one board's port and not answered yet.
 */
export class BoardFence {
  readonly #post: (message: unknown) => void;
  readonly #waitMs: number;
  /**
   * The number of the last fence asked; each fence has the next one.
   */
  #asked = 0;
  readonly #waiting = new Map<number, () => void>();
  #released = false;

  /**
   * A fence that asks through `post` and waits at most `waitMs` for each answer.
   */
  constructor(post: (message: unknown) => void, waitMs = FENCE_WAIT_MS) {
    this.#post = post;
    this.#waitMs = waitMs;
  }

  /**
   * How many fences wait for their answer.
   */
  get waiting(): number {
    return this.#waiting.size;
  }

  /**
   * Resolves once every batch the board worker sent before hearing this fence has come in, or
   * once the wait runs out or the port ends; it never rejects.
   */
  ask(): Promise<void> {
    if (this.#released) return Promise.resolve();
    this.#asked += 1;
    const fence = this.#asked;
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => this.#settle(fence), this.#waitMs);
      this.#waiting.set(fence, () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        this.#post({ fence });
      } catch (error) {
        // A port that is already closed: there is nothing to wait for. Why it failed is logged,
        // since a fence that never reaches the board worker is worth knowing about.
        this.#settle(fence);
        logError(UnexpectedError.from(error, "vault-worker"));
      }
    });
  }

  /**
   * Takes one message from the port, answering true when it is a fence's answer. An answer lets
   * go of its fence and every fence asked before it, since the port keeps order; an answer that
   * is not a whole number, or names no fence asked, lets go of nothing.
   */
  heard(data: unknown): boolean {
    const fenced = ownField(data, "fenced");
    if (fenced === undefined) return false;
    if (typeof fenced !== "number" || !Number.isSafeInteger(fenced)) return true;
    for (const fence of [...this.#waiting.keys()]) if (fence <= fenced) this.#settle(fence);
    return true;
  }

  /**
   * Lets go of every fence when the port ends: the board worker has sent its last batch. Later
   * asks resolve at once.
   */
  release(): void {
    this.#released = true;
    for (const fence of [...this.#waiting.keys()]) this.#settle(fence);
  }

  #settle(fence: number): void {
    const done = this.#waiting.get(fence);
    if (done === undefined) return;
    this.#waiting.delete(fence);
    done();
  }
}
