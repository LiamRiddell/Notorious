/**
 * @module
 * Who last changed each block, so an undo that someone else's later change got in the way of can
 * name them (#196): "Ana removed that block", "Kept Ana's later change". Each block keeps its two
 * most recent writers, each once, which always holds the latest writer other than any one given
 * writer: the one undoing. Connectors are kept the same way under `connectorKey`, so an undo
 * refused for a connector someone removed names them too (#839).
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["A change to a block"] -->|"writer first, the latest other kept"| WRITERS["Two writers a block"]
 *   UNDO["An undo left out or refused"] -->|"latest other writer since the change"| NAME["Their name"]
 * ```
 */

/**
 * A writer who changed a block: their session, their name then, or null for a change the board made
 * of its own, and the change.
 */
export interface BlockWriter {
  readonly session: string;
  readonly name: string | null;
  readonly seq: number;
}

/**
 * The most blocks whose writers are kept; past it the block written longest ago is forgotten,
 * and an undo of it names nobody.
 */
export const MAX_WRITTEN_BLOCKS = 200_000;

/**
 * The key a connector's writers are kept under: its id after a word and a space. An item id holds
 * no space, so a connector's key is never a block's id, even when a block and a connector share
 * an id.
 */
export function connectorKey(id: string): string {
  return `connector ${id}`;
}

/**
 * The latest writers of each block on one board, and of each connector by `connectorKey`.
 */
export class BlockWriters {
  readonly #writers = new Map<string, readonly BlockWriter[]>();
  /**
   * The latest change of a block whose writers were forgotten: a block not kept may have been
   * changed as late as this.
   */
  #forgotten = 0;

  /**
   * Records that `writer` changed `blocks`.
   */
  wrote(blocks: Iterable<string>, writer: BlockWriter): void {
    for (const block of blocks) {
      const other = this.#writers.get(block)?.find((entry) => entry.session !== writer.session);
      // Deleted first, so the block moves to the end and the oldest is forgotten first.
      this.#writers.delete(block);
      this.#writers.set(block, other === undefined ? [writer] : [writer, other]);
      if (this.#writers.size > MAX_WRITTEN_BLOCKS) {
        const oldest = this.#writers.entries().next();
        if (oldest.done !== true) {
          const [id, kept] = oldest.value;
          this.#forgotten = Math.max(this.#forgotten, ...kept.map((entry) => entry.seq));
          this.#writers.delete(id);
        }
      }
    }
  }

  /**
   * The latest writer other than `session` who changed `block` after change `since`, or
   * undefined when there is none the board remembers.
   */
  since(block: string, since: number, session: string): BlockWriter | undefined {
    return this.#writers.get(block)?.find((entry) =>
      entry.session !== session && entry.seq > since
    );
  }

  /**
   * Whether `block` was changed after change `since` by a change not in `except` (ADR-0172).
   * A block whose writers were forgotten counts as changed unless it was forgotten before
   * `since`. The two writers kept are enough: when the latest is in `except`, a run of that
   * plan already checked the block, so a change before it was refused then.
   */
  changedAfter(block: string, since: number, except: ReadonlySet<number>): boolean {
    const writers = this.#writers.get(block);
    if (writers === undefined) return since < this.#forgotten;
    return writers.some((entry) => entry.seq > since && !except.has(entry.seq));
  }

  /**
   * How many blocks have writers kept.
   */
  get size(): number {
    return this.#writers.size;
  }
}
