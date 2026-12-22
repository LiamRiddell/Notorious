/**
 * @module
 * One sync pass between a vault folder on this machine and a storage backend (#1423, ADR-0333).
 * Vault files are written once and never changed, and each folder of changes has one writer, so a
 * pass needs no merging, locking or conflict copies: it lists both sides, copies each file the
 * other side lacks, sealed on the way out and opened on the way in, and carries a removal the
 * vault's rules made here to the backend.
 *
 * ```mermaid
 * flowchart TB
 *   Walk["List both sides<br/>(the vault folder checked in place before and after)"] --> Pair
 *   Pair{"Same vault?<br/>notorious.json opened and compared"} -->|"another vault, another key"| Stop["Refused by name,<br/>nothing copied"]
 *   Pair -->|yes| Plan["Each file: on both, here only, there only"]
 *   Plan --> Up["Here only: seal, create on the backend<br/>(unless another device removed it by the rules)"]
 *   Plan --> Down["There only: read, open, create here<br/>(a file that fails its check is refused by name)"]
 *   Plan --> Remove["Removed here by the rules: removed from the backend"]
 *   Up & Down & Remove --> Record["The record: files on both sides"]
 * ```
 *
 * A full pass lists both sides; a push pass lists only this device and trusts the record for what
 * the backend holds, so a save reaches the backend without listing a bucket. The record is
 * updated as each copy lands, and the caller saves it whether the pass ends or stops.
 *
 * Nothing the backend says is trusted (ADR-0404 §7, ADR-0444): a file gone from one side counts as
 * removed by the vault's rules only when the vault worker, asked through the pass's warden, finds a
 * newer file on this device that opens and verifies standing for it. A file gone from here is
 * otherwise brought back; one gone from the backend is sent again once what the backend holds has
 * come down and was checked here, so a backend that dropped a chunk and planted a higher number
 * gets the chunk back. This device's held chunks (ADR-0408) are never sent.
 */
import {
  type OpenStorage,
  SealedFileError,
  StorageExistsError,
  StorageMissingError,
  StorageTooLargeError,
  type VaultStorage,
} from "@notorious/storage";
import type { SyncKey } from "./syncKey.ts";
import { SyncVaultError } from "./syncErrors.ts";
import type { SyncRecord } from "./syncRecord.ts";
import { MAX_REFUSAL_LENGTH, type RefusedFile } from "./syncStatus.ts";
import { NO_WARDEN, type SyncWarden } from "./syncWarden.ts";
import {
  FolderIndex,
  inCopyOrder,
  isOlderChunk,
  isRemovalPlace,
  MANIFEST_PATH,
  walkFiles,
} from "./vaultFiles.ts";

/**
 * How many files a pass copies at once.
 */
export const SYNC_PARALLEL = 4;

/**
 * What a pass works between.
 */
export interface SyncSides {
  /**
   * The vault folder on this machine, the primary copy.
   */
  readonly local: OpenStorage;
  /**
   * The backend, reached through the storage interface.
   */
  readonly remote: VaultStorage;
  readonly key: SyncKey;
  readonly record: SyncRecord;
  /**
   * How many files are copied at once; `SYNC_PARALLEL` when left out.
   */
  readonly parallel?: number;
  /**
   * The vault worker's word on removals and held files; `NO_WARDEN` when left out, so nothing is
   * removed and nothing gone from one side is taken as removed.
   */
  readonly warden?: SyncWarden;
}

/**
 * A full pass lists both sides; a push pass lists only this device.
 */
export type SyncPassKind = "full" | "push";

/**
 * What a pass did.
 */
export interface SyncReport {
  readonly kind: SyncPassKind;
  uploaded: number;
  downloaded: number;
  /**
   * Files removed from the backend because the vault's rules removed them here.
   */
  removed: number;
  readonly refused: RefusedFile[];
  /**
   * True when the backend no longer held the vault it held at the last pass (emptied, or another
   * folder) and everything is being sent again.
   */
  backendReset: boolean;
}

/**
 * What a full pass found, file by file, before the vault worker's word: the files each side lacks,
 * and the removable files gone from one side since the last pass while that side holds a newer
 * file of their folder, which the vault worker is asked about.
 */
