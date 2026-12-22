/**
 * @module
 * The content actor's saves (ADR-0436, ADR-0414 §3): the vault worker keeps no copy of a content
 * document, so the actor, its only live copy, cuts the chunks. A moment after a change, every edit
 * past the version the chunks on disk hold is cut into chunk-sized updates and handed over; once
 * the vault worker says they are written, that version moves on. A save that is not confirmed (a
 * full disk, a vault worker that failed) is cut again later from the same version, so nothing is
 * left out; a chunk written twice is read once, as Loro keeps one copy of a change.
 */
import { type CrdtDocument, CrdtError, type CrdtSlice } from "@notorious/model";
import {
  FIRST_SNAPSHOT_BYTES,
  MAX_CHUNK_PAYLOAD,
  MAX_SAVE_CHUNKS,
  SAVE_DELAY_MS,
  SAVE_RETRY_MS,
} from "@notorious/vault";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * Where a save's chunks go: settles true once the vault worker wrote them.
 */
export type SaveChunks = (
  chunks: readonly Uint8Array[],
  snapshot?: Uint8Array,
) => Promise<boolean>;

/**
 * One document's saves.
 */
export class ContentSaver {
  readonly #document: CrdtDocument;
  readonly #save: SaveChunks;
  #saved: Uint8Array;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #saving: Promise<void> = Promise.resolve();
  #closed = false;
  /**
   * This device's replica id: a chunk holds only its own changes (ADR-0404 §4, #1750), so only
   * they are cut; null cuts every change, for a vault that signs nothing.
   */
  readonly #writer: string | null;
  /**
   * How many bytes a save holds before a snapshot of the document goes with it.
   */
  readonly #firstSnapshotBytes: number;

  /**
   * Saves `document`, whose chunks on disk hold `saved`, through `save`. A save of
   * `firstSnapshotBytes` or more takes a snapshot of the live copy with it (ADR-0441).
   */
  constructor(
    document: CrdtDocument,
    saved: Uint8Array,
    save: SaveChunks,
    writer: string | null = null,
    firstSnapshotBytes: number = FIRST_SNAPSHOT_BYTES,
  ) {
    this.#firstSnapshotBytes = firstSnapshotBytes;
    this.#document = document;
    this.#saved = saved;
    this.#save = save;
    this.#writer = writer;
  }

  /**
   * Whether every edit is in a chunk the vault worker wrote.
   */
  get saved(): boolean {
    return !this.#document.changedSince(this.#saved);
  }

  /**
   * Saves a moment from now, with whatever else changes meanwhile; a save already waiting stands.
   */
  changed(delay: number = SAVE_DELAY_MS): void {
    if (this.#closed || this.#timer !== null || this.saved) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.flush();
    }, delay);
  }

  /**
   * Saves now, after any save under way, and settles once it is confirmed or refused.
   */
  flush(): Promise<void> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#saving = this.#saving.then(() => this.#saveNow());
    return this.#saving;
  }

  /**
   * Stops saving: a waiting save is dropped. The caller flushes first to keep it.
   */
  close(): void {
    this.#closed = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /**
   * What is not yet in a chunk, cut to chunk-sized updates: this device's own changes only, when
   * it has a writer.
   */
  #cut(): CrdtSlice[] {
    if (this.#writer === null) return this.#document.exportSlices(this.#saved, MAX_CHUNK_PAYLOAD);
    return this.#document.exportOwnSlices(this.#saved, MAX_CHUNK_PAYLOAD, this.#writer).slices;
  }

  /**
   * The snapshot of the live copy to hand over with `updates` when they are a burst of
   * `firstSnapshotBytes` or more (ADR-0441): the vault worker writes it beside them, so a
   * compaction that follows reads a snapshot and the chunks past it, never the burst as a whole
   * history. Undefined for ordinary typing, which costs the actor nothing.
   */
  #snapshotFor(updates: readonly Uint8Array[]): Uint8Array | undefined {
    const bytes = updates.reduce((sum, update) => sum + update.byteLength, 0);
    return bytes >= this.#firstSnapshotBytes ? this.#document.exportSnapshot() : undefined;
  }

  /**
   * Cuts what is not yet in a chunk and hands it over, at most `MAX_SAVE_CHUNKS` at a time; the
   * rest, or a save not confirmed, is tried again later.
   */
  async #saveNow(): Promise<void> {
    if (this.saved) return;
    let slices: CrdtSlice[];
    try {
      slices = this.#cut();
    } catch (error) {
      // One edit larger than a chunk can never be written; it stays in the journal and is logged.
      if (!(error instanceof CrdtError)) throw error;
      logFailure(error, "content-worker");
      return;
    }
    const cut = slices.slice(0, MAX_SAVE_CHUNKS);
    const last = cut.at(-1);
    if (last === undefined) {
      // Nothing of this device's own: what moved came from other devices' chunks, kept there.
      this.#saved = this.#document.version();
      return;
    }
    const updates = cut.map((slice) => slice.update);
    const written = await this.#save(updates, this.#snapshotFor(updates));
    if (written) this.#saved = last.version;
    // What is left, or a save that was not written, goes again later.
    if (!this.saved) this.changed(written ? 0 : SAVE_RETRY_MS);
  }
}
