/**
 * @module
 * Looking at the other devices' files of an open document, cheaply (ADR-0304, ADR-0308). The
 * vault tree, the thread index and a thread are held by the vault worker alone, so the worker
 * watches them the way it watches a board: it lists the names of the other devices' chunks and
 * snapshots (`othersStamp`) and reads the document's schema again only when that list changed.
 * A document's own saves never change the list, and a document nobody else touches costs one
 * listing per look.
 *
 * ```mermaid
 * flowchart LR
 *   CHECK["health check, or just before a write"] --> AGE{"looked within<br/>the last second?"}
 *   AGE -->|"yes"| SKIP["nothing"]
 *   AGE -->|"no"| STAMP["list the other devices' files"]
 *   STAMP -->|"same list"| SKIP
 *   STAMP -->|"changed"| SCHEMA["DocumentStore.checkSchema"]
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { othersStamp } from "./boardStamp.ts";
import type { DocumentStore, SchemaWatch } from "./document.ts";
import { isStorageError, type VaultStorage } from "@notorious/storage";

/**
 * How long a write relies on the last look at the other devices' files before it looks again, so
 * a burst of writes lists a document's folder once.
 */
export const LOOK_BEFORE_WRITE_MS = 1_000;

/**
 * The looks at one document's other-device files: what was last seen and when, sharing a look
 * already under way.
 */
export class SchemaLook {
  readonly #storage: VaultStorage;
  readonly #replica: string;
  /**
   * The stamp of the other devices' files at the last look; empty before the first.
   */
  #seen = "";
  /**
   * When the last look began, in `performance.now()` milliseconds.
   */
  #looked = Number.NEGATIVE_INFINITY;
  #running: Promise<SchemaWatch> | null = null;
  readonly #takeIn: boolean;
  #taken = 0;

  /**
   * How many looks took in what other devices wrote and changed the document (#2290). It moves
   * only for another device's changes, never for this device's own edits.
   */
  get taken(): number {
    return this.#taken;
  }

  /**
   * With `takeIn`, a look that finds other devices' files different also merges them into the
   * document, in the same read (#2290). A file that cannot be read now leaves the stamp unseen, so
   * the next look tries again.
   */
  constructor(storage: VaultStorage, replica: string, takeIn: boolean = false) {
    this.#takeIn = takeIn;
    this.#storage = storage;
    this.#replica = replica;
  }

  /**
   * Looks at `store`'s folder, unless a look no older than `maxAgeMs` was made. Answers what
   * `DocumentStore.checkSchema` found, or `ok` when the other devices' files are the ones last
   * seen or the folder cannot be read now (the vault's reach says why; it is looked at again).
   */
  look(store: DocumentStore, maxAgeMs: number = 0): Promise<SchemaWatch> {
    if (this.#running !== null) return this.#running;
    if (performance.now() - this.#looked < maxAgeMs) return Promise.resolve("ok");
    const running = this.#once(store).finally(() => {
      this.#running = null;
    });
    this.#running = running;
    return running;
  }

  /**
   * One look.
   */
  async #once(store: DocumentStore): Promise<SchemaWatch> {
    this.#looked = performance.now();
    try {
      const stamp = await othersStamp(this.#storage, store.folder, this.#replica);
      if (stamp === this.#seen) return "ok";
      const before = store.takenCount;
      const found = await store.checkSchema(this.#takeIn);
      this.#taken += store.takenCount - before;
      this.#seen = stamp;
      return found;
    } catch (error) {
      // Looked at again at the next health check or write. A file a sync is carrying is no
      // news; anything else is logged, since the look must never fail the health check.
      if (!isStorageError(error)) logError(UnexpectedError.from(error, "vault-worker"));
      return "ok";
    }
  }
}