interface SyncPlan {
  readonly uploads: readonly string[];
  readonly downloads: readonly string[];
  readonly goneHere: readonly string[];
  readonly goneThere: readonly string[];
}

function newReport(kind: SyncPassKind): SyncReport {
  return { kind, uploaded: 0, downloaded: 0, removed: 0, refused: [], backendReset: false };
}

/**
 * Lists both sides and copies what each lacks. Throws, with what it copied so far kept on the
 * record, when either side fails or refuses as a whole: a backend that cannot be reached, a vault
 * folder moved, another vault, another key.
 */
export async function fullPass(sides: SyncSides): Promise<SyncReport> {
  const report = newReport("full");
  const [localFiles, remoteFiles] = await walkInPlace(
    sides.local,
    () => Promise.all([walkFiles(sides.local), walkFiles(sides.remote)]),
  );
  await pairVaults(sides, localFiles, remoteFiles, report);
  const plan = planFull(localFiles, remoteFiles, sides.record);
  const warden = sides.warden ?? NO_WARDEN;
  // The chunks it is about to send are the ones the vault worker may hold (ADR-0449).
  const held = await warden.held([...plan.uploads, ...plan.goneThere]);
  // Gone from here: removed by the rules only on the vault worker's word, else brought back.
  const removedHere = await warden.superseded(plan.goneHere);
  const uploads = plan.uploads.filter((path) => !held.has(path));
  const downloads = [...plan.downloads, ...plan.goneHere.filter((path) => !removedHere.has(path))];
  await copyAll(sides, { uploads, downloads: inCopyOrder(downloads) }, report);
  // Gone from the backend: once its newer files are here and checked, removed by the rules only on
  // the vault worker's word, else sent again.
  const removedThere = await warden.superseded(plan.goneThere);
  const again = plan.goneThere.filter((path) => !removedThere.has(path) && !held.has(path));
  await copyAll(sides, { uploads: inCopyOrder(again), downloads: [] }, report);
  await removeAll(sides, [...removedHere], [...uploads, ...again], report);
  return report;
}

/**
 * Lists only this device and sends what the record says the backend lacks, then removes from the
 * backend what the vault's rules removed here. Runs a full pass instead when no pass has paired
 * the two sides yet.
 */
export async function pushPass(sides: SyncSides): Promise<SyncReport> {
  if (!sides.record.paths.has(MANIFEST_PATH)) return await fullPass(sides);
  const report = newReport("push");
  const localFiles = await walkInPlace(sides.local, () => walkFiles(sides.local));
  if (!localFiles.has(MANIFEST_PATH)) throw lostManifest();
  const index = new FolderIndex(localFiles);
  const warden = sides.warden ?? NO_WARDEN;
  const pending = [...localFiles].filter((path) => !sides.record.paths.has(path));
  const held = await warden.held(pending);
  const uploads = pending.filter((path) => !held.has(path));
  const gone = [...sides.record.paths].filter((path) =>
    !localFiles.has(path) && index.supersedes(path)
  );
  const removals = await warden.superseded(gone);
  await copyAll(sides, { uploads: inCopyOrder(uploads), downloads: [] }, report);
  await removeAll(sides, [...removals], uploads, report);
  return report;
}

/**
 * Waits for a walk of the vault folder, checking that the folder is still the one opened before
 * and after: a folder moved while it was walked lists as empty or half, or fails partway, and
 * nothing is decided on that. A walk that failed while the folder moved fails as moved.
 */
async function walkInPlace<Walked>(
  local: OpenStorage,
  walk: () => Promise<Walked>,
): Promise<Walked> {
  await local.assertInPlace();
  let walked: Walked;
  try {
    walked = await walk();
  } catch (error) {
    await local.assertInPlace();
    throw error;
  }
  await local.assertInPlace();
  return walked;
}

/**
 * The refusal of a vault folder that holds files but no manifest.
 */
function lostManifest(): SyncVaultError {
  return new SyncVaultError(
    "device_not_a_vault",
    `the vault folder has no ${MANIFEST_PATH}; nothing is synced until it is a vault again`,
  );
}

/**
 * Checks that both sides are one vault before anything is copied: the backend's manifest is opened
 * (another key or a damaged manifest stops the pass) and compared with this device's, byte for
 * byte. A backend that lost the vault it held is sent everything again.
 */
