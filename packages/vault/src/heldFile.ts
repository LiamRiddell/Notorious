/**
 * @module
 * The list of held chunks (heldChunks.ts) kept as one small file in the app data folder, next to
 * the crash journals, never inside the vault, so it never syncs. A write goes to a temporary file
 * and is renamed over the record, so quitting mid-save leaves the old record or the new one whole,
 * never half of either.
 */
import { join } from "@std/path";
import { checkJson, ownField, unknownValue } from "@notorious/validation";
import { HeldChunks, heldRecordUnreadable, type HeldStore } from "./heldChunks.ts";

export type { HeldChunks };

/**
 * The folder, inside a vault's journal folder, that holds the record.
 */
export const HELD_FOLDER = "held";

/**
 * The record's file name.
 */
export const HELD_FILE = "chunks.json";

/**
 * The most bytes a record is read at; a record of the most chunks held is far smaller.
 */
const MAX_RECORD_BYTES = 4 * 1024 * 1024;

/**
 * The held chunks of the vault `replica` writes as, kept in `journal` (a vault's journal folder),
 * or in memory only when the core gave the worker no folder.
 */
export function heldChunksIn(replica: string, journal: string | null): HeldChunks {
  return new HeldChunks(replica, journal === null ? null : new FileHeldStore(journal));
}

/**
 * A `HeldStore` over a file in `folder`, a vault's journal folder.
 */
export class FileHeldStore implements HeldStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = join(folder, HELD_FOLDER);
  }

  async read(): Promise<unknown> {
    let text: string;
    try {
      const path = join(this.#folder, HELD_FILE);
      const stat = await Deno.stat(path);
      if (stat.size > MAX_RECORD_BYTES) throw heldRecordUnreadable();
      text = await Deno.readTextFile(path);
    } catch (error) {
      // No record yet means nothing is held.
      if (error instanceof Deno.errors.NotFound) return [];
      throw error;
    }
    const read = checkJson(unknownValue(), text);
    if (!read.ok) throw heldRecordUnreadable();
    const paths = ownField(read.value, "paths");
    if (ownField(read.value, "format") !== 1 || !Array.isArray(paths)) throw heldRecordUnreadable();
    return paths;
  }

  async write(paths: readonly string[]): Promise<void> {
    await Deno.mkdir(this.#folder, { recursive: true });
    const path = join(this.#folder, HELD_FILE);
    const writing = `${path}.writing`;
    await Deno.writeTextFile(writing, JSON.stringify({ format: 1, paths }));
    await Deno.rename(writing, path);
  }
}
