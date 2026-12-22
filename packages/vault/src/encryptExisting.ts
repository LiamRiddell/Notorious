/**
 * @module
 * Turning a vault of plain files into an encrypted one while it stays open (#1484, ADR-0340). The
 * format never overwrites, so a plain file is replaced by a sealed one in four steps that each leave
 * the vault whole, and a crash or a quit between any two of them is picked up again:
 *
 * 1. the file is sealed and written beside the plain one, in the staging folder, under a name made
 *    from its path;
 * 2. the staged copy is read back and opened, and must hold the plain file's bytes;
 * 3. only then the plain file is removed, and the sealed file created under its name;
 * 4. the staged copy is removed.
 *
 * The manifest the vault will have is written first, to the staging folder, so the vault is known
 * to be converting from that moment on; the last step swaps it in. Until then the vault is a mix of
 * sealed and plain files and opens as one (`ConvertibleStorage`). Every file that opens under the
 * key is already done, so a converting vault can be carried on by a new run from the start.
 *
 * A plain vault names a blob by the SHA-256 of its bytes, which tells anyone holding the folder
 * which files are identical and lets a known file be confirmed; an encrypted one names it by an
 * HMAC under the vault's key (ADR-0435). Once every file is sealed, the conversion gives each
 * blob its keyed name (#2395): the sealed copy is created under the keyed name, every asset of the
 * registry that named the plain one is pointed at it and saved, and only then the plain-named blob
 * is removed, so a crash between any two of these opens a vault whose every asset still reads, and
 * the next run carries on from the blobs it finds. A blob an older board names directly
 * (`<sha256>.<ext>`) is named by its board, not the registry, and is left under its name.
 *
 * ```mermaid
 * flowchart TD
 *   Begin["begin(key): stage the manifest, start sealing creates"] --> Heal["heal: finish what a crash left in the staging folder"]
 *   Heal --> List["list the plain files, by name only"]
 *   List --> Step["step: for each file"]
 *   Step --> Seal["1 seal, write beside it, staged"]
 *   Seal --> Check["2 read the staged copy back, compare"]
 *   Check --> Swap["3 remove the plain file, create the sealed one"]
 *   Swap --> Clean["4 remove the staged copy"]
 *   Clean --> Step
 *   Step -->|"no file left"| Names["each plain-named blob: keyed copy, registry pointed at it, plain one removed"]
 *   Names --> Done["swap the manifest in, storage is sealed"]
 * ```
 */
import { bytesToHex, sameBytes } from "@notorious/common";
import { type BlobNamer, keyedBlobNamer, NAMED_BLOB, type SwitchingBlobNamer } from "./blobs.ts";
import type { VaultAssets } from "./vaultAssets.ts";
import { sha256Hex } from "./files.ts";
import {
  hasFile,
  type OpenStorage,
  parseVaultPath,
  SealedFileError,
  SealingKey,
  SealKeyError,
  StorageExistsError,
  StorageMissingError,
  UNSEALED_FILE,
  VaultPathError,
} from "@notorious/storage";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  ConvertibleStorage,
  isUnsealed,
  STAGED_MANIFEST,
  STAGING_FOLDER,
} from "./convertibleStorage.ts";

/**
 * Why turning a vault encrypted was refused or could not go on.
 */
export type VaultEncryptionProblem = "already_encrypted" | "other_key" | "not_begun" | "damaged";

/**
 * A vault that cannot be turned encrypted, or carried on, and why by name. The message holds no key
 * and no text from the vault.
 */
export class VaultEncryptionError extends InvalidOperationError {
  readonly problem: VaultEncryptionProblem;

  constructor(
    problem: VaultEncryptionProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({ code: "vault.encryption-refused", message, context: { problem }, ...options });
    this.name = "VaultEncryptionError";
    this.problem = problem;
  }
}

/**
 * The vault's key for files from its bytes; bytes that are no key are refused as another key.
 */
export async function filesKeyOf(keyBytes: Uint8Array): Promise<SealingKey> {
  try {
    return await SealingKey.from(keyBytes, "files");
  } catch (error) {
    if (!(error instanceof SealKeyError)) throw error;
    throw new VaultEncryptionError("other_key", "that is not a vault key", { cause: error });
  }
}

/**
 * How long one step may keep going once it has converted a file, so the worker answers other
 * requests between steps.
 */
const STEP_BUDGET_MS = 25;

const ENCODER = new TextEncoder();

/**
 * What the conversion needs to give blobs their keyed names (#2395): the vault's keyed namer, and
 * the registry, which points each asset at the blob's new name before the old one is removed.
 */
