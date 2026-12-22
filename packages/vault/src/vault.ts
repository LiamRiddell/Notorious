import { ArgumentError } from "@notorious/validation/errors";
import { join } from "@std/path";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { fieldsOf, object, optional, refine, text } from "@notorious/validation";
import {
  damagedFile,
  ENCRYPTION,
  encryptionOf,
  isKeyOf,
  type VaultEncryption,
} from "./encryption.ts";
import { ConvertibleStorage, STAGED_MANIFEST } from "./convertibleStorage.ts";
import { FORMAT, readFormatFile } from "./formatFile.ts";
import { ID_PATTERN, newId } from "./ids.ts";
import {
  createText,
  isSealedBytes,
  type OpenStorage,
  readText,
  sealedLimit,
  SealingKey,
  SealingStorage,
  SealKeyError,
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  VaultFenceError,
} from "@notorious/storage";
import { LocalFolderStorage, type WriteBytes } from "@notorious/storage-local";
import { newVaultShape } from "./newVaultFiles.ts";
import { logFailure } from "@notorious/validation/errorReports";
import { publicKeyText, readPublicKey } from "./deviceKeys.ts";
import { type DeviceIdentity, VaultTrust } from "./trust.ts";
import { bytesOfHex, hexOf, MAC_BYTES, VaultMac } from "./vaultMacs.ts";
import { ReadOnlyStorage } from "./readOnlyStorage.ts";
import { recordName } from "./ledgerRecords.ts";
import { settledTogether } from "./settledTogether.ts";

/**
 * The vault format this build writes and opens for editing (ADR-0404 §1): format 3, for every
 * vault, plain or encrypted. A vault of an earlier format is refused by name, and one of a newer
 * format opens read-only (ADR-0408).
 */
export const VAULT_FORMAT_VERSION = FORMAT_VERSIONS.vault;

/**
 * The format a vault with no encryption is written in: the same format 3 as an encrypted one.
 */
export const PLAIN_VAULT_FORMAT = VAULT_FORMAT_VERSION;

/**
 * The file at a vault's root that marks it as a vault. Written once, never changed.
 */
export const MANIFEST_FILE = "notorious.json";

/**
 * What `notorious.json` holds.
 */
export interface VaultManifest {
  readonly format: number;
  readonly id: string;
  readonly createdAt: string;
  /**
   * How the vault's files are sealed, or null for a vault of plain files.
   */
  readonly encryption: VaultEncryption | null;
  /**
   * The vault's first device and its public key, the root of its device ledger (ADR-0404 §4), or
   * null in a vault a package's own tests made without a device.
   */
  readonly ledger: { readonly owner: string; readonly key: string } | null;
  /**
   * An encrypted vault's MAC of every field above, as 64 lowercase hex digits, under the vault
   * key's `manifest` purpose (ADR-0404 §1); null in a vault of plain files, which has no key.
   */
  readonly mac: string | null;
}

/**
 * Why a folder could not be opened or made into a vault. `manifest_changed` is a manifest that is
 * not the one the vault was written with: its MAC does not match, it lost its `encryption` over
 * sealed files, or it no longer says what this device remembers of the vault.
 */
export type VaultProblem =
  | "not_a_vault"
  | "bad_manifest"
  | "newer_format"
  | "folder_not_empty"
  | "missing_folder"
  | "cant_read"
  | "key_missing"
  | "other_key"
  | "older_format"
  | "manifest_changed";

/**
 * A folder that could not be opened or made into a vault, with the reason.
 */
export class VaultError extends ArgumentError {
  readonly problem: VaultProblem;

  constructor(problem: VaultProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "vault.folder-refused", message, context: { problem }, cause: options.cause });
    this.name = "VaultError";
    this.problem = problem;
  }
}

/**
 * The top-level folders of a vault (docs/architecture/vault-format.md).
 */
export const VAULT_FOLDERS = ["tree", "docs", "blobs"] as const;

/**
 * What a manifest holds. Fields a newer build adds are left unread.
 */
