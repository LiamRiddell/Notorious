/**
 * @module
 * The files a sync pass compares (#1423): every file of a vault, found by walking its folders
 * through the storage interface, which of them the vault's own rules remove, and the order they
 * are copied in.
 *
 * The vault removes a file only once a newer one stands for it, and it always keeps that newer one:
 * compaction removes a replica's chunks and seen marks but its last, a snapshot only beside the one
 * that covers it (ADR-0062), and an archive piece only beside the piece it was folded into
 * (ADR-0064). So a file of those kinds that is gone from one side while that side still holds a
 * newer file in the same folder was removed by the rules; any other file that is gone was lost (a
 * folder deleted by hand, a backend emptied), and a pass brings it back rather than removing it
 * from the other side.
 */
import { MAX_PATH_DEPTH, type VaultStorage } from "@notorious/storage";
import { LimitExceededError } from "@notorious/validation/errors";

/**
 * The vault's manifest, written once when the vault is made: the first file a sync pass compares
 * and copies, since the same vault holds the same manifest on every device.
 */
export const MANIFEST_PATH = "notorious.json";

/**
 * The most files a sync pass walks on one side before it stops: far more than a vault holds, so
 * only a broken or hostile backend reaches it.
 */
export const MAX_SYNCED_FILES = 2_000_000;

/**
 * How the rules supersede a removable file: by a higher number in its folder (a replica's chunks
 * and seen marks), or by any other file in its folder (snapshots and archive pieces).
 */
type Supersession = "higher_number" | "another_file";

/**
 * The files the vault's rules remove, each by the last segments of its path.
 */
const REMOVABLE: ReadonlyArray<{ readonly pattern: RegExp; readonly by: Supersession }> = [
  { pattern: /(?:^|\/)changes\/[A-Za-z0-9]+\/[0-9]+\.chg$/, by: "higher_number" },
  { pattern: /(?:^|\/)seen\/[A-Za-z0-9]+\/[0-9]+\.seen$/, by: "higher_number" },
  { pattern: /(?:^|\/)snapshots\/[A-Za-z0-9]+\.snap$/, by: "another_file" },
  { pattern: /(?:^|\/)history\/[A-Za-z0-9]+\.hist$/, by: "another_file" },
];

/**
 * The places a removal may name (ADR-0404 §6, #1680): a blob by its 64 hex digits, a file inside
 * a document's folder `docs/<id>/`, and the files inside the vault's own document folders (the
 * tree, the thread index and the asset registry). The manifest, a label file and anything else is
 * never removed on a list's word.
 */
const REMOVAL_PLACES: readonly RegExp[] = [
  /^blobs\/[0-9a-f]{64}$/,
  /^docs\/[0-9A-Za-z]{26}\/(?:changes|seen|snapshots|history)\/[A-Za-z0-9]+\/?[A-Za-z0-9.]*$/,
  /^(?:tree|threads|assets)\/(?:changes|seen|snapshots|history)\/[A-Za-z0-9]+\/?[A-Za-z0-9.]*$/,
];

/**
 * True when a removal names a place the vault's path schema lets one name: never the manifest,
 * a path that climbs, a label file or a folder outside `blobs/` and the document folders.
 */
export function isRemovalPlace(path: string): boolean {
  if (typeof path !== "string" || path.length > 512 || path.includes("..")) return false;
  return REMOVAL_PLACES.some((place) => place.test(path));
}

/**
 * True for a file the vault's own rules may remove once a newer one stands for it.
 */
export function isRemovable(path: string): boolean {
  return REMOVABLE.some((rule) => rule.pattern.test(path));
}

/**
 * The folder part of a vault path and its last segment.
 */
function splitPath(path: string): { readonly folder: string; readonly name: string } {
  const slash = path.lastIndexOf("/");
  return slash < 0
    ? { folder: "", name: path }
    : { folder: path.slice(0, slash), name: path.slice(slash + 1) };
}

/**
 * The files of one side, grouped by folder, to answer whether a removable file was superseded.
 */
export class FolderIndex {
  readonly #folders = new Map<string, string[]>();

  constructor(files: Iterable<string>) {
    for (const path of files) {
      const { folder, name } = splitPath(path);
      const names = this.#folders.get(folder);
      if (names === undefined) this.#folders.set(folder, [name]);
      else names.push(name);
    }
  }

