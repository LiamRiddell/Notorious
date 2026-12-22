/**
 * @module
 * Writes the hot file for each settled burst of saves, one burst at a time and in burst order
 * (ADR-0641, docs/architecture/dev-feedback.md, Hot apply). A compile of one component can take
 * longer than the next save arrives, so the bursts are chained on one promise: an entry is never
 * written before the entry of an earlier burst, and the ids the entries carry run without gaps,
 * which is how the server tells that a write was missed.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { type HotEntry } from "./hotEvents.ts";

/**
 * The work an announcer does for a burst, given so a test can make it slow or make it fail.
 */
export interface HotAnnouncerParts {
  /**
   * The entry for the one file of a burst: a patch, or the plain reason there is none.
   */
  readonly patch: (file: string, id: number) => Promise<HotEntry>;
  /**
   * Remembers what the page runs for the files of a burst that is not patched.
   */
  readonly refresh: (files: readonly string[]) => Promise<void>;
  /**
   * Writes the hot file.
   */
  readonly write: (entry: HotEntry) => Promise<void>;
  /**
   * Told how long each entry took and whether it is a patch, for the trace.
   */
  readonly trace?: (entry: HotEntry, milliseconds: number) => void;
}

/**
 * Announces bursts of saves to the hot file, in order.
 */
export class HotAnnouncer {
  readonly #parts: HotAnnouncerParts;
  #id: number;
  #chain: Promise<void> = Promise.resolve();

  constructor(parts: HotAnnouncerParts, firstId: number = Date.now()) {
    this.#parts = parts;
    this.#id = firstId;
  }

  /**
   * Queues the burst behind the ones before it; resolves when its entry is written. It never
   * rejects: a failure of the patch is logged and told as a reload, never a stop of the watcher.
   */
  announce(burst: readonly string[]): Promise<void> {
    this.#chain = this.#chain.then(() => this.#announceOne(burst));
    return this.#chain;
  }

  async #announceOne(burst: readonly string[]): Promise<void> {
    const began = performance.now();
    // The id is taken here, inside the chain, so ids and writes are in the same order.
    this.#id += 1;
    const id = this.#id;
    try {
      const only = burst.length === 1 ? burst[0] : undefined;
      if (only === undefined) await this.#parts.refresh(burst);
      const entry: HotEntry = only === undefined
        ? { version: 1, id, covers: false, message: "more than one file changed" }
        : await this.#parts.patch(only, id);
      await this.#parts.write(entry);
      this.#parts.trace?.(entry, Math.round(performance.now() - began));
    } catch (error) {
      loggedFallback(error, undefined, "process");
      await this.#parts.write({
        version: 1,
        id,
        covers: false,
        message: "the patch could not be made",
      }).catch((writeError: unknown) => loggedFallback(writeError, undefined, "process"));
    }
  }
}