export interface ConversionNames {
  readonly namer: BlobNamer;
  renameBlob(from: string, to: string): Promise<unknown>;
  /**
   * Told once the vault is encrypted: a vault's namer then names keyed for good.
   */
  readonly done?: () => void;
}

/**
 * What a conversion of the vault whose names `namer` keeps needs to give blobs their keyed names:
 * the vault's namer is put in its converting state (new blobs keyed, a plain name still read), and
 * the registry is opened when the first blob is renamed, once the conversion has begun and its
 * storage reads sealed files.
 */
export async function conversionNames(
  namer: SwitchingBlobNamer,
  keyBytes: Uint8Array,
  assets: () => Promise<VaultAssets>,
): Promise<ConversionNames> {
  const keyed = await keyedBlobNamer(keyBytes);
  namer.converting(keyed);
  return {
    namer: keyed,
    renameBlob: async (from, to) => await (await assets()).renameBlob(from, to),
    done: () => namer.finish(),
  };
}

/**
 * The folder blobs are kept in.
 */
const BLOBS_FOLDER = "blobs";

/**
 * How far a conversion has got.
 */
export interface ConversionProgress {
  /**
   * Files looked at so far, converted or already sealed.
   */
  readonly done: number;
  /**
   * Files to look at, counted when the conversion began or was picked up.
   */
  readonly total: number;
  /**
   * True once the last file is sealed and the manifest is swapped in.
   */
  readonly finished: boolean;
}

/**
 * The name a staged copy of `path` has: the SHA-256 of the path, so it is a valid vault name of a
 * fixed length whatever the path is.
 */
async function stagedName(path: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", ENCODER.encode(path)));
  return `${STAGING_FOLDER}/${bytesToHex(digest)}`;
}

/**
 * A staged copy's bytes: the file's path, so a crash can finish the swap without the listing, then
 * the sealed file. The path is two bytes of length and its UTF-8.
 */
function packStaged(path: string, sealed: Uint8Array): Uint8Array {
  const name = ENCODER.encode(path);
  const packed = new Uint8Array(2 + name.byteLength + sealed.byteLength);
  new DataView(packed.buffer).setUint16(0, name.byteLength);
  packed.set(name, 2);
  packed.set(sealed, 2 + name.byteLength);
  return packed;
}

/**
 * Reads a staged copy's bytes back into the path and the sealed file, or null when they are not a
 * staged copy (cut short, or a path no vault holds).
 */
function unpackStaged(packed: Uint8Array): { path: string; sealed: Uint8Array } | null {
  if (packed.byteLength < 2) return null;
  const length = new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint16(0);
  if (length === 0 || 2 + length > packed.byteLength) return null;
  const path = new TextDecoder("utf-8", { fatal: false }).decode(packed.subarray(2, 2 + length));
  try {
    parseVaultPath(path);
  } catch (error) {
    // A name no vault could hold is not a staged copy; the refusal is the answer.
    if (error instanceof VaultPathError) return null;
    throw error;
  }
  return { path, sealed: packed.subarray(2 + length) };
}

/**
 * Every file of the vault folder the conversion seals, by path, found by name alone: every file
 * an encrypted vault seals, which is every file but the manifest and the staging folder's own
 * (`isUnsealed`, the rule `SealingStorage` keeps). The whole folder is walked rather than a list
 * of the vault's folders, so a folder a later build adds (the asset registry, the device ledger)
 * is never left in the clear.
 */
async function plainCandidates(storage: OpenStorage): Promise<string[]> {
  const found: string[] = [];
  const folders: string[] = [""];
  for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
    for (const entry of await storage.list(next)) {
      const path = next === "" ? entry.name : `${next}/${entry.name}`;
      if (isUnsealed(entry.isFolder ? `${path}/` : path)) continue;
      if (entry.isFolder) folders.push(path);
      else found.push(path);
    }
  }
  return found.sort();
}

/**
 * One vault's conversion to an encrypted vault, begun or picked up again.
 */
export class Conversion {
  readonly #storage: ConvertibleStorage;
  readonly #key: SealingKey;
  readonly #manifest: Uint8Array;
  #queue: string[] = [];
  #done = 0;
  #total = 0;
  #finished = false;
  /**
   * Sealed files whose swap failed after the plain file was removed (a full disk), tried again
   * before anything else. Until they land, a read of one is answered from memory.
   */
  readonly #stuck = new Map<string, Uint8Array>();
  readonly #names: ConversionNames | null;
  /**
   * The plain-named blobs still to rename, found once every file is sealed; null before.
   */
  #unnamed: string[] | null = null;
  /**
   * Blobs whose bytes match neither their plain nor their keyed name (damaged): never renamed,
   * never removed.
   */
  readonly left: string[] = [];

