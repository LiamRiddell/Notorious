/**
 * @module
 * Which content documents stay loaded in the content pool (ADR-0414 §3, #1667). Loaded content has
 * a budget of its own, 200 MB, beside the boards': each document is counted by what its content
 * worker says it decoded (`decodedBytes.ts`), a document is held while a block's view has a window
 * of it open, and past the budget the document viewed least recently unloads first, before the
 * five-minute idle unload any document not viewed meets. An unloaded document's boards open it
 * again from the vault on their next view. The bookkeeping is the boards' own (`BoardResidency`),
 * over document ids.
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["a window opens"] --> HOLD["held while open"]
 *   HOLD --> COUNT["counted by what it decoded"]
 *   COUNT -->|"past 200 MB"| LRU["viewed least recently unloads first"]
 *   HOLD -->|"window closed, five minutes idle"| IDLE["unloads"]
 * ```
 */
import { BoardResidency, IDLE_UNLOAD_MS, type ResidencyClock } from "./boardResidency.ts";
import type { ContentPool } from "./contentPool.ts";
import { logFailure } from "./failureLog.ts";

/**
 * The memory loaded content may take together in the content pool: 200 MB (ADR-0414 §3).
 */
export const CONTENT_BUDGET_BYTES = 200 * 1024 * 1024;

/**
 * What the residency is built over: unloading a document from the pool, and what each loaded
 * document decoded, as the workers count it.
 */
export interface ContentResidencyParts {
  readonly unload: (document: string) => Promise<boolean>;
  readonly decoded: () => Promise<readonly { readonly document: string; readonly bytes: number }[]>;
  /**
   * Starts again the content workers whose WebAssembly high water far outgrew what they hold
   * (`ContentPool.recycleIdle`), asked each time a window closes and the worker may be idle.
   */
  readonly recycle?: () => Promise<number>;
  readonly budgetBytes?: number;
  readonly idleMs?: number;
  readonly clock?: ResidencyClock;
}

/**
 * The loaded content documents and their budget.
 */
export class ContentResidency {
  readonly #parts: ContentResidencyParts;
  readonly #residency: BoardResidency;

  constructor(parts: ContentResidencyParts) {
    this.#parts = parts;
    this.#residency = new BoardResidency({
      unload: (document, stillIdle) =>
        stillIdle() ? parts.unload(document) : Promise.resolve(false),
      budgetBytes: parts.budgetBytes ?? CONTENT_BUDGET_BYTES,
      idleMs: parts.idleMs ?? IDLE_UNLOAD_MS,
      ...(parts.clock === undefined ? {} : { clock: parts.clock }),
    });
  }

  /**
   * Records that a document is open in the pool; it waits for its first view or its idle unload.
   */
  opened(document: string): void {
    if (!this.#residency.isLoaded(document)) this.#residency.loaded(document, 0);
  }

  /**
   * Holds `document` loaded while a window of it is open, until the answered function is called;
   * what the documents decoded is counted again, which may unload others past the budget.
   */
  view(document: string): () => void {
    const release = this.#residency.use(document);
    void this.measure();
    return () => {
      release();
      void this.recycle();
    };
  }

  /**
   * Recycles the content workers that are idle and hold far less than their high water; a
   * recycle that fails is logged and changes nothing.
   */
  async recycle(): Promise<void> {
    try {
      await this.#parts.recycle?.();
    } catch (error) {
      logFailure(error, "core");
    }
  }

  /**
   * Counts every loaded document by what its worker says it decoded now, unloading the ones viewed
   * least recently while the content takes more than its budget. A count that cannot be read is
   * logged and changes nothing.
   */
  async measure(): Promise<void> {
    try {
      for (const { document, bytes } of await this.#parts.decoded()) {
        this.#residency.measured(document, bytes);
      }
    } catch (error) {
      logFailure(error, "core");
    }
  }

  /**
   * Forgets a document let go some other way (its worker failed): no wait, no unload.
   */
  forget(document: string): void {
    this.#residency.forget(document);
  }

  /**
   * The bytes loaded content is counted as taking, and the documents loaded, viewed least
   * recently first.
   */
  get counted(): { readonly bytes: number; readonly documents: readonly string[] } {
    return { bytes: this.#residency.bytes, documents: this.#residency.loadedBoards };
  }

  /**
   * Waits for every unload under way; the tests use it.
   */
  settled(): Promise<void> {
    return this.#residency.settled();
  }

  /**
   * Stops every wait, before the core closes.
   */
  close(): void {
    this.#residency.close();
  }
}

/**
 * The residency's parts over the content pool `pool` answers: unload, count and recycle.
 */
export function poolParts(
  pool: () => Promise<Pick<ContentPool, "unload" | "decoded" | "recycleIdle">>,
): Pick<ContentResidencyParts, "unload" | "decoded" | "recycle"> {
  return {
    unload: async (document) => await (await pool()).unload(document),
    decoded: async () => await (await pool()).decoded(),
    recycle: async () => await (await pool()).recycleIdle(),
  };
}
