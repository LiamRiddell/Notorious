/**
 * @module
 * A board's stamp (#160, ADR-0280): a short fingerprint of the files that hold the board's edits,
 * so the app can tell that a board changed since its preview picture was painted without loading
 * the board. Every synced file is written once and never changed (the vault format), so the board
 * changed exactly when the set of its change and snapshot files did: a stamp is the hash of the
 * sorted names of `changes/<replica>/<file>` and `snapshots/<file>`. The same stamp on two devices
 * means the same files, whether the edits were made here or arrived by sync. A compaction renames
 * files without changing the board, which only makes the stamp differ once, so a preview is
 * painted again; it never makes a stale preview look fresh.
 *
 * The listing is bounded: past `MAX_STAMP_FILES` names the rest are left out, which keeps a
 * damaged or hostile folder from holding the vault worker.
 */
import { encodeHex } from "@std/encoding";
import type { VaultStorage } from "@notorious/storage";

/**
 * The most file names a stamp reads.
 */
export const MAX_STAMP_FILES = 100_000;

/**
 * The folders of a document that hold its edits.
 */
const EDIT_FOLDERS = ["changes", "snapshots"] as const;

/**
 * Lists the names under one of a document's edit folders: `<folder>/<name>` for a file and
 * `<folder>/<writer>/<name>` for a file in a writer's folder.
 */
async function namesIn(
  storage: VaultStorage,
  document: string,
  folder: (typeof EDIT_FOLDERS)[number],
  budget: number,
  except: string | null = null,
): Promise<string[]> {
  const base = `${document}/${folder}`;
  const names: string[] = [];
  for (const entry of await storage.list(base)) {
    if (names.length >= budget) break;
    // A replica's own folder is left out when only the other devices' files are wanted.
    if (folder === "changes" && entry.isFolder && entry.name === except) continue;
    if (!entry.isFolder) {
      names.push(`${folder}/${entry.name}`);
      continue;
    }
    for (const file of await storage.list(`${base}/${entry.name}`)) {
      if (names.length >= budget) break;
      if (!file.isFolder) names.push(`${folder}/${entry.name}/${file.name}`);
    }
  }
  return names;
}

/**
 * The stamp of the document in `document` (a vault path such as `docs/<id>`): 32 hex characters.
 * A document with no edit files has a stamp too, the same for every empty document.
 */
export function boardStamp(storage: VaultStorage, document: string): Promise<string> {
  return stampOf(storage, document, null);
}

/**
 * The stamp of the files the other devices wrote: `boardStamp` without `replica`'s own change
 * folder, so a board's own saves never change it. It changes when a sync brings in a chunk or a
 * snapshot, which is when the board's schema is worth looking at again (ADR-0304).
 */
export function othersStamp(
  storage: VaultStorage,
  document: string,
  replica: string,
): Promise<string> {
  return stampOf(storage, document, replica);
}

/**
 * The hash of the sorted names of a document's edit files, leaving out the change folder of
 * `except` when given.
 */
async function stampOf(
  storage: VaultStorage,
  document: string,
  except: string | null,
): Promise<string> {
  const names: string[] = [];
  for (const folder of EDIT_FOLDERS) {
    names.push(
      ...await namesIn(storage, document, folder, MAX_STAMP_FILES - names.length, except),
    );
  }
  names.sort();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(names.join("\n")));
  return encodeHex(new Uint8Array(digest)).slice(0, 32);
}
