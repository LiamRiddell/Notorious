/**
 * @module
 * The connectors a zoom step left to work out later (#1103, ADR-0296). A step that changes the
 * connectors' width used to work out all of them, 5,000 of them in 10 to 15 ms on the mixed board.
 * Now it works out those near the screen and the rest wait here, with the width of an earlier
 * step, until they come near the screen (a pan finds them already done) or a frame has time left
 * (`take`). Nothing off screen shows the old width, and nothing on screen is ever left owed.
 *
 * ```mermaid
 * flowchart LR
 *   STEP["A zoom step"] -->|"near the screen"| NOW["Worked out now"]
 *   STEP -->|"the rest"| OWED["Owed"]
 *   OWED -->|"comes near the screen"| NOW
 *   OWED -->|"spare time in a frame"| NOW
 * ```
 */

/**
 * The ids of the connectors still to be worked out.
 */
export class OwedLines {
  readonly #owed = new Set<string>();

  /**
   * How many are owed.
   */
  get size(): number {
    return this.#owed.size;
  }

  /**
   * Whether `id` is owed.
   */
  has(id: string): boolean {
    return this.#owed.has(id);
  }

  /**
   * Starts a step: every id of `all` that is not in `near` is owed, whatever was owed before.
   */
  step(all: Iterable<string>, near: ReadonlySet<string>): void {
    this.#owed.clear();
    for (const id of all) if (!near.has(id)) this.#owed.add(id);
  }

  /**
   * Takes out and answers the owed ids among `near`, in the order `near` lists them.
   */
  takeNear(near: Iterable<string>): string[] {
    const taken: string[] = [];
    for (const id of near) if (this.#owed.delete(id)) taken.push(id);
    return taken;
  }

  /**
   * Takes out and answers at most `limit` owed ids, the oldest first.
   */
  take(limit: number): string[] {
    const taken: string[] = [];
    if (!(limit >= 1)) return taken;
    for (const id of this.#owed) {
      taken.push(id);
      if (taken.length >= limit) break;
    }
    for (const id of taken) this.#owed.delete(id);
    return taken;
  }

  /**
   * Lets every owed id go: all of them were worked out, or the board was loaded again.
   */
  clear(): void {
    this.#owed.clear();
  }
}
