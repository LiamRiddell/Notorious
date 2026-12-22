/**
 * @module
 * One byte budget shared by every memory of kept answers in a gateway (security review F2b).
 * Each session bounds its own kept answers by count and each answer by size, but a gateway of many
 * sessions, each holding a thousand answers, still grew with the number of sessions. A pool counts
 * what all of them hold and, when the total passes its limit, makes the oldest kept answer, in
 * whichever session, let go first. A retry of an answer that was let go runs again, as one past the
 * session's own limit does.
 *
 * ```mermaid
 * flowchart LR
 *   Memory[A session's memory keeps an answer] --> Admit[Pool.admit size]
 *   Admit --> Over{Total past the limit?}
 *   Over -->|no| Held[Held]
 *   Over -->|yes| Oldest[The oldest answer anywhere is let go]
 *   Oldest --> Over
 * ```
 */

/**
 * How many characters of kept answers one gateway holds in all, whatever the number of sessions:
 * 32 million, about 64 MB of text.
 */
export const KEPT_POOL_LIMIT = 32_000_000;

/**
 * What a memory holds of the pool for one kept answer: its size and how to let it go.
 */
interface Held {
  readonly size: number;
  readonly drop: () => void;
}

/**
 * The shared budget of kept answers: every admitted answer counts until it is released or let go.
 */
export class KeptPool {
  readonly #limit: number;
  /**
   * In the order the answers were admitted, so the oldest is the first let go.
   */
  readonly #held = new Set<Held>();
  #used = 0;

  /**
   * A pool of at most `limit` characters; a limit that is not a positive whole number is the
   * default, KEPT_POOL_LIMIT.
   */
  constructor(limit: number = KEPT_POOL_LIMIT) {
    this.#limit = Number.isSafeInteger(limit) && limit > 0 ? limit : KEPT_POOL_LIMIT;
  }

  /**
   * Counts one kept answer of `size` characters. `drop` is called, once, when the pool lets the
   * answer go to make room; it must forget the answer. Answers the pool lets go to make room are
   * the oldest first, and an answer larger than the whole pool is let go at once. Returns the
   * release to call when the memory forgets the answer itself; calling it again, or after a drop,
   * does nothing.
   */
  admit(size: number, drop: () => void): () => void {
    const held: Held = { size: Number.isFinite(size) && size > 0 ? Math.ceil(size) : 0, drop };
    this.#held.add(held);
    this.#used += held.size;
    for (const oldest of this.#held) {
      if (this.#used <= this.#limit) break;
      this.#held.delete(oldest);
      this.#used -= oldest.size;
      oldest.drop();
    }
    return () => {
      if (this.#held.delete(held)) this.#used -= held.size;
    };
  }

  /**
   * How many characters are held now.
   */
  get used(): number {
    return this.#used;
  }

  /**
   * How many answers are held now.
   */
  get count(): number {
    return this.#held.size;
  }
}

/**
 * The pool every gateway memory shares unless it is given one.
 */
export const GATEWAY_KEPT_POOL: KeptPool = new KeptPool();
