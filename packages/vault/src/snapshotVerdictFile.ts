/**
 * @module
 * The record of snapshot verdicts (snapshotVerdicts.ts) kept as one small file in the app data
 * folder, next to the crash journals and the list of held chunks, never inside the vault, so it
 * never syncs. A write goes to a temporary file and is renamed over the record, so quitting
 * mid-save leaves the old record or the new one whole, never half of either.
 */
import { join } from "@std/path";
import { checkJson, ownField, unknownValue } from "@notorious/validation";
import type { VaultStorage } from "@notorious/storage";
import {
  attachVerdicts,
  SnapshotVerdicts,
  verdictRecordUnreadable,
  type VerdictStore,
} from "./snapshotVerdicts.ts";

/**
 * The folder, inside a vault's journal folder, that holds the record.
 */
export const VERDICT_FOLDER = "verdicts";

/**
 * The record's file name.
 */
export const VERDICT_FILE = "snapshots.json";

/**
 * The most bytes a record is read at; a record of the most verdicts is about 1.4 MB.
 */
const MAX_RECORD_BYTES = 4 * 1024 * 1024;

/**
 * The verdicts of the vault whose journal folder is `journal`, or in memory only when the core
 * gave the worker no folder.
 */
export function verdictsIn(journal: string | null): SnapshotVerdicts {
  return new SnapshotVerdicts(journal === null ? null : new FileVerdictStore(journal));
}

/**
 * Gives `storage` the verdicts kept in `journal`, a vault's journal folder (or in memory only when
 * there is none): the vault worker calls it once it has started a vault.
 */
export function attachVerdictsIn(storage: VaultStorage, journal: string | null): void {
  attachVerdicts(storage, verdictsIn(journal));
}

/**
 * A `VerdictStore` over a file in `folder`, a vault's journal folder.
 */
export class FileVerdictStore implements VerdictStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = join(folder, VERDICT_FOLDER);
  }

  async read(): Promise<unknown> {
    let text: string;
    try {
      const path = join(this.#folder, VERDICT_FILE);
      const stat = await Deno.stat(path);
      if (stat.size > MAX_RECORD_BYTES) throw verdictRecordUnreadable();
      text = await Deno.readTextFile(path);
    } catch (error) {
      // No record yet means no snapshot has been judged.
      if (error instanceof Deno.errors.NotFound) return [];
      throw error;
    }
    const read = checkJson(unknownValue(), text);
    if (!read.ok) throw verdictRecordUnreadable();
    if (ownField(read.value, "format") !== 1) throw verdictRecordUnreadable();
    return ownField(read.value, "clear");
  }

  async write(names: readonly string[]): Promise<void> {
    await Deno.mkdir(this.#folder, { recursive: true });
    const path = join(this.#folder, VERDICT_FILE);
    const writing = `${path}.writing`;
    await Deno.writeTextFile(writing, JSON.stringify({ format: 1, clear: names }));
    await Deno.rename(writing, path);
  }
}