  private constructor(
    storage: ConvertibleStorage,
    key: SealingKey,
    manifest: Uint8Array,
    names: ConversionNames | null,
  ) {
    this.#storage = storage;
    this.#key = key;
    this.#manifest = manifest;
    this.#names = names;
  }

  /**
   * Begins converting, or picks a conversion up again. `manifestText` is the manifest the vault
   * will have: it is written to the staging folder when none is there yet, and the one already
   * there must be the same file. Sealing starts for every file created from now on.
   */
  static async begin(
    storage: ConvertibleStorage,
    key: SealingKey,
    manifestText: string,
    names: ConversionNames | null = null,
  ): Promise<Conversion> {
    const manifest = ENCODER.encode(manifestText);
    const raw = storage.raw;
    try {
      await raw.create(STAGED_MANIFEST, manifest);
    } catch (error) {
      if (!(error instanceof StorageExistsError)) throw error;
      // Picked up again: the staged manifest must be the one this key makes, or this is a
      // conversion begun with another key.
      const staged = await raw.read(STAGED_MANIFEST);
      if (!sameBytes(staged, manifest)) {
        throw new VaultEncryptionError(
          "other_key",
          "this vault is being encrypted with another key; carry on with that key",
        );
      }
    }
    if (storage.mode === "plain") storage.begin(key);
    const conversion = new Conversion(storage, key, manifest, names);
    await conversion.#heal();
    conversion.#queue = await plainCandidates(raw);
    conversion.#total = conversion.#queue.length;
    return conversion;
  }