const MANIFEST = fieldsOf({
  format: FORMAT,
  id: refine(text({ max: 26 }), (id) => ID_PATTERN.test(id), "must be a vault id"),
  createdAt: refine(
    text({ max: 100 }),
    (date) => !Number.isNaN(Date.parse(date)),
    "must be a date",
  ),
  encryption: optional(ENCRYPTION),
  ledger: optional(object({
    owner: refine(text({ max: 26 }), (owner) => ID_PATTERN.test(owner), "must be a replica id"),
    key: text({ max: 44, pattern: /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/ }),
  })),
  mac: optional(text({ min: MAC_BYTES * 2, max: MAC_BYTES * 2, pattern: /^[0-9a-f]{64}$/ })),
});

/**
 * The format field alone, read before anything else, so an older or a newer manifest is told by
 * its number whatever its other fields hold.
 */
const FORMAT_ONLY = fieldsOf({ format: FORMAT });

/**
 * A manifest as read: what it says, and whether a newer Notorious wrote it, so this build opens
 * the vault read-only (ADR-0408).
 */
export interface ManifestReading {
  readonly manifest: VaultManifest;
  readonly newer: boolean;
}

/**
 * Reads and checks the text of a manifest. Format 1 and 2 are refused as `older_format` (ADR-0404
 * §1), a newer format whose fields do not read as `newer_format`, and anything else wrong as
 * `bad_manifest`. An encrypted manifest must carry its MAC and a plain one must not; the MAC itself
 * is checked once the key is in hand.
 */
export function readManifestText(text: string): ManifestReading {
  // Step 1: the format alone, so an older or a newer manifest is told by its number.
  const format = readFormatFile(text, MANIFEST_FILE, FORMAT_ONLY, Number.MAX_SAFE_INTEGER);
  if (!format.ok) throw new VaultError("bad_manifest", format.message);
  const number = format.value.format;
  if (number < VAULT_FORMAT_VERSION) {
    throw new VaultError(
      "older_format",
      `this vault uses format ${number}, made by an earlier Notorious; this version opens format ${VAULT_FORMAT_VERSION}`,
    );
  }
  // Step 2: every field; a newer manifest whose fields do not read is newer, not damaged.
  const newer = number > VAULT_FORMAT_VERSION;
  const read = readFormatFile(text, MANIFEST_FILE, MANIFEST, Number.MAX_SAFE_INTEGER);
  if (!read.ok) {
    if (!newer) throw new VaultError("bad_manifest", read.message);
    throw new VaultError(
      "newer_format",
      `this vault uses format ${number}, made by a newer Notorious; this version reads up to format ${VAULT_FORMAT_VERSION}`,
    );
  }
  // Step 3: an encryption and its MAC come together or not at all.
  const { encryption, ledger, mac } = read.value;
  if ((encryption === undefined) !== (mac === undefined)) {
    throw new VaultError(
      "manifest_changed",
      encryption === undefined
        ? `${MANIFEST_FILE} holds a MAC but names no encryption`
        : `${MANIFEST_FILE} names an encryption but holds no MAC`,
    );
  }
  const manifest: VaultManifest = {
    format: number,
    id: read.value.id,
    createdAt: read.value.createdAt,
    encryption: encryption ?? null,
    ledger: ledger ?? null,
    mac: mac ?? null,
  };
  return { manifest, newer };
}

/**
 * Reads and checks the text of a manifest this build writes: one of a newer format is refused as
 * `newer_format` here, as every caller but opening a vault wants.
 */
export function parseManifest(text: string): VaultManifest {
  const reading = readManifestText(text);
  if (reading.newer) {
    throw new VaultError(
      "newer_format",
      `this vault uses format ${reading.manifest.format}, made by a newer Notorious; this version reads up to format ${VAULT_FORMAT_VERSION}`,
    );
  }
  return reading.manifest;
}

/**
 * The bytes a manifest's MAC covers: every field but the MAC, in a fixed order, so the same
 * manifest always gives the same bytes on every device.
 */
function macBytes(manifest: VaultManifest): Uint8Array {
  return new TextEncoder().encode(JSON.stringify([
    "notorious.manifest",
    manifest.format,
    manifest.id,
    manifest.createdAt,
    manifest.encryption?.scheme ?? null,
    manifest.encryption?.keyCheck ?? null,
    manifest.ledger?.owner ?? null,
    manifest.ledger?.key ?? null,
  ]));
}

/**
 * `manifest` with its MAC under the vault key's `manifest` purpose.
 */
