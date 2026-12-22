/**
 * @module
 * What a hosted content document has decoded, counted per document (ADR-0414 §3, #1667). Loro
 * imports lazily: a snapshot holds about three quarters of its bytes once imported, and its roots
 * are decoded only when they are read, a dataset read whole taking about nine times its snapshot
 * (6.6 MB imported to 4.9 MB, then 59 MB with its cells read, measured). So a document counts its
 * import, and each of its roots adds its share of the whole once it is read: a root an edit names,
 * and every root once a block's view reads a window of it. The count is an estimate the residency
 * budgets by; the workers' WebAssembly memory cannot be read one document at a time.
 */

/**
 * What a document holds once imported, for each byte of its state.
 */
export const IMPORTED_PER_STATE_BYTE = 0.75;

/**
 * What a document holds once every root is read, for each byte of its state.
 */
export const DECODED_PER_STATE_BYTE = 9;

/**
 * The estimate of one document.
 */
export class DecodedBytes {
  readonly #stateBytes: number;
  readonly #roots: readonly string[];
  readonly #read = new Set<string>();

  /**
   * A document of `stateBytes` bytes of state, whose type declares `roots`.
   */
  constructor(stateBytes: number, roots: readonly string[]) {
    this.#stateBytes = Number.isFinite(stateBytes) && stateBytes > 0 ? stateBytes : 0;
    this.#roots = [...new Set(roots)];
  }

  /**
   * Counts `root` as read; a root the type does not declare counts nothing.
   */
  read(root: unknown): void {
    if (typeof root === "string" && this.#roots.includes(root)) this.#read.add(root);
  }

  /**
   * Counts every root as read, as a view's window reads the rows and their cells.
   */
  readAll(): void {
    for (const root of this.#roots) this.#read.add(root);
  }

  /**
   * Counts the roots the edits name, as applying them decodes those roots.
   */
  edited(edits: unknown): void {
    if (!Array.isArray(edits)) return;
    for (const edit of edits.slice(0, 10_000)) {
      if (typeof edit === "object" && edit !== null) this.read(Reflect.get(edit, "root"));
    }
  }

  /**
   * The bytes the document is counted as holding now.
   */
  get bytes(): number {
    const imported = this.#stateBytes * IMPORTED_PER_STATE_BYTE;
    if (this.#roots.length === 0) return Math.round(imported);
    const share = this.#read.size / this.#roots.length;
    const decoded = this.#stateBytes * (DECODED_PER_STATE_BYTE - IMPORTED_PER_STATE_BYTE) * share;
    return Math.round(imported + decoded);
  }
}