  /**
   * How far the conversion has got.
   */
  get progress(): ConversionProgress {
    return { done: this.#done, total: this.#total, finished: this.#finished };
  }

  /**
   * Finishes what a crash left in the staging folder: a staged copy whose file is missing is put
   * in its place (the plain file was removed, and the copy was checked before that), and one whose
   * file is there is removed, since the file is sealed or will be converted again.
   */
  async #heal(): Promise<void> {
    const raw = this.#storage.raw;
    for (const entry of await raw.list(STAGING_FOLDER)) {
      const staged = `${STAGING_FOLDER}/${entry.name}`;
      if (staged === STAGED_MANIFEST || entry.isFolder) continue;
      const unpacked = unpackStaged(await raw.read(staged));
      if (unpacked === null) {
        await raw.remove(staged);
        continue;
      }
      if (await hasFile(raw, unpacked.path)) {
        await raw.remove(staged);
        continue;
      }
      // The copy was opened and compared before the plain file went, so it opens now. One that
      // does not is no copy of ours (put there by hand): it is left where it is, never put in a
      // file's place and never removed.
      if (!await this.#opens(unpacked.path, unpacked.sealed)) continue;
      await raw.create(unpacked.path, unpacked.sealed);
      await raw.remove(staged);
    }
  }

  /**
   * Converts files for a short while and answers how far it has got. When the last one is sealed
   * the manifest is swapped in and the storage becomes strict.
   */
  async step(limit: number): Promise<ConversionProgress> {
    if (this.#finished) return this.progress;
    // A vault moved or taken away while it converts is refused by name, with nothing touched.
    await this.#storage.raw.assertInPlace();
    await this.#landStuck();
    const started = performance.now();
    for (let count = 0; count < limit && this.#queue.length > 0; count++) {
      const path = this.#queue.pop();
      if (path === undefined) break;
      try {
        await this.#convert(path);
      } catch (error) {
        // The file is looked at again by the next step, unless it waits to land (stuck).
        if (!this.#stuck.has(path)) this.#queue.push(path);
        throw error;
      }
      this.#done += 1;
      if (performance.now() - started > STEP_BUDGET_MS) break;
    }
    if (this.#queue.length === 0 && this.#stuck.size === 0 && await this.#nameBlobs(started)) {
      await this.#finish();
    }
    return this.progress;
  }

  /**
   * Gives the plain-named blobs their keyed names, for a short while at a time; answers true once
   * none is left. The names are looked for once every file is sealed, so a blob a person stored
   * while the vault converted (named keyed from the start) is never in the list.
   */
  async #nameBlobs(started: number): Promise<boolean> {
    const names = this.#names;
    if (names === null) return true;
    this.#unnamed ??= (await this.#storage.raw.list(BLOBS_FOLDER))
      .filter((entry) => !entry.isFolder && NAMED_BLOB.test(entry.name))
      .map((entry) => entry.name).sort();
    for (let name = this.#unnamed.pop(); name !== undefined; name = this.#unnamed.pop()) {
      try {
        await this.#nameBlob(names, name);
      } catch (error) {
        // Looked at again by the next step.
        this.#unnamed.push(name);
        throw error;
      }
      if (performance.now() - started > STEP_BUDGET_MS) break;
    }
    return this.#unnamed.length === 0;
  }

  /**
   * Renames one blob. Whatever step a crash cut this at, the next run finds the plain-named blob
   * still there and does each step again: the keyed copy exists or is created, the registry is
   * pointed at it or already is, and then the plain one goes.
   */
  async #nameBlob(names: ConversionNames, plainName: string): Promise<void> {
    const path = `${BLOBS_FOLDER}/${plainName}`;
    let bytes: Uint8Array;
    try {
      bytes = await this.#storage.read(path);
    } catch (error) {
      if (error instanceof StorageMissingError) return;
      throw error;
    }
    const keyedName = await names.namer.name(bytes);
    if (keyedName === plainName) return;
    // A blob whose bytes do not match its plain name is no blob of ours to rename.
    if (await sha256Hex(bytes) !== plainName) {
      this.left.push(plainName);
      return;
    }
    // Step 1: the sealed copy under the keyed name, once.
    try {
      await this.#storage.create(`${BLOBS_FOLDER}/${keyedName}`, bytes);
    } catch (error) {
      if (!(error instanceof StorageExistsError)) throw error;
      // A copy a cut run made: whole, or it is not trusted and the plain blob stays.
      const there = await this.#storage.read(`${BLOBS_FOLDER}/${keyedName}`);
      if (!sameBytes(there, bytes)) {
        this.left.push(plainName);
        return;
      }
    }
    // Step 2: every asset that named the plain blob names the copy, saved.
    await names.renameBlob(plainName, keyedName);
    // Step 3: the plain-named blob goes.
    await this.#storage.remove(path);
  }

  /**
   * Tries again the swaps that failed, before any new file is taken.
   */
  async #landStuck(): Promise<void> {
    for (const [path, sealed] of [...this.#stuck]) {
      await this.#storage.raw.create(path, sealed);
      this.#stuck.delete(path);
      this.#storage.release(path);
      await this.#storage.raw.remove(await stagedName(path));
    }
  }

  /**
   * Seals one file in the four steps. A file already sealed under the key, or gone since it was
   * listed (compaction removed it), is left as it is.
   */
  async #convert(path: string): Promise<void> {
    const raw = this.#storage.raw;
    let plain: Uint8Array;
    try {
      plain = await raw.read(path);
    } catch (error) {
      if (error instanceof StorageMissingError) return;
      throw error;
    }
    if (await this.#opens(path, plain)) return;
    const sealed = await this.#key.seal(path, plain);
    const staged = await stagedName(path);
    // Step 1: beside the plain file. A copy left by an earlier try was cleared by `heal`.
    await raw.create(staged, packStaged(path, sealed));
    // Step 2: read back, opened and compared with the plain bytes.
    const back = unpackStaged(await raw.read(staged));
    if (back === null || !sameBytes(await this.#key.open(path, back.sealed), plain)) {
      throw new VaultEncryptionError("damaged", "a sealed copy did not read back as its file");
    }
    // Step 3: the plain file goes and the sealed one takes its name. A read in between is
    // answered from memory.
    this.#storage.hold(path, plain);
    await raw.remove(path);
    try {
      await raw.create(path, back.sealed);
    } catch (error) {
      // The disk refused (full): the sealed copy waits, in the staging folder and here, and the
      // file keeps being read from memory until it lands.
      this.#stuck.set(path, back.sealed);
      throw error;
    }
    this.#storage.release(path);
    // Step 4.
    await raw.remove(staged);
  }

  /**
   * Whether `plain` is a file sealed under this conversion's key already.
   */
  async #opens(path: string, plain: Uint8Array): Promise<boolean> {
    try {
      await this.#key.open(path, plain);
      return true;
    } catch (error) {
      if (error instanceof SealedFileError || error instanceof SealKeyError) return false;
      throw error;
    }
  }

  /**
   * Swaps the manifest in: the plain one is removed and the staged one created under its name, then
   * the staged one is removed. A crash between the first two leaves no manifest and a staged one,
   * which opens the vault as converting with nothing left to seal.
   */
  async #finish(): Promise<void> {
    const raw = this.#storage.raw;
    await raw.remove(UNSEALED_FILE);
    await raw.create(UNSEALED_FILE, this.#manifest);
    await raw.remove(STAGED_MANIFEST);
    this.#storage.finish();
    this.#names?.done?.();
    this.#finished = true;
  }
}