export async function signedManifest(
  manifest: VaultManifest,
  keyBytes: Uint8Array,
): Promise<VaultManifest> {
  const mac = await VaultMac.from(keyBytes, "manifest");
  return { ...manifest, mac: hexOf(await mac.sign(macBytes(manifest))) };
}

/**
 * Checks an encrypted manifest's MAC once the vault's key is in hand. A MAC that does not match is
 * a manifest someone changed, refused as `manifest_changed`; a newer manifest's is refused as
 * `newer_format`, since a newer build may cover more, and the vault is never opened on its word.
 */
async function checkMac(reading: ManifestReading, keyBytes: Uint8Array): Promise<void> {
  const { manifest, newer } = reading;
  const given = manifest.mac === null ? null : bytesOfHex(manifest.mac);
  const mac = await VaultMac.from(keyBytes, "manifest");
  if (given !== null && await mac.verify(macBytes(manifest), given)) return;
  throw newer
    ? new VaultError(
      "newer_format",
      `this vault uses format ${manifest.format}, made by a newer Notorious; its manifest cannot be checked here`,
    )
    : new VaultError("manifest_changed", `${MANIFEST_FILE} was changed since it was written`);
}

/**
 * An open vault: its storage, the local folder behind the fence (#1422), and its manifest. The
 * storage of an encrypted vault seals what it creates and opens what it reads (#1483).
 */
export interface OpenVault {
  readonly storage: OpenStorage;
  readonly manifest: VaultManifest;
  /**
   * The storage of a vault of plain files, which can turn encrypted while the vault is open
   * (#1484), or null for a vault encrypted from the start or one this build only reads.
   */
  readonly convertible: ConvertibleStorage | null;
  /**
   * True when the vault was found half way through being encrypted: some files sealed, some not.
   * It opens as it is, and the conversion is carried on (ADR-0340).
   */
  readonly converting: boolean;
  /**
   * True when a newer Notorious wrote the vault: it opens read-only, its storage refuses every
   * write and no document opened over it is ever saved (ADR-0408).
   */
  readonly newer: boolean;
}

/**
 * A folder Windows will not let the app read, by name, or the error as it was.
 */
function refusedRead(error: unknown, folder: string): unknown {
  return error instanceof StorageFailedError && error.problem === "denied"
    ? new VaultError("cant_read", `Windows isn't letting Notorious read ${folder}`, {
      cause: error,
    })
    : error;
}

/**
 * Opens the local folder, with room in each file for what sealing adds when the vault is encrypted.
 */
async function openFolder(folder: string, maxFileBytes?: number): Promise<LocalFolderStorage> {
  // A vault that moved or whose drive is gone is told apart from a folder that is no vault.
  return await LocalFolderStorage.open(folder, maxFileBytes === undefined ? {} : { maxFileBytes })
    .catch((error: unknown) => {
      if (error instanceof StorageMissingError) {
        throw new VaultError("missing_folder", `${folder} is not there; it may have moved`);
      }
      throw refusedRead(error, folder);
    });
}

/**
 * Reads a manifest file through the folder's storage, or null when it is not there; the manifest
 * is the one file never sealed.
 */
async function readManifestAt(
  storage: OpenStorage,
  path: string,
  folder: string,
): Promise<ManifestReading | null> {
  let text: string;
  try {
    text = await readText(storage, path);
  } catch (error) {
    if (error instanceof StorageMissingError) return null;
    if (error instanceof VaultFenceError) {
      throw new VaultError("bad_manifest", `${path} is not a plain file inside the vault`);
    }
    throw refusedRead(error, folder);
  }
  return readManifestText(text);
}

/**
 * The vault's key for its files, made from the 32 bytes the key store holds. Bytes that cannot be
 * a key (the wrong length, all one value) are no vault's key, so they read as another key.
 */
async function filesKeyOf(keyBytes: Uint8Array): Promise<SealingKey> {
  try {
    return await SealingKey.from(keyBytes, "files");
  } catch (error) {
    if (!(error instanceof SealKeyError)) throw error;
    throw new VaultError("other_key", "the key held for this vault is not a vault key", {
      cause: error,
    });
  }
}