  /**
   * True when `path` is a removable file and this side holds the newer file the vault's rules
   * keep in its place: so a removal of `path` here was the rules', not a loss.
   */
  supersedes(path: string): boolean {
    const rule = REMOVABLE.find((removable) => removable.pattern.test(path));
    if (rule === undefined) return false;
    const { folder, name } = splitPath(path);
    const others = (this.#folders.get(folder) ?? []).filter((other) => other !== name);
    // Only another file of the same kind supersedes one: a snapshot's signatures beside it
    // (ADR-0404 section 4) never stand in for another snapshot.
    const extension = name.slice(name.lastIndexOf("."));
    if (rule.by === "another_file") return others.some((other) => other.endsWith(extension));
    const number = Number.parseInt(name, 10);
    return others.some((other) => Number.parseInt(other, 10) > number);
  }
}

/**
 * Where a file comes in the order a pass copies in, so a device reading the vault while files
 * arrive meets a document's manifest before its changes, and a board's files before the tree entry
 * that names the board, and a block never names an asset whose bytes have not arrived (#1680): the
 * manifest, documents' manifests, blobs, the asset registry and its label files, snapshots, other
 * document files, threads, then the tree.
 */
function copyRank(path: string): number {
  if (path === MANIFEST_PATH) return 0;
  if (path.endsWith("/doc.json")) return 1;
  // The ledger goes before any chunk, so a device that receives a chunk can check it.
  if (path.startsWith("devices/") || path.startsWith("decisions/")) return 1;
  if (path.startsWith("blobs/")) return 2;
  if (path.startsWith("assets/")) return 3;
  if (path.includes("/snapshots/")) return 4;
  if (path.startsWith("docs/")) return 5;
  if (path.startsWith("threads/")) return 6;
  return path.startsWith("tree/") ? 7 : 8;
}

/**
 * Sorts paths into the order a pass copies them in, by rank and then by name.
 */
export function inCopyOrder(paths: Iterable<string>): string[] {
  return [...paths].sort((left, right) =>
    copyRank(left) - copyRank(right) || (left < right ? -1 : left > right ? 1 : 0)
  );
}

/**
 * Every file under the storage's root, as vault paths. A file being written is never listed (the
 * storage interface hides it), so a walk sees only whole files. Throws `LimitExceededError` past
 * `limit` files and whatever the storage throws.
 */
export async function walkFiles(
  storage: VaultStorage,
  limit: number = MAX_SYNCED_FILES,
): Promise<Set<string>> {
  const files = new Set<string>();
  const folders: WalkedFolder[] = [{ path: "", depth: 0 }];
  // A folder at a time, depth first.
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    folders.push(...await walkFolder(storage, folder, files));
    if (files.size > limit) {
      throw new LimitExceededError({
        message: `the storage holds more than ${limit} files; a vault never does`,
        context: { limit },
      });
    }
  }
  return files;
}

/**
 * A folder a walk has still to list, and how deep it is.
 */
interface WalkedFolder {
  readonly path: string;
  readonly depth: number;
}

/**
 * Lists one folder: adds its files to `files` and answers its folders to walk next. No vault path
 * goes deeper than MAX_PATH_DEPTH, so a folder at that depth is not walked into.
 */
async function walkFolder(
  storage: VaultStorage,
  folder: WalkedFolder,
  files: Set<string>,
): Promise<WalkedFolder[]> {
  const next: WalkedFolder[] = [];
  for (const entry of await storage.list(folder.path)) {
    const path = folder.path === "" ? entry.name : `${folder.path}/${entry.name}`;
    if (!entry.isFolder) files.add(path);
    else if (folder.depth + 1 < MAX_PATH_DEPTH) next.push({ path, depth: folder.depth + 1 });
  }
  return next;
}

/**
 * The oldest chunk format a chunk taken from another device or a backend may have: format 3, whose
 * signed header carries its replica's inventory (ADR-0444). A chunk file on this device's own disk
 * from before that (format 2) is still read, once; one that arrives is refused, so the inventory
 * check cannot be skipped by sending an older chunk.
 */
export const OLDEST_ARRIVING_CHUNK_FORMAT = 3;

/**
 * Whether a file about to be created here is a chunk older than a chunk may arrive in: a
 * `changes/<replica>/<number>.chg` path whose bytes start with the chunk magic and a format byte
 * below `OLDEST_ARRIVING_CHUNK_FORMAT`. Bytes that are no chunk are not judged here: the vault
 * names the damage when it reads them.
 */
export function isOlderChunk(path: string, bytes: Uint8Array): boolean {
  if (!/(?:^|\/)changes\/[A-Za-z0-9]+\/[0-9]+\.chg$/.test(path)) return false;
  const magic = [0x4e, 0x54, 0x43, 0x48]; // "NTCH"
  if (bytes.byteLength < 5 || magic.some((byte, index) => bytes[index] !== byte)) return false;
  return (bytes[4] ?? 0) < OLDEST_ARRIVING_CHUNK_FORMAT;
}
