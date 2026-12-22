/**
 * @module
 * The local folder adapter of the storage interface (#1422, ADR-0333), and the first layer of
 * the per-vault fence (docs/architecture/security.md): every read and write of a vault folder on
 * this machine goes through here. A path must pass the vault-name allowlist, its real location
 * (after following symbolic links) must stay inside the vault, a write never follows a symbolic
 * link, and if the vault folder is moved or replaced while open, every operation stops with
 * `vault_moved` rather than writing somewhere else. A file is written whole beside its name,
 * flushed, then linked into place, so it appears whole or not at all and never replaces anything.
 *
 * ```mermaid
 * flowchart LR
 *   Call["list, read, create, remove"] --> Name["Vault path check"]
 *   Name --> Place["Vault still in place?"]
 *   Place --> Real["Real location inside the vault,<br/>no link written through"]
 *   Real -->|create| Part["name.random.part, flushed"]
 *   Part -->|"link, never replace"| File["name"]
 *   Real -->|"list, read, remove"| Disk[("Vault folder")]
 * ```
 */
import { randomHex } from "@notorious/common";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError } from "@notorious/validation/errors";
import {
  type CreatedShape,
  MAX_FILE_BYTES,
  type OpenStorage,
  parseFolderPath,
  parseVaultPath,
  type StorageEntry,
  StorageExistsError,
  StorageMissingError,
  type StorageReach,
  StorageTooLargeError,
  VaultFenceError,
  VaultPathError,
} from "@notorious/storage";
import { basename, dirname, join, relative, SEPARATOR } from "@std/path";
import { isDiskError, storageFailure } from "./diskErrors.ts";
import { clearCreated, TEMPORARY_SUFFIX } from "./clearCreated.ts";

/**
 * True when `path` is `folder` itself or inside it. Both must be absolute and resolved.
 */
export function isWithin(folder: string, path: string): boolean {
  if (path === folder) return true;
  const inside = relative(folder, path);
  return inside !== "" && inside !== ".." && !inside.startsWith(`..${SEPARATOR}`) &&
    !inside.startsWith(SEPARATOR) &&
    !/^[a-zA-Z]:/.test(inside);
}

export { TEMPORARY_SUFFIX };

/**
 * Writes bytes into an open file and answers how many it wrote, as `Deno.FsFile.write` does.
 */
export type WriteBytes = (file: Deno.FsFile, bytes: Uint8Array) => Promise<number>;

/**
 * How a local folder is opened.
 */
export interface LocalFolderOptions {
  /**
   * The largest file it creates or reads, in bytes; `MAX_FILE_BYTES` when left out.
   */
  readonly maxFileBytes?: number;
  /**
   * Writes a new file's bytes; the file's own `write` when left out. Tests stand a disk that fills
   * up partway in its place.
   */
  readonly write?: WriteBytes;
}

interface Identity {
  readonly dev: number | null;
  readonly ino: number | null;
}

async function identity(path: string): Promise<Identity> {
  const stats = await Deno.stat(path);
  return { dev: stats.dev, ino: stats.ino };
}

/**
 * Puts a finished temporary file at `target`, refusing to replace anything already there.
 */
