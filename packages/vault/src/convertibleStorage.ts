/**
 * @module
 * The storage of a vault that may become encrypted while it is open (#1484, ADR-0340). A vault of
 * plain files is opened through this storage, which passes everything through until the person
 * encrypts the vault; then, for as long as the conversion runs, it seals every file it creates and
 * reads a file either way (sealed files opened, plain files as they are); and once the last plain
 * file is sealed it is strict, as an encrypted vault's storage is (`SealingStorage`). The vault's
 * services hold this one object throughout, so nothing above it is told the storage changed.
 *
 * Files are write-once, so a file that is sealed never goes back to plain and a file created while
 * converting is sealed whole. That is why the conversion can run beside the open vault: it only
 * ever has to visit the files that were plain when it began.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> plain
 *   plain --> converting: begin(key)
 *   converting --> sealed: finish(), after the last plain file is sealed
 *   [*] --> converting: opened with a conversion half done
 *   sealed --> [*]
 * ```
 */
import {
  MAX_FILE_BYTES,
  type OpenStorage,
  SealedFileError,
  type SealingKey,
  SealingStorage,
  SealKeyError,
  type StorageEntry,
  type StorageReach,
  StorageTooLargeError,
  UNSEALED_FILE,
} from "@notorious/storage";
import { ArgumentError, InvalidOperationError } from "@notorious/validation/errors";
import { damagedFile } from "./encryption.ts";

/**
 * The folder the conversion keeps its own files in: the sealed copy of a file while the plain one
 * is replaced, and the manifest the vault will have once every file is sealed. Nothing else in a
 * vault is read from it, and a finished conversion leaves it empty.
 */
export const STAGING_FOLDER = "sealing";

/**
 * Where the manifest the vault will have is kept while it converts. Its presence is what says a
 * conversion is under way, so a vault that is quit or crashes midway is found again and carried on.
 */
export const STAGED_MANIFEST = `${STAGING_FOLDER}/${UNSEALED_FILE}`;

/**
 * Whether a path is one the conversion reads and writes as it is, without sealing: the vault's
 * manifest and the staging folder.
 */
export function isUnsealed(path: string): boolean {
  return path === UNSEALED_FILE || path.startsWith(`${STAGING_FOLDER}/`);
}

/**
 * Where a convertible storage stands.
 */
export type ConversionMode = "plain" | "converting" | "sealed";

/**
 * A vault's storage that is plain, converting or sealed, and moves from one to the next in place.
 */
export class ConvertibleStorage implements OpenStorage {
  readonly #inner: OpenStorage;
  #mode: ConversionMode = "plain";
  #key: SealingKey | null = null;
  #sealed: SealingStorage | null = null;
  /**
   * The plain bytes of the file the conversion is replacing now, so a read in the instant between
   * removing the plain file and creating the sealed one is answered, never found missing.
   */
  readonly #inFlight = new Map<string, Uint8Array>();

  constructor(inner: OpenStorage) {
    this.#inner = inner;
  }

  /**
   * Where the storage stands.
   */
  get mode(): ConversionMode {
    return this.#mode;
  }

  /**
   * The storage under this one, which the conversion reads and writes the staging folder and the
   * manifest through, and the plain and sealed files it replaces.
   */
  get raw(): OpenStorage {
    return this.#inner;
  }

  /**
   * Starts sealing: from now on a file is created sealed and read either way. Takes the vault's
   * key for files; a key made for another purpose is refused.
   */
  begin(key: SealingKey): void {
    if (key.purpose !== "files") {
      throw new ArgumentError({
        message: "an encrypted vault's files are sealed with the key for files",
        context: { argument: "key" },
      });
    }
    if (this.#mode === "sealed") {
      throw new InvalidOperationError({ message: "this vault's files are all sealed already" });
    }
    this.#key = key;
    this.#mode = "converting";
  }

  /**
   * Ends the conversion: from now on a file that is not sealed is refused by name, as in any
   * encrypted vault.
   */
  finish(): void {
    const key = this.#key;
    if (this.#mode !== "converting" || key === null) {
      throw new InvalidOperationError({ message: "this vault is not converting" });
    }
    this.#sealed = SealingStorage.over(this.#inner, key, { refuse: damagedFile });
    this.#mode = "sealed";
  }

  /**
   * Holds the plain bytes of `path` for reads while its file is being replaced.
   */
  hold(path: string, plain: Uint8Array): void {
    this.#inFlight.set(path, plain);
  }

  /**
   * Lets go of the bytes held for `path`: its sealed file is in place.
   */
  release(path: string): void {
    this.#inFlight.delete(path);
  }

  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }

  async read(path: string): Promise<Uint8Array> {
    if (this.#sealed !== null) return await this.#sealed.read(path);
    const held = this.#inFlight.get(path);
    if (held !== undefined) return held;
    const stored = await this.#inner.read(path);
    const key = this.#key;
    if (this.#mode === "plain" || key === null || isUnsealed(path)) return stored;
    // Converting: a sealed file opens, and anything that is not one is a file not yet sealed (or
    // one a person put there, which the vault's own reading refuses as it always did).
    try {
      return await key.open(path, stored);
    } catch (error) {
      if (error instanceof SealedFileError || error instanceof SealKeyError) return stored;
      throw error;
    }
  }

  async create(path: string, data: Uint8Array): Promise<void> {
    if (this.#sealed !== null) return await this.#sealed.create(path, data);
    const key = this.#key;
    if (this.#mode === "plain" || key === null || isUnsealed(path)) {
      return await this.#inner.create(path, data);
    }
    // A caller outside TypeScript can hand over anything, and only bytes are a file's content.
    if (!(data instanceof Uint8Array)) {
      throw new ArgumentError({
        message: "a file's content is bytes",
        context: { argument: "data" },
      });
    }
    if (data.byteLength > MAX_FILE_BYTES) {
      throw new StorageTooLargeError(path, data.byteLength, MAX_FILE_BYTES);
    }
    await this.#inner.create(path, await key.seal(path, data));
  }

  remove(path: string): Promise<boolean> {
    return this.#inner.remove(path);
  }

  assertInPlace(): Promise<void> {
    return this.#inner.assertInPlace();
  }

  reach(): Promise<StorageReach> {
    return this.#inner.reach();
  }
}