async function pairVaults(
  sides: SyncSides,
  localFiles: ReadonlySet<string>,
  remoteFiles: ReadonlySet<string>,
  report: SyncReport,
): Promise<void> {
  const localHas = localFiles.has(MANIFEST_PATH);
  const remoteHas = remoteFiles.has(MANIFEST_PATH);
  if (!localHas && localFiles.size > 0) throw lostManifest();
  if (!remoteHas && remoteFiles.size > 0) {
    throw new SyncVaultError(
      "backend_not_a_vault",
      `the backend's folder holds files but no ${MANIFEST_PATH}; choose an empty folder or the vault's own`,
    );
  }
  if (!localHas && !remoteHas) {
    throw new SyncVaultError("no_vault", "neither this device nor the backend holds a vault yet");
  }
  if (remoteHas && localHas) await assertSameVault(sides, await sides.local.read(MANIFEST_PATH));
  if (!remoteHas && sides.record.paths.size > 0) {
    // The backend held this vault at the last pass and holds nothing now: emptied, or another
    // folder. Everything is sent again rather than taken as removed.
    sides.record.clear();
    report.backendReset = true;
  }
}

/**
 * Opens the backend's manifest and compares it byte for byte with `ours`, this device's. Throws
 * `SyncVaultError` (`other_vault`) when they differ, and `SyncKeyError` or `SealedFileError` when
 * the backend's does not open with this key.
 */
async function assertSameVault(sides: SyncSides, ours: Uint8Array): Promise<void> {
  const theirs = await sides.key.open(MANIFEST_PATH, await sides.remote.read(MANIFEST_PATH));
  if (theirs.byteLength !== ours.byteLength || theirs.some((byte, i) => byte !== ours[i])) {
    throw new SyncVaultError(
      "other_vault",
      "the backend holds another vault; choose an empty folder or this vault's own",
    );
  }
}

/**
 * Sorts each file of a full pass, and drops from the record what is on neither side. A removable
 * file gone from one side since the last pass, while that side holds a newer file of its folder,
 * is put aside for the vault worker's word; any other file one side lacks is copied to it.
 */
function planFull(
  localFiles: ReadonlySet<string>,
  remoteFiles: ReadonlySet<string>,
  record: SyncRecord,
): SyncPlan {
  const localIndex = new FolderIndex(localFiles);
  const remoteIndex = new FolderIndex(remoteFiles);
  const uploads: string[] = [];
  const downloads: string[] = [];
  const goneHere: string[] = [];
  const goneThere: string[] = [];
  for (const path of localFiles) {
    if (remoteFiles.has(path)) record.paths.add(path);
    else if (record.paths.has(path) && remoteIndex.supersedes(path)) goneThere.push(path);
    else uploads.push(path);
  }
  for (const path of remoteFiles) {
    if (localFiles.has(path)) continue;
    if (record.paths.has(path) && localIndex.supersedes(path)) goneHere.push(path);
    else downloads.push(path);
  }
  for (const path of [...record.paths]) {
    if (!localFiles.has(path) && !remoteFiles.has(path)) record.paths.delete(path);
  }
  return { uploads: inCopyOrder(uploads), downloads: inCopyOrder(downloads), goneHere, goneThere };
}

/**
 * Copies each way: the manifest first and alone, then the other copies a few at a time.
 */
async function copyAll(
  sides: SyncSides,
  copies: { readonly uploads: readonly string[]; readonly downloads: readonly string[] },
  report: SyncReport,
): Promise<void> {
  const parallel = Math.max(1, sides.parallel ?? SYNC_PARALLEL);
  const upload = (path: string) => uploadFile(sides, path, report);
  const download = (path: string) => downloadFile(sides, path, report);
  for (const [paths, copy] of [[copies.uploads, upload], [copies.downloads, download]] as const) {
    const [first, ...rest] = paths;
    if (first === MANIFEST_PATH) await eachAtMost([first], 1, copy, report);
    await eachAtMost(first === MANIFEST_PATH ? rest : paths, parallel, copy, report);
  }
}

/**
 * Removes from the backend the files the vault worker said its rules removed here, only once
 * every upload of the pass landed, so the backend always holds the file that replaced one before
 * that one goes.
 */
