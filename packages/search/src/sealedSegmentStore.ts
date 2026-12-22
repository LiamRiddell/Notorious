/**
 * @module
 * The saved entries of an encrypted vault (#1485, ADR-0154 addendum): the same files in the same
 * folder, each sealed with AES-256-GCM before it is written and opened after it is read, in the
 * search worker's memory. The key is the vault's key derived for device caches (`caches` in
 * `@notorious/storage`), so a file sealed for the vault's own files or for sync never opens as an
 * index and an index never opens as either. The path of a board's file is bound into its seal, so
 * a file copied over another board's, or another vault's, is refused rather than read as that
 * board's entries.
 *
 * ```mermaid
 * flowchart LR
 *   HOST["Search host"] -->|"entries"| SEAL["SealedSegmentStore"]
 *   SEAL -->|"sealed bytes, path bound in"| FOLDER[("Search index folder")]
 *   FOLDER -->|"sealed bytes"| SEAL
 *   SEAL -->|"entries, or a refusal<br/>the host reads the board again"| HOST
 * ```
 */
import { SealedFileError, type SealingKey, SealKeyError } from "@notorious/storage";
import type { SegmentStore } from "./segmentStore.ts";

/**
 * The path a board's file is bound to inside its seal: the same however the folder is spelled on
 * this device, so a folder moved or restored from a backup still opens. An asset's file and a
 * vault's versions file bind their own suffix, so neither opens as the other or as a board's.
 */
export function sealedPathOf(vault: string, board: string, suffix = ".segment"): string {
  return `search/${vault}/${board}${suffix}`;
}

/**
 * True when `error` is a refusal of a sealed file: the file is not sealed, is cut short, changed,
 * moved from another board or sealed with another key. The host reads such a board again from its
 * history; every other failure is passed on.
 */
export function isSealedRefusal(error: unknown): error is SealedFileError | SealKeyError {
  return error instanceof SealKeyError || error instanceof SealedFileError;
}

/**
 * A store that seals what it writes and opens what it reads, over the store that keeps the files.
 */
export class SealedSegmentStore implements SegmentStore {
  readonly #inner: SegmentStore;
  readonly #key: SealingKey;
  readonly #suffix: string;

  /**
   * A store over `inner` sealing with `key`, which is for device caches, binding each file's
   * path with `suffix` (a board's file's by default).
   */
  constructor(inner: SegmentStore, key: SealingKey, suffix = ".segment") {
    this.#inner = inner;
    this.#key = key;
    this.#suffix = suffix;
  }

  /**
   * The entries saved for the board, opened, or null when there are none. Throws a
   * `SealedFileError` or a `SealKeyError` for a file that cannot be opened.
   */
  async read(vault: string, board: string): Promise<Uint8Array | null> {
    const sealed = await this.#inner.read(vault, board);
    const path = sealedPathOf(vault, board, this.#suffix);
    return sealed === null ? null : await this.#key.open(path, sealed);
  }

  async write(vault: string, board: string, bytes: Uint8Array): Promise<void> {
    const path = sealedPathOf(vault, board, this.#suffix);
    await this.#inner.write(vault, board, await this.#key.seal(path, bytes));
  }

  remove(vault: string, board: string): Promise<void> {
    return this.#inner.remove(vault, board);
  }

  list(vault: string): Promise<string[]> {
    return this.#inner.list(vault);
  }

  head(vault: string, board: string, length: number): Promise<Uint8Array | null> {
    return this.#inner.head(vault, board, length);
  }
}
