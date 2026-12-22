/**
 * @module
 * What a device remembers between sync passes (#1423): the files that were on both this device
 * and the backend when it last looked, with the key they were sealed with. It is how a pass tells
 * a file this device removed (on the record, gone here: removed from the backend too) from a file
 * new on the backend (not on the record: brought here), and a file another device removed from
 * the backend (on the record, gone there) from one the backend never had.
 *
 * The record is this device's own state, kept in the app data folder beside the crash journal and
 * never in a vault (`sync/<vault id>/<backend id>/`). It is written through the storage interface
 * like any vault file: a new numbered file each time, never one rewritten, and the older ones
 * removed once the newer is whole, so a crash while saving leaves the last record readable. A
 * record that is lost, damaged or made with another key is read as empty, which costs one pass
 * that copies more than it needs to and loses nothing.
 */
import { createText, isStorageError, readText, type VaultStorage } from "@notorious/storage";
import { checkJson, list, literal, number, object, text } from "@notorious/validation";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { FormatError } from "@notorious/validation/errors";
import { MAX_SYNCED_FILES } from "./vaultFiles.ts";

/**
 * The format of a record this build writes and reads.
 */
export const RECORD_FORMAT = 1;

/**
 * How many records the folder keeps: the newest, and the one before it in case the newest is
 * damaged.
 */
export const RECORDS_KEPT = 2;

const RECORD_NAME = /^([0-9]{6,10})\.record$/;
const MAX_RECORD_NUMBER = 0xffff_ffff;

/**
 * A record as it is stored.
 */
const RECORD_FILE = object({
  format: literal(RECORD_FORMAT),
  keyCheck: text({ min: 16, max: 16, pattern: /^[0-9a-f]+$/ }),
  number: number({ min: 1, max: MAX_RECORD_NUMBER, whole: true }),
  paths: list(text({ min: 1, max: 512 }), { max: MAX_SYNCED_FILES }),
});

/**
 * The files on both sides at the last pass, and where they are kept.
 */
export class SyncRecord {
  /**
   * The vault paths that were on this device and on the backend when a pass last saw them.
   */
  readonly paths: Set<string>;
  readonly #storage: VaultStorage;
  readonly #keyCheck: string;
  #number: number;
  #saved: string;

  private constructor(
    storage: VaultStorage,
    keyCheck: string,
    number: number,
    paths: Iterable<string>,
  ) {
    this.#storage = storage;
    this.#keyCheck = keyCheck;
    this.#number = number;
    this.paths = new Set(paths);
    this.#saved = this.#fingerprint();
  }

  /**
   * Reads the newest whole record in `storage` made with the key whose check is `keyCheck`, or an
   * empty one when there is none. Throws only what the storage throws for the folder itself.
   */
  static async load(storage: VaultStorage, keyCheck: string): Promise<SyncRecord> {
    const numbers = await recordNumbers(storage);
    // The next save numbers past every record there, damaged ones too, so no name is reused.
    const last = numbers.at(-1) ?? 0;
    // The newest first; a damaged one is passed over for the one before it.
    for (const number of numbers.toReversed()) {
      const paths = await readRecord(storage, number, keyCheck);
      if (paths !== null) return new SyncRecord(storage, keyCheck, last, paths);
    }
    return new SyncRecord(storage, keyCheck, last, []);
  }

  /**
   * Forgets every file, as when the backend no longer holds the vault this record describes.
   */
  clear(): void {
    this.paths.clear();
  }

  /**
   * Writes the record as a new file when it changed since it was read or last saved, then removes
   * the records older than the last `RECORDS_KEPT`.
   */
  async save(): Promise<void> {
    const fingerprint = this.#fingerprint();
    if (fingerprint === this.#saved) return;
    const number = this.#number + 1;
    const record = {
      format: RECORD_FORMAT,
      keyCheck: this.#keyCheck,
      number,
      paths: [...this.paths].sort(),
    };
    await createText(this.#storage, recordName(number), JSON.stringify(record));
    this.#number = number;
    this.#saved = fingerprint;
    await this.#removeOlder();
  }

  async #removeOlder(): Promise<void> {
    const numbers = await recordNumbers(this.#storage);
    for (const old of numbers.slice(0, Math.max(0, numbers.length - RECORDS_KEPT))) {
      // An old record left behind costs a little space and is read only if every newer one is
      // damaged, so a removal that fails is logged and passed over.
      await this.#storage.remove(recordName(old)).catch((error: unknown) =>
        isStorageError(error) ? loggedFallback(error, false, "core") : Promise.reject(error)
      );
    }
  }

  /**
   * What the record holds, as one string to compare with what was saved.
   */
  #fingerprint(): string {
    return `${this.#keyCheck}\n${[...this.paths].sort().join("\n")}`;
  }
}

/**
 * The file name of record `number`.
 */
function recordName(number: number): string {
  return `${String(number).padStart(6, "0")}.record`;
}

/**
 * The numbers of the records in the folder, oldest first.
 */
async function recordNumbers(storage: VaultStorage): Promise<number[]> {
  const numbers: number[] = [];
  for (const entry of await storage.list("")) {
    const match = RECORD_NAME.exec(entry.name);
    if (entry.isFolder || match === null) continue;
    const number = Number(match[1]);
    if (number >= 1 && number <= MAX_RECORD_NUMBER) numbers.push(number);
  }
  return numbers.sort((left, right) => left - right);
}

/**
 * The paths of record `number`, or null when it cannot be read, does not read as a record or was
 * made with another key.
 */
async function readRecord(
  storage: VaultStorage,
  number: number,
  keyCheck: string,
): Promise<string[] | null> {
  let raw: string;
  try {
    raw = await readText(storage, recordName(number));
  } catch (error) {
    // A record removed or refused since it was listed is passed over for an older one.
    if (!isStorageError(error)) throw error;
    logFailure(error);
    return null;
  }
  const record = checkJson(RECORD_FILE, raw, "sync record");
  if (!record.ok || record.value.number !== number) {
    logFailure(
      new FormatError({
        message: `sync record ${recordName(number)} does not read as one`,
        context: { number },
      }),
    );
    return null;
  }
  return record.value.keyCheck === keyCheck ? [...record.value.paths] : null;
}