async function placeNew(temporary: string, target: string): Promise<void> {
  try {
    await Deno.link(temporary, target);
    return;
  } catch (error) {
    if (error instanceof Deno.errors.AlreadyExists) throw error;
    // Some file systems (FAT on a USB stick) have no hard links; fall back to a rename,
    // checking first, since a rename would replace an existing file.
    if (!isDiskError(error)) throw error;
  }
  try {
    await Deno.lstat(target);
    throw new Deno.errors.AlreadyExists(`${target} already exists`);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  await Deno.rename(temporary, target);
}

/**
 * Sorts entries by name, by code unit, as every adapter lists them.
 */
function byName(left: StorageEntry, right: StorageEntry): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * True for an entry a list shows: a file or folder (never a link) with a vault name, and not a
 * file still being written.
 */
function isListed(entry: Deno.DirEntry): boolean {
  if (entry.isSymlink || entry.name.endsWith(TEMPORARY_SUFFIX)) return false;
  try {
    parseVaultPath(entry.name);
    return true;
  } catch (error) {
    // A name no vault file takes is not the vault's, and is skipped; anything else goes on.
    if (!(error instanceof VaultPathError)) throw error;
    return false;
  }
}

/**
 * A vault folder on this machine, behind the storage interface and the fence.
 */
export class LocalFolderStorage implements OpenStorage {
  /**
   * The vault folder's real, absolute path.
   */
  readonly root: string;
  readonly #identity: Identity;
  readonly #maxFileBytes: number;
  readonly #write: WriteBytes;
  #madeRoot = false;

  private constructor(root: string, id: Identity, options: LocalFolderOptions) {
    this.root = root;
    this.#identity = id;
    this.#maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.#write = options.write ?? ((file, bytes) => file.write(bytes));
  }

  /**
   * Opens the vault at `folder`, which must be an existing folder. Throws `StorageMissingError`
   * when it is not there, `StorageFailedError` (`denied`) when it cannot be read, and
   * `VaultFenceError` (`not_a_vault_folder`) when it is a file.
   */
  static async open(folder: string, options: LocalFolderOptions = {}): Promise<LocalFolderStorage> {
    let root: string;
    let stats: Deno.FileInfo;
    try {
      root = await Deno.realPath(folder);
      stats = await Deno.stat(root);
    } catch (error) {
      throw storageFailure(error, folder);
    }
    if (!stats.isDirectory) {
      throw new VaultFenceError("not_a_vault_folder", `${folder} is not a folder`);
    }
    return new LocalFolderStorage(root, { dev: stats.dev, ino: stats.ino }, options);
  }

  /**
   * Makes `folder` into the home of a new vault and opens it: the folder is created if it does
   * not exist, an existing one must hold nothing (`StorageExistsError` otherwise, so a vault is
   * never mixed into someone's other files), and each of `folders` is made inside it.
   */
  static async make(
    folder: string,
    folders: readonly string[],
    options: LocalFolderOptions = {},
  ): Promise<LocalFolderStorage> {
    // Every folder's name is checked before anything is made, so a refused one leaves nothing.
    const inside = folders.map((name) => parseVaultPath(name));
    let made = true;
    try {
      await Deno.mkdir(folder);
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw storageFailure(error, folder);
      made = false;
      if (await LocalFolderStorage.#holdsAnything(folder)) throw new StorageExistsError(folder);
    }
    const storage = await LocalFolderStorage.open(folder, options);
    storage.#madeRoot = made;
    for (const segments of inside) await storage.#makeFolders(segments);
    return storage;
  }

  /**
   * Clears what an interrupted create left in `folder` (ADR-0502): the files and folders `shape`
   * names, each by its whole path from the folder, and a file still being written beside a name
   * the create writes, so a create of the same name can begin again. Answers whether it cleared:
   * false, with nothing touched, when the folder is not there or holds anything else: a link, a
   * file that only ends in `.part`, a folder of a person's, even an empty one.
   */
  static async clearInterruptedCreate(folder: string, shape: CreatedShape): Promise<boolean> {
    try {
      return await clearCreated(folder, shape, false);
    } catch (error) {
      throw storageFailure(error, folder);
    }
  }

  /**
   * Takes back what this create made when it fails before its manifest: the files and folders
   * `shape` names, and the vault folder itself when `make` made it. Answers whether it cleared:
   * false, with nothing removed, when the folder holds anything else, which the caller says. Refuses,
   * with `vault_moved`, when the folder is no longer the one made, so nothing is removed from a
   * place that is not this create's.
   */
  async discardCreated(shape: CreatedShape): Promise<boolean> {
    await this.assertInPlace();
    try {
      return await clearCreated(this.root, shape, this.#madeRoot);
    } catch (error) {
      throw storageFailure(error, this.root);
    }
  }

  /**
   * True when the folder at `folder` holds any entry at all, vault name or not.
   */
  static async #holdsAnything(folder: string): Promise<boolean> {
    try {
      for await (const _ of Deno.readDir(folder)) return true;
      return false;
    } catch (error) {
      throw storageFailure(error, folder);
    }
  }

  /**
   * Throws `vault_moved` if the vault folder is no longer the one that was opened.
   */
  async assertInPlace(): Promise<void> {
    let now: Identity;
    try {
      now = await identity(this.root);
    } catch (error) {
      throw new VaultFenceError(
        "vault_moved",
        `the vault at ${this.root} has moved or been removed`,
        { cause: error },
      );
    }
    if (now.dev !== this.#identity.dev || now.ino !== this.#identity.ino) {
      throw new VaultFenceError(
        "vault_moved",
        `the folder at ${this.root} is no longer the vault that was opened`,
      );
    }
  }

  /**
   * Whether the vault folder is still the one opened and can be read, without throwing.
   */
  async reach(): Promise<StorageReach> {
    try {
      const now = await identity(this.root);
      if (now.dev !== this.#identity.dev || now.ino !== this.#identity.ino) return "moved";
      // Listing the folder is what Windows refuses when read access was taken away.
      for await (const _ of Deno.readDir(this.root)) break;
      return "ok";
    } catch (error) {
      if (!isDiskError(error)) throw error;
      return error instanceof Deno.errors.PermissionDenied ? "denied" : "moved";
    }
  }

  /**
   * Lists a folder's entries that are acceptable vault names, sorted. A folder that is not
   * there, or a path that names a file, lists as empty.
   */
  async list(folder: string): Promise<readonly StorageEntry[]> {
    const segments = parseFolderPath(folder);
    const shown = segments.join("/");
    // Step 1: the folder's real place, inside the vault; one that is not there lists as empty.
    let real: string;
    if (segments.length === 0) {
      await this.assertInPlace();
      real = this.root;
    } else {
      const found = await this.#existing(segments).catch((error: unknown) => {
        if (error instanceof StorageMissingError) return null;
        throw error;
      });
      if (found === null) return [];
      real = found;
    }
    // Step 2: its entries with vault names, a file being written and a link left out.
    const entries: StorageEntry[] = [];
    try {
      for await (const entry of Deno.readDir(real)) {
        if (isListed(entry)) entries.push({ name: entry.name, isFolder: entry.isDirectory });
      }
    } catch (error) {
      if (await this.#isFile(real)) return [];
      throw storageFailure(error, shown);
    }
    return entries.sort(byName);
  }

  /**
   * Reads a file whole, refusing one past the size limit before reading it.
   */
  async read(path: string): Promise<Uint8Array> {
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    const real = await this.#existing(segments);
    let file: Deno.FsFile;
    try {
      file = await Deno.open(real, { read: true });
    } catch (error) {
      // Windows refuses to open a folder as a file; anything else is the disk's failure.
      if (await this.#isFolder(real)) {
        throw new VaultFenceError("not_a_file", `${shown} is a folder`);
      }
      throw storageFailure(error, shown);
    }
    try {
      return await this.#readOpen(file, shown);
    } catch (error) {
      throw storageFailure(error, shown);
    } finally {
      file.close();
    }
  }

  /**
   * Writes a file that must not exist yet, whole or not at all, making the folders above it.
   * Vault files are written once and never changed (docs/architecture/vault-format.md).
   */
  async create(path: string, data: Uint8Array): Promise<void> {
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    // A caller outside TypeScript can hand over anything, and only bytes are a file's content.
    if (!(data instanceof Uint8Array)) {
      throw new ArgumentError({
        message: "a file's content is bytes",
        context: { argument: "data" },
      });
    }
    if (data.byteLength > this.#maxFileBytes) {
      throw new StorageTooLargeError(shown, data.byteLength, this.#maxFileBytes);
    }
    let target: string;
    try {
      target = await this.#writable(segments);
    } catch (error) {
      // The folders above a new file are made on its first write, then the write goes on. A file
      // where one of them should be is found as they are made.
      const missing = error instanceof Deno.errors.NotFound ||
        error instanceof Deno.errors.NotADirectory;
      if (!missing || segments.length === 1) throw storageFailure(error, shown);
      await this.#makeFolders(segments.slice(0, -1));
      target = await this.#writable(segments).catch((again: unknown) => {
        throw storageFailure(again, shown);
      });
    }
    try {
      await this.#writeWhole(target, data);
    } catch (error) {
      throw await this.#writeFailure(error, segments);
    }
  }

  /**
   * Removes a file, never a folder or a link, and answers whether one was there.
   */
  async remove(path: string): Promise<boolean> {
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    try {
      const target = await this.#writable(segments);
      const stats = await Deno.lstat(target);
      if (!stats.isFile) throw new VaultFenceError("not_a_file", `${shown} is not a file`);
      await Deno.remove(target);
      return true;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw storageFailure(error, shown);
    }
  }

  /**
   * Reads an open file whole, refusing one past the size limit before reading it.
   */
  async #readOpen(file: Deno.FsFile, shown: string): Promise<Uint8Array> {
    const stats = await file.stat();
    if (!stats.isFile) throw new VaultFenceError("not_a_file", `${shown} is a folder`);
    if (stats.size > this.#maxFileBytes) {
      throw new StorageTooLargeError(shown, stats.size, this.#maxFileBytes);
    }
    const bytes = new Uint8Array(stats.size);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const count = await file.read(bytes.subarray(offset));
      if (count === null) break;
      offset += count;
    }
    return offset === bytes.byteLength ? bytes : bytes.slice(0, offset);
  }

  /**
   * Resolves an existing entry and checks that its real location is inside the vault. Throws
   * `StorageMissingError` when it is not there.
   */
  async #existing(segments: readonly string[]): Promise<string> {
    await this.assertInPlace();
    const shown = segments.join("/");
    let real: string;
    try {
      real = await Deno.realPath(join(this.root, ...segments));
    } catch (error) {
      throw storageFailure(error, shown);
    }
    if (!isWithin(this.root, real)) {
      throw new VaultFenceError("outside_vault", `${shown} leads outside the vault`);
    }
    return real;
  }

  /**
   * Prepares a write: the parent folder's real location must be inside the vault, and the
   * target itself must not be a symbolic link. A parent that is not there throws the disk's own
   * `NotFound`, so a create can make it.
   */
  async #writable(segments: readonly string[]): Promise<string> {
    await this.assertInPlace();
    const path = join(this.root, ...segments);
    const parent = await Deno.realPath(dirname(path));
    if (!isWithin(this.root, parent)) {
      throw new VaultFenceError("outside_vault", `${segments.join("/")} leads outside the vault`);
    }
    try {
      const stats = await Deno.lstat(path);
      if (stats.isSymlink) {
        throw new VaultFenceError(
          "symlink",
          `${segments.join("/")} is a link; links are never written through`,
        );
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    return join(parent, basename(path));
  }

  /**
   * Writes `data` whole beside `target`, flushed, then links it into place, so a crash or a full
   * disk leaves either the complete file or none, never a half-written one under its name.
   */
  async #writeWhole(target: string, data: Uint8Array): Promise<void> {
    const temporary = `${target}.${randomHex(6)}${TEMPORARY_SUFFIX}`;
    try {
      const file = await Deno.open(temporary, { write: true, createNew: true });
      try {
        let written = 0;
        while (written < data.byteLength) {
          written += await this.#write(file, data.subarray(written));
        }
        await file.syncData();
      } finally {
        file.close();
      }
      await placeNew(temporary, target);
    } finally {
      // The temporary file is gone once it is placed; any other failure to remove it is logged.
      await Deno.remove(temporary).catch((error) =>
        loggedFallback(error, undefined, "vault-worker", Deno.errors.NotFound)
      );
    }
  }

  /**
   * The error a failed write ends in: a file standing where one of its folders should be is the
   * fence's `not_a_folder`, and anything else is the disk's failure.
   */
  async #writeFailure(error: unknown, segments: readonly string[]): Promise<unknown> {
    const shown = segments.join("/");
    const missing = error instanceof Deno.errors.NotFound ||
      error instanceof Deno.errors.NotADirectory;
    if (!missing) return storageFailure(error, shown);
    for (let depth = 1; depth < segments.length; depth++) {
      const above = segments.slice(0, depth);
      if (await this.#isFile(join(this.root, ...above))) {
        return new VaultFenceError(
          "not_a_folder",
          `${above.join("/")} is a file, so ${shown} cannot go in it`,
        );
      }
    }
    return storageFailure(error, shown);
  }

  /**
   * Creates the folders `segments` names, each checked by the fence: a link is never made into a
   * folder, and a file where a folder should be is refused as `not_a_folder`.
   */
  async #makeFolders(segments: readonly string[]): Promise<void> {
    for (let depth = 1; depth <= segments.length; depth++) {
      const partial = segments.slice(0, depth);
      const shown = partial.join("/");
      try {
        await Deno.mkdir(await this.#writable(partial));
      } catch (error) {
        if (!(error instanceof Deno.errors.AlreadyExists)) throw storageFailure(error, shown);
        if (await this.#isFile(join(this.root, ...partial))) {
          throw new VaultFenceError("not_a_folder", `${shown} is a file, not a folder`);
        }
      }
    }
  }

  /**
   * True when `path` is a plain file; false when it is anything else or not there.
   */
  async #isFile(path: string): Promise<boolean> {
    try {
      return (await Deno.lstat(path)).isFile;
    } catch (error) {
      if (!isDiskError(error)) throw error;
      return false;
    }
  }

  /**
   * True when `path` is a folder; false when it is anything else or not there.
   */
  async #isFolder(path: string): Promise<boolean> {
    try {
      return (await Deno.lstat(path)).isDirectory;
    } catch (error) {
      if (!isDiskError(error)) throw error;
      return false;
    }
  }
}