/**
 * The storage of an encrypted vault: the folder opened with room for the seal on each file, under
 * a storage that seals what is created and opens what is read. A vault without its key here is
 * refused by name (`key_missing`) and one with another key too (`other_key`), before any file is
 * read, so it is never opened as empty; then the manifest's MAC is checked.
 */
async function sealedStorage(
  folder: string,
  reading: ManifestReading,
  encryption: VaultEncryption,
  keyBytes: Uint8Array | null,
): Promise<OpenStorage> {
  if (keyBytes === null) {
    throw new VaultError("key_missing", `${folder} is encrypted and this device has no key for it`);
  }
  const key = await filesKeyOf(keyBytes);
  if (!isKeyOf(encryption, key)) {
    throw new VaultError(
      "other_key",
      `the key this device holds is not the one that encrypted ${folder}`,
    );
  }
  await checkMac(reading, keyBytes);
  const inner = await openFolder(folder, sealedLimit());
  return SealingStorage.over(inner, key, { refuse: damagedFile });
}

/**
 * Opens an existing vault folder. An encrypted vault also takes its 32-byte key, which the core
 * reads from the operating system's key store and hands over; a plain vault ignores any key, and a
 * vault found half way through being encrypted needs it to read the files already sealed. A vault
 * a newer Notorious wrote opens read-only (ADR-0408).
 */
export async function openVault(
  folder: string,
  keyBytes: Uint8Array | null = null,
  device: DeviceIdentity | null = null,
): Promise<OpenVault> {
  const found = await openVaultStorage(folder, keyBytes);
  const opened: OpenVault = found.newer
    ? { ...found, storage: new ReadOnlyStorage(found.storage), convertible: null }
    : found;
  await trustVault(opened.storage, opened.manifest, device, opened.newer);
  return opened;
}

/**
 * Opens the vault's storage, sealed when the vault is encrypted, before any trust is read.
 */
async function openVaultStorage(
  folder: string,
  keyBytes: Uint8Array | null,
): Promise<OpenVault> {
  const plain = await openFolder(folder);
  const reading = await readManifestAt(plain, MANIFEST_FILE, folder);
  const encryption = reading?.manifest.encryption ?? null;
  if (reading !== null && encryption !== null) {
    const storage = await sealedStorage(folder, reading, encryption, keyBytes);
    const { manifest, newer } = reading;
    return { storage, manifest, convertible: null, converting: false, newer };
  }
  const staged = await readManifestAt(plain, STAGED_MANIFEST, folder);
  const convertible = new ConvertibleStorage(plain);
  if (staged !== null) return await resumeStorage(folder, convertible, reading, staged, keyBytes);
  if (reading === null) {
    throw new VaultError(
      "not_a_vault",
      `${folder} is not a Notorious vault (it has no ${MANIFEST_FILE})`,
    );
  }
  await refuseSealedUnder(plain, reading.manifest);
  const { manifest, newer } = reading;
  return { storage: convertible, manifest, convertible, converting: false, newer };
}

/**
 * Refuses a plain manifest over a folder whose files are sealed (ADR-0404 §1): someone took the
 * `encryption` out of an encrypted vault's manifest, and nothing plain may be written beside its
 * sealed files. The tree's `doc.json` and the first device's first record are looked at, the two
 * files every vault holds from its first open.
 */
async function refuseSealedUnder(storage: OpenStorage, manifest: VaultManifest): Promise<void> {
  const owner = manifest.ledger?.owner;
  const paths = [
    "tree/doc.json",
    ...(owner === undefined ? [] : [`devices/${owner}/${recordName("devices", 1)}`]),
  ];
  for (const path of paths) {
    let bytes: Uint8Array;
    try {
      bytes = await storage.read(path);
    } catch (error) {
      if (error instanceof StorageMissingError || error instanceof VaultFenceError) continue;
      throw error;
    }
    if (isSealedBytes(bytes)) {
      throw new VaultError(
        "manifest_changed",
        `${MANIFEST_FILE} names no encryption, but the vault's files are sealed`,
      );
    }
  }
}

/**
 * Opens a vault found half way through being encrypted. The manifest the vault had is read as it
 * was (or, when the swap was cut off between its two steps, from the staged one), and the key must
 * be the one the conversion began with, under a staged manifest whose MAC matches.
 */