async function removeAll(
  sides: SyncSides,
  removals: readonly string[],
  uploads: readonly string[],
  report: SyncReport,
): Promise<void> {
  const sent = new Set(uploads);
  if (report.refused.some((file) => sent.has(file.path))) return;
  for (const path of removals) {
    // A removal outside the places the path schema allows is refused and reported, never carried
    // out (#1680): the manifest, a label file, a path that climbs.
    if (!isRemovalPlace(path)) {
      report.refused.push({
        path: path.slice(0, 512),
        code: "sync.file-refused",
        reason: "a removal may name only a blob or a file inside a document's folder",
      });
      continue;
    }
    if (await sides.remote.remove(path)) report.removed++;
    sides.record.paths.delete(path);
  }
}

/**
 * Seals a file of this device and creates it on the backend. A file removed here since the list
 * (compaction at work) is passed over; one already on the backend (an earlier upload whose answer
 * was lost, or another device's copy of the same content) is on both sides, once the backend's
 * manifest is found to be this vault's.
 */
async function uploadFile(sides: SyncSides, path: string, report: SyncReport): Promise<void> {
  let bytes: Uint8Array;
  try {
    bytes = await sides.local.read(path);
  } catch (error) {
    if (error instanceof StorageMissingError) return;
    throw error;
  }
  try {
    await sides.remote.create(path, await sides.key.seal(path, bytes));
    report.uploaded++;
  } catch (error) {
    if (!(error instanceof StorageExistsError)) throw error;
    // Another device made the backend's manifest between the list and this create: it is checked
    // before any other file goes, so two vaults sent to one empty folder at once are never mixed.
    if (path === MANIFEST_PATH) await assertSameVault(sides, bytes);
  }
  sides.record.paths.add(path);
}

/**
 * Reads a backend file, opens it, and creates it here. A file that fails its check is refused by
 * name and never written here; one removed from the backend since the list is passed over; one
 * that appeared here meanwhile is on both sides.
 */
async function downloadFile(sides: SyncSides, path: string, report: SyncReport): Promise<void> {
  let sealed: Uint8Array;
  try {
    sealed = await sides.remote.read(path);
  } catch (error) {
    if (error instanceof StorageMissingError) return;
    throw error;
  }
  const bytes = await sides.key.open(path, sealed);
  // A chunk older than a chunk may arrive in is refused by name and never written here, so the
  // inventory a chunk carries cannot be skipped by sending one without (ADR-0444).
  if (isOlderChunk(path, bytes)) {
    report.refused.push({
      path: path.slice(0, 512),
      code: "sync.file-refused",
      reason: "a chunk from before chunks carried their signed inventory is not taken in",
    });
    return;
  }
  try {
    await sides.local.create(path, bytes);
    report.downloaded++;
  } catch (error) {
    if (!(error instanceof StorageExistsError)) throw error;
  }
  sides.record.paths.add(path);
}

/**
 * The refusal of one file that lets the pass go on with the others, or null for a failure that
 * stops the pass (a side that cannot be reached, a vault moved, another key).
 */
function refusedFile(path: string, error: unknown): RefusedFile | null {
  if (error instanceof SealedFileError || error instanceof StorageTooLargeError) {
    return { path, code: error.code, reason: error.message.slice(0, MAX_REFUSAL_LENGTH) };
  }
  return null;
}

/**
 * Runs `work` on each path, at most `parallel` at once. A file refused on its own is put on the
 * report and the rest go on; the first failure that stops the pass lets the copies in flight
 * finish, starts no more, and is thrown.
 */
async function eachAtMost(
  paths: readonly string[],
  parallel: number,
  work: (path: string) => Promise<void>,
  report: SyncReport,
): Promise<void> {
  // The lanes share where they are and the first failure that stops them.
  const shared: { next: number; stopped: { readonly error: unknown } | null } = {
    next: 0,
    stopped: null,
  };
  const lane = async (): Promise<void> => {
    while (shared.stopped === null && shared.next < paths.length) {
      const path = paths[shared.next++];
      if (path === undefined) return;
      try {
        await work(path);
      } catch (error) {
        const refused = refusedFile(path, error);
        if (refused === null) shared.stopped ??= { error };
        else report.refused.push(refused);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, paths.length) }, lane));
  if (shared.stopped !== null) throw shared.stopped.error;
}
