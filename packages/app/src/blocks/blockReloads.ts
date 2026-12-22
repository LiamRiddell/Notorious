/**
 * @module
 * Reloading a block's card (#95, ADR-0122): `app.block.reload` asks the card of one block to be
 * drawn again from its kind's module, after it failed. Each block has a count of the reloads
 * asked for it; a card's boundary draws its card afresh whenever its block's count goes up. The
 * counts belong to the page and never reach the board.
 */

/**
 * The most blocks the counts remember; the oldest are forgotten first, so ids from a hostile
 * caller cannot grow the table without end.
 */
export const MAX_RELOADED_BLOCKS = 1_000;

/**
 * The reloads asked for each block.
 */
export class BlockReloads {
  readonly #counts = new Map<string, number>();
  readonly #listeners = new Set<() => void>();

  /**
   * Asks for the card of `id` to be drawn again.
   */
  reload(id: string): void {
    const count = (this.#counts.get(id) ?? 0) + 1;
    // Deleted first, so a block reloaded again counts as the newest.
    this.#counts.delete(id);
    this.#counts.set(id, count);
    if (this.#counts.size > MAX_RELOADED_BLOCKS) {
      const oldest = this.#counts.keys().next().value;
      if (oldest !== undefined) this.#counts.delete(oldest);
    }
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * How many reloads were asked for `id`.
   */
  count(id: string): number {
    return this.#counts.get(id) ?? 0;
  }

  /**
   * Tells `listener` each reload; answers how to stop.
   */
  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

/**
 * The page's one table of reloads.
 */
export const BLOCK_RELOADS = new BlockReloads();