async function resumeStorage(
  folder: string,
  convertible: ConvertibleStorage,
  reading: ManifestReading | null,
  staged: ManifestReading,
  keyBytes: Uint8Array | null,
): Promise<OpenVault> {
  const encryption = staged.manifest.encryption;
  if (encryption === null || (reading !== null && reading.manifest.id !== staged.manifest.id)) {
    throw new VaultError("bad_manifest", `${STAGED_MANIFEST} is not the manifest of this vault`);
  }
  if (keyBytes === null) {
    throw new VaultError("key_missing", `${folder} is being encrypted and this device has no key`);
  }
  const key = await filesKeyOf(keyBytes);
  if (!isKeyOf(encryption, key)) {
    throw new VaultError(
      "other_key",
      `the key this device holds is not the one encrypting ${folder}`,
    );
  }
  await checkMac(staged, keyBytes);
  convertible.begin(key);
  const manifest: VaultManifest = reading?.manifest ??
    { ...staged.manifest, encryption: null, mac: null };
  const newer = reading?.newer ?? staged.newer;
  return { storage: convertible, manifest, convertible, converting: true, newer };
}

/**
 * The text of a manifest as written to disk: no `encryption` or `mac` field for a vault of plain
 * files.
 */
export function manifestText(manifest: VaultManifest): string {
  const { encryption, ledger, mac, ...rest } = manifest;
  const withLedger = ledger === null ? rest : { ...rest, ledger };
  const sealed = encryption === null ? withLedger : { ...withLedger, encryption };
  return JSON.stringify(mac === null ? sealed : { ...sealed, mac }, null, 2) + "\n";
}

export { isNewVaultFile, isNewVaultFolder, newVaultShape } from "./newVaultFiles.ts";

/**
 * What a test may change about how a new vault's files are written: the writer of each file's
 * bytes, to stand a disk that fills up or a process that dies at one file.
 */
export interface NewVaultOptions {
  readonly write?: WriteBytes;
}

/**
 * Makes `folder` into a new vault. The folder is created if it does not exist; an existing
 * folder must be empty, so a vault is never mixed into someone's other files. With a 32-byte key
 * the vault is encrypted from its first file: its manifest names the encryption, holds the key
 * check and its MAC, and every other file is sealed.
 */
export async function createVault(
  folder: string,
  now: Date = new Date(),
  keyBytes: Uint8Array | null = null,
  id: string | null = null,
  device: DeviceIdentity | null = null,
  options: NewVaultOptions = {},
): Promise<OpenVault> {
  const made = await createVaultAlongside(
    folder,
    now,
    keyBytes,
    id,
    device,
    () => Promise.resolve(null),
    options,
  );
  return made.vault;
}

/**
 * Makes a new vault as `createVault` does, and runs `alongside` (the tree's files) at the same
 * time as this device's record, so a disk that stalls a sync stalls them once, not one after
 * another (ADR-0502). The manifest is written last, after every other file is down: a folder
 * without it is no vault, so a failure or a crash at any point leaves nothing that opens. A
 * failure clears the files this create made (and the folder, when it made that), and a folder an
 * earlier create left cut short is cleared at the start, so a retry of the same name works.
 */
export async function createVaultAlongside<T>(
  folder: string,
  now: Date,
  keyBytes: Uint8Array | null,
  id: string | null,
  device: DeviceIdentity | null,
  alongside: (storage: OpenStorage) => Promise<T>,
  options: NewVaultOptions = {},
): Promise<{ vault: OpenVault; made: T }> {
  // A vault id the core made so its key could be kept before the first file is written.
  if (id !== null && !ID_PATTERN.test(id)) {
    throw new ArgumentError({ code: "vault.bad-id", message: "a vault id is 26 characters" });
  }
  // The key is checked before the folder is touched, so a bad key leaves nothing behind.
  const key = keyBytes === null ? null : await filesKeyOf(keyBytes);
  const storageOptions = {
    ...(key === null ? {} : { maxFileBytes: sealedLimit() }),
    ...(options.write === undefined ? {} : { write: options.write }),
  };
  // A create cut short left its files and no manifest; they are cleared so this one can begin.
  const shape = newVaultShape(key !== null);
  await LocalFolderStorage.clearInterruptedCreate(folder, shape);
  const inner = await LocalFolderStorage.make(folder, VAULT_FOLDERS, storageOptions)
    .catch((error: unknown) => {
      if (!(error instanceof StorageExistsError)) throw error;
      throw new VaultError(
        "folder_not_empty",
        `${folder} is not empty; pick an empty folder for a new vault`,
      );
    });
  try {
    return await writeNewVault(inner, key, keyBytes, now, id, device, alongside);
  } catch (error) {
    // What was made is taken back; a folder that moved is left alone, and says so in the log.
    const cleared = await inner.discardCreated(shape).catch((failure: unknown) =>
      logFailure(failure, "vault-worker")
    );
    if (cleared !== false) throw error;
    // The folder holds something this create did not make, so what it began stays. The person is
    // told where, and the log keeps what failed.
    const left = new VaultError(
      "folder_not_empty",
      `The vault could not be made, and what it began to make was left in ${folder}, which holds other files too; empty the folder or choose another`,
      { cause: error },
    );
    // A refusal is the person's to read, so what is logged is the failure that left files behind.
    logFailure(
      new StorageFailedError(
        "failed",
        "a failed vault create left its files and could not clear them: the folder holds others",
        { cause: error },
      ),
      "vault-worker",
    );
    throw left;
  }
}

