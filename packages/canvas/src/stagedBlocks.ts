/**
 * @module
 * The blocks of a board still waiting to be put on it (#160, ADR-0253). A board that opens at a
 * restored view draws what meets that view at once; the rest wait here in the order to load them
 * (`loadOrder`), and the scene takes `STAGE_SLICE` of them a frame, so a 10,000-block board's first
 * frame holds only what is on screen and the main thread is never held for the whole board.
 *
 * A block that arrives by a patch while it waits is taken off the queue, since the patch is newer
 * than the snapshot it waited in: a stale block is never put on the board over a fresh one. A
 * block the board removed leaves the queue the same way.
 */

/**
 * How many waiting blocks are put on the board in one frame: a slice a frame, measured to keep a
 * frame of a large board inside its budget (`deno task benchmark:loading`).
 */
export const STAGE_SLICE = 250;

/**
 * Hears how many blocks are on the board out of how many the load had.
 */
export type StageListener = (loaded: number, total: number) => void;

/**
 * The queue of blocks waiting to be put on the board.
 */
export class StagedBlocks<Block extends { readonly id: string }> {
  readonly #waiting = new Map<string, Block>();
  #total = 0;
  #listener: StageListener | null = null;

  /**
   * How many blocks wait.
   */
  get size(): number {
    return this.#waiting.size;
  }

  /**
   * Whether the block waits, and so is not on the board yet.
   */
  has(id: string): boolean {
    return this.#waiting.has(id);
  }

  /**
   * Starts a load of `total` blocks with `waiting` of them still to come, in that order. A load
   * that was under way is dropped.
   */
  start(
    waiting: readonly Block[],
    total: number,
    listener: StageListener | null,
  ): void {
    this.#waiting.clear();
    for (const block of waiting) this.#waiting.set(block.id, block);
    this.#total = Math.max(total, waiting.length);
    this.#listener = listener;
    this.report();
  }

  /**
   * Drops everything that waits, as a whole new board does. The listener hears nothing more.
   */
  clear(): void {
    this.#waiting.clear();
    this.#listener = null;
  }

  /**
   * A block arrived or went by a patch: it no longer waits.
   */
  settle(id: string): void {
    if (this.#waiting.delete(id)) this.report();
  }

  /**
   * Takes the next slice off the queue, in order.
   */
  take(count = STAGE_SLICE): Block[] {
    const slice: Block[] = [];
    for (const block of this.#waiting.values()) {
      if (slice.length >= count) break;
      slice.push(block);
    }
    for (const block of slice) this.#waiting.delete(block.id);
    return slice;
  }

  /**
   * Tells the listener how far the load is, and lets go of it once everything is on the board.
   */
  report(): void {
    const listener = this.#listener;
    if (listener === null) return;
    if (this.#waiting.size === 0) this.#listener = null;
    listener(this.#total - this.#waiting.size, this.#total);
  }
}
