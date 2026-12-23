/**
 * @module
 * Where a content document's chunks are appended by the vault worker, which holds no copy of the
 * document (ADR-0414 §3, ADR-0436): the content actor cuts each chunk from its live copy.
 */
import { type VaultStorage } from "@notorious/storage";
import { encodeChunk, type InventoryEntry, MAX_CHUNK_PAYLOAD, VaultFileError } from "./files.ts";
import { carriedBy, writeChunkPassingOver } from "./ownChunkHeld.ts";
import { trustOf } from "./trust.ts";

/**
 * Appends chunks another thread cut to one replica's folder of a document, holding no copy of the
 * document (ADR-0414 §3, ADR-0436): the content actor cuts each chunk from its live copy and hands
 * the bytes over. Appends run one at a time, in the order asked, so two never take one number; a
 * write that fails leaves the number for the next, and the chunks before it on disk. A number
 * taken by this replica's own whole chunk whose edits the updates being written hold is passed
 * over, the disk having kept a file it reported as failed (#3960).
 */
export class ChunkAppender {
  readonly #storage: VaultStorage;
  readonly folder: string;
  readonly replica: string;
  #nextChunk: number;
  #writing: Promise<unknown> = Promise.resolve();

  /**
   * The write-once files of the folder every chunk appended vouches for (ADR-0444).
   */
  readonly #inventory: () => readonly InventoryEntry[];

  constructor(
    storage: VaultStorage,
    folder: string,
    replica: string,
    nextChunk: number,
    inventory: () => readonly InventoryEntry[] = () => [],
  ) {
    this.#storage = storage;
    this.folder = folder;
    this.replica = replica;
    this.#nextChunk = nextChunk;
    this.#inventory = inventory;
  }

  /**
   * The number the next chunk takes.
   */
  get nextChunk(): number {
    return this.#nextChunk;
  }

  /**
   * Writes each update as this replica's next chunk, in order, after every append asked for
   * before. An update past the chunk limit is refused by name and nothing of this call is
   * written. Answers the paths written.
   */
  append(updates: readonly Uint8Array[]): Promise<string[]> {
    const written = this.#writing.then(() => this.#appendNow(updates));
    this.#writing = Promise.allSettled([written]);
    return written;
  }

  /**
   * Settles once every append asked for so far has finished, written or failed.
   */
  async settled(): Promise<void> {
    await this.#writing;
  }

  async #appendNow(updates: readonly Uint8Array[]): Promise<string[]> {
    if (updates.some((update) => update.byteLength > MAX_CHUNK_PAYLOAD)) {
      throw new VaultFileError(
        "too_large",
        `a chunk is larger than the ${MAX_CHUNK_PAYLOAD} bytes a chunk holds, so it cannot be saved`,
      );
    }
    const paths: string[] = [];
    // In a vault opened for this device, every chunk is signed by it over its header and its
    // document's folder (ADR-0404 §4, #1750), as the document store's own saves are.
    const writing = {
      folder: this.folder,
      signer: trustOf(this.#storage)?.signChunk ?? null,
      inventory: this.#inventory(),
    };
    for (const update of updates) {
      const written = await writeChunkPassingOver(this.#storage, {
        folder: this.folder,
        replica: this.replica,
        first: this.#nextChunk,
        encode: (number) => encodeChunk(this.replica, number, update, writing),
        // The appender holds no copy of the document, so what it holds is what it was asked to
        // write: a chunk the disk kept whose edits are all in those updates is that earlier save.
        held: (payload) => carriedBy(payload, updates),
        passedOver: (number) => {
          this.#nextChunk = number + 1;
        },
      });
      this.#nextChunk = written.number + 1;
      paths.push(written.path);
    }
    return paths;
  }
}