/**
 * The files of a new vault in the folder `inner` opened: this device's record and `alongside`
 * together, then the manifest.
 */
async function writeNewVault<T>(
  inner: LocalFolderStorage,
  key: SealingKey | null,
  keyBytes: Uint8Array | null,
  now: Date,
  id: string | null,
  device: DeviceIdentity | null,
  alongside: (storage: OpenStorage) => Promise<T>,
): Promise<{ vault: OpenVault; made: T }> {
  // The device that makes the vault is its first owner, named with its key in the manifest.
  const owner = device === null
    ? null
    : { owner: device.replica, key: publicKeyText(await VaultTrust.ownerKey(device)) };
  const plain: VaultManifest = {
    format: VAULT_FORMAT_VERSION,
    id: id ?? newId(now.getTime()),
    createdAt: now.toISOString(),
    encryption: key === null ? null : encryptionOf(key),
    ledger: owner,
    mac: null,
  };
  const manifest = keyBytes === null ? plain : await signedManifest(plain, keyBytes);
  let convertible: ConvertibleStorage | null = null;
  let storage: OpenStorage;
  if (key === null) {
    convertible = new ConvertibleStorage(inner);
    storage = convertible;
  } else {
    storage = SealingStorage.over(inner, key, { refuse: damagedFile });
  }
  const trust = await trustVault(storage, manifest, device, false, false);
  const files = alongside(storage);
  await settledTogether([files, trust === null ? Promise.resolve() : trust.introduce()]);
  // Last: with it the folder is a vault, and everything it needs is already down.
  await createText(inner, MANIFEST_FILE, manifestText(manifest));
  return {
    vault: { storage, manifest, convertible, converting: false, newer: false },
    made: await files,
  };
}

/**
 * Opens this device's trust in the vault over `storage` when a device is given (ADR-0404 §4). A
 * vault whose manifest names no first device was made before devices signed, and is refused by
 * name before anything is written; a newer one that names none is a newer build's, refused as
 * such.
 */
async function trustVault(
  storage: OpenStorage,
  manifest: VaultManifest,
  device: DeviceIdentity | null,
  newer = false,
  introduce = true,
): Promise<VaultTrust | null> {
  if (device === null) return null;
  const ledger = manifest.ledger;
  const key = ledger === null ? null : readPublicKey(ledger.key);
  if ((ledger === null || key === null) && newer) {
    throw new VaultError(
      "newer_format",
      `this vault uses format ${manifest.format}, made by a newer Notorious, and names no device this version can check`,
    );
  }
  if (ledger === null || key === null) {
    throw new VaultError(
      "older_format",
      `this vault was made by an earlier Notorious, before every device signed its changes`,
    );
  }
  const root = { vault: manifest.id, owner: ledger.owner, key };
  // A new vault writes the record beside its other first files, not before them (ADR-0502).
  return introduce
    ? await VaultTrust.open(storage, root, device)
    : await VaultTrust.start(storage, root, device);
}

/**
 * The path of a vault's manifest, for messages.
 */
export function manifestPath(folder: string): string {
  return join(folder, MANIFEST_FILE);
}
