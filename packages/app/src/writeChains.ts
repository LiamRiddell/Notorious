/**
 * @module
 * The writes a gesture chains one after another (#1326). A drag's move is answered before its
 * connectors are drawn (#508), a pen line the board would not read as a shape is drawn once the
 * board said so (#168), and an import sends its runs one by one. A single write is sent the moment
 * it is asked for, so an undo after it reaches the core after it; a write sent only once an answer
 * came back is not, and an undo pressed in between would take back the step before it and leave
 * the late write to clear the redo. The board keeps each chain here until it has settled, and an
 * undo or redo waits for the chains under way when it was asked for, so it lands after their last
 * write whatever the timing.
 */

/**
 * The chains of writes under way, each kept until it settles.
 */
export class WriteChains {
  /**
   * Every chain begun and not yet settled.
   */
  readonly #pending = new Set<Promise<unknown>>();

  /**
   * Keeps `chain` until it settles and answers it unchanged, so its caller still hears how it
   * ended, a refusal included.
   */
  track<Result>(chain: Promise<Result>): Promise<Result> {
    this.#pending.add(chain);
    void Promise.allSettled([chain]).then(() => this.#pending.delete(chain));
    return chain;
  }

  /**
   * How many chains are under way now.
   */
  get size(): number {
    return this.#pending.size;
  }

  /**
   * Settles once every chain under way now has settled, however it ended; a chain begun after
   * this is asked is not waited for, so a chain that asks for an undo of its own never waits for
   * itself.
   */
  async settled(): Promise<void> {
    if (this.#pending.size === 0) return;
    await Promise.allSettled([...this.#pending]);
  }
}
