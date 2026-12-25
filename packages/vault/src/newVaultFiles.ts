/**
 * @module
 * What a new vault holds before its manifest (ADR-0502), as exactly as a create writes it, so that
 * the clearing of a create that failed or was cut off takes that and nothing else. A create writes
 * one device record (`devices/<R>/000001.dev`), the tree's `doc.json` and the tree's first chunk
 * (`tree/changes/<R>/000001.chg`), with the same replica `R` in both, and nothing more. A folder
 * that holds a second device, a later record or chunk, a different replica in each, a `doc.json`
 * that says something else, or any other file is a vault that has lost its manifest (a synced copy
 * whose manifest has not arrived), never a leftover, and is refused whole.
 */
import { type CreatedShape, isSealedBytes } from "@notorious/storage";
import { DOCUMENT_FORMAT } from "./documentManifest.ts";
import { ID_PATTERN } from "./ids.ts";

/**
 * The manifest's name, spelled here so a file being written beside it is known.
 */
const MANIFEST = "notorious.json";

/**
 * The folders a new vault makes at once: the top ones, and where its first files go.
 */
const TOP_FOLDERS: ReadonlySet<string> = new Set([
  "tree",
  "docs",
  "blobs",
  "devices",
  "tree/changes",
]);

/**
 * The text of the tree's `doc.json` a create writes.
 */
export const NEW_TREE_DOCUMENT = JSON.stringify({ kind: "tree", format: DOCUMENT_FORMAT }) + "\n";

/**
 * A file still being written: the name, a dot, twelve lower-case hexadecimal digits, `.part`.
 */
const TEMPORARY_NAME = /^(.+)\.[0-9a-f]{12}\.part$/;

/**
 * Whether `path` (from a vault's root, forward slashes) is one of the three files a new vault
 * holds before its manifest, at its own depth: this device's first record, the tree's `doc.json`
 * and the tree's first chunk, each numbered `000001`.
 */
export function isNewVaultFile(path: string): boolean {
  // Each shape has its own number of segments, and a path with more or fewer is not it: a folder
  // named like a chunk file, with anything under it, is a person's.
  const parts = path.split("/");
  if (parts.length === 2) return path === "tree/doc.json";
  if (parts.length === 3) {
    return parts[0] === "devices" && ID_PATTERN.test(parts[1] ?? "") && parts[2] === "000001.dev";
  }
  return parts.length === 4 && parts[0] === "tree" && parts[1] === "changes" &&
    ID_PATTERN.test(parts[2] ?? "") && parts[3] === "000001.chg";
}

/**
 * Whether `path` (from a vault's root, forward slashes) is a folder a new vault holds before its
 * manifest, at its own depth: the top folders, `tree/changes`, and a device's folder under
 * `devices` or `tree/changes`. A folder of the same name anywhere else is a person's.
 */
export function isNewVaultFolder(path: string): boolean {
  if (TOP_FOLDERS.has(path)) return true;
  const parts = path.split("/");
  if (parts.length === 2) return parts[0] === "devices" && ID_PATTERN.test(parts[1] ?? "");
  return parts.length === 3 && parts[0] === "tree" && parts[1] === "changes" &&
    ID_PATTERN.test(parts[2] ?? "");
}

/**
 * The replica a path names (the folder under `devices` or `tree/changes`), or null.
 */
function replicaOf(path: string): string | null {
  const parts = path.split("/");
  if (parts[0] === "devices") return parts[1] ?? null;
  return parts[0] === "tree" && parts[1] === "changes" ? parts[2] ?? null : null;
}

/**
 * Whether everything found is one create's: one replica in both places, at most one of each of
 * the three files and one of each beside it being written, and a tree `doc.json` that is exactly
 * what a create writes (sealed, in an encrypted vault, which only its key could tell apart).
 */
async function isWholeNewVault(
  found: { readonly files: readonly string[]; readonly folders: readonly string[] },
  read: (path: string) => Promise<Uint8Array>,
  sealed: boolean,
): Promise<boolean> {
  const replicas = new Set<string>();
  for (const path of [...found.files, ...found.folders]) {
    const replica = replicaOf(path);
    if (replica !== null) replicas.add(replica);
  }
  if (replicas.size > 1) return false;
  // One of each slot, and one being written of each: a second is a second device or a later one.
  const slots = new Set<string>();
  for (const path of found.files) {
    const base = TEMPORARY_NAME.exec(path)?.[1];
    const slot = `${base === undefined ? "written" : "being written"} ${base ?? path}`;
    if (slots.has(slot)) return false;
    slots.add(slot);
  }
  if (!found.files.includes("tree/doc.json")) return true;
  const bytes = await read("tree/doc.json");
  return sealed ? isSealedBytes(bytes) : new TextDecoder().decode(bytes) === NEW_TREE_DOCUMENT;
}

/**
 * What a new vault makes before its manifest, for the storage adapter to clear after a create
 * that failed or was cut off: its folders and first files, a file being written beside the name
 * of one of them or of the manifest, and a last look that the whole is one create's. `sealed` is
 * whether the vault is encrypted, whose files are sealed.
 */
export function newVaultShape(sealed: boolean): CreatedShape {
  return {
    file: isNewVaultFile,
    folder: isNewVaultFolder,
    written: (path) => path === MANIFEST || isNewVaultFile(path),
    whole: (found, read) => isWholeNewVault(found, read, sealed),
  };
}
