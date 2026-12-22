/**
 * @module
 *
 * The relationship reads of one open board (#1270, #1274, ADR-0320): the board actor's keeper of
 * the board's relationship index, the index brought up to date with every batch of changes the
 * actor commits, and its file handed on to be saved 2 seconds after it last changed and when the
 * board closes. The board worker has no file access of its own, so the bytes go out through
 * `RelationshipStore.save`, to the core, which writes them in the app data folder.
 *
 * ```mermaid
 * flowchart LR
 *   BATCH["a batch committed"] --> CHANGED["keeper.changed: the CRDT diff read in"]
 *   CHANGED -->|"index changed"| WAIT["wait 2 s after the last change"]
 *   WAIT --> SAVE["store.save(bytes)"]
 *   CLOSE["board closes"] --> SAVE
 *   READ["a read with relationships"] --> KEEPER["keeper.read"]
 * ```
 */
import { type Board, RelationshipKeeper } from "@notorious/model";
import type { RelationshipQuery, RelationshipSection } from "@notorious/protocol";
import type { ActorClock } from "./actorClock.ts";

/**
 * How long after the index last changed its file is handed on to be saved, as the search
 * index waits (ADR-0154).
 */
export const RELATIONSHIP_SAVE_PAUSE_MS = 2_000;

/**
 * Where a board's relationship index is kept between runs.
 */
export interface RelationshipStore {
  /**
   * The bytes saved for the board at its last close, or null for none.
   */
  readonly saved: Uint8Array | null;
  /**
   * Keeps the index's bytes. A save that fails is made again after the next change.
   */
  save(bytes: Uint8Array): void;
}

/**
 * One open board's relationship index and the saving of it.
 */
export class BoardRelationships {
  readonly #keeper: RelationshipKeeper;
  readonly #clock: Pick<ActorClock, "schedule">;
  readonly #store: RelationshipStore | undefined;
  #cancelSave: (() => void) | null = null;

  /**
   * The relationships of `board`, known as `id`, saved through `store` when one is given.
   */
  constructor(
    id: string,
    board: Board,
    clock: Pick<ActorClock, "schedule">,
    store?: RelationshipStore,
  ) {
    this.#keeper = new RelationshipKeeper(id, board, store?.saved ?? null);
    this.#clock = clock;
    this.#store = store;
  }

  /**
   * How the index was last made, for tests and diagnostics.
   */
  get origin(): RelationshipKeeper["origin"] {
    return this.#keeper.origin;
  }

  /**
   * The answer to a relationship read, from the index caught up with the board.
   */
  read(query: RelationshipQuery): RelationshipSection {
    const section = this.#keeper.read(query);
    if (this.#keeper.unsaved) this.#saveLater();
    return section;
  }

  /**
   * Brings the index up to date after a batch of changes, when an agent has read it; an index
   * no one has read is left unmade.
   */
  changed(): void {
    if (this.#keeper.changed()) this.#saveLater();
  }

  /**
   * Saves what changed at once and stops waiting, as the board closes.
   */
  close(): void {
    this.#cancelSave?.();
    this.#cancelSave = null;
    this.#saveNow();
  }

  /**
   * Waits RELATIONSHIP_SAVE_PAUSE_MS after the last change, then saves.
   */
  #saveLater(): void {
    if (this.#store === undefined) return;
    this.#cancelSave?.();
    this.#cancelSave = this.#clock.schedule(() => {
      this.#cancelSave = null;
      this.#saveNow();
    }, RELATIONSHIP_SAVE_PAUSE_MS);
  }

  #saveNow(): void {
    if (this.#store === undefined) return;
    const bytes = this.#keeper.takeSave();
    if (bytes !== null) this.#store.save(bytes);
  }
}
