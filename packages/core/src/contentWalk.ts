/**
 * @module
 * Search's cold walk of a vault's content documents (#1675, #2079, ADR-0414 §8): as a vault
 * attaches, every content document the registry holds is named by its saved version (the hash of
 * its chunk names, which the vault worker answers without reading a chunk), search answers which
 * of them its saved entries were not read at, and those are read once, a document at a time and a
 * timer turn apart, so the walk never holds the core. A document whose entries changed on another
 * device is found before anyone here opens it. The walk stops as soon as the vault closes; a
 * document that will not read is logged and passed over, and the next attach tries it again.
 *
 * ```mermaid
 * flowchart LR
 *   ATTACH["A vault attaches"] --> LIST["The registry's documents, a page at a time"]
 *   LIST --> NAMES["vault.content.versions: chunk names hashed"]
 *   NAMES --> STALE["search.contentStale"]
 *   STALE --> READ["Each stale one: vault.content.read, its entries"]
 *   READ --> SEND["search.content, a timer turn apart"]
 * ```
 */
import { contentSearchEntries, CrdtDocument } from "@notorious/model";
import { MAX_SEARCH_STALE } from "@notorious/protocol";
import { nextTimerTurn } from "@notorious/common";
import { loggedFallback } from "@notorious/validation/errorReports";
import { findAssets } from "./vaultAssetCalls.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * How many documents one version request names.
 */
export const WALK_VERSION_BATCH = 1_000;

/**
 * The most documents one walk reads, however many the registry holds: the content budget's count
 * many times over, so a vault of more is walked again at its next attach.
 */
export const MAX_WALKED_DOCUMENTS = 50_000;

/**
 * What the walk reads of the vault: the registry's pages, the versions and each document's state.
 */
export type WalkVault = Pick<VaultThread, "assetRequest" | "readContent" | "contentVersions">;

/**
 * What the walk asks of search: which documents are stale, and the entries of each it reads.
 */
export interface WalkSearch {
  stale(
    vault: string,
    assets: readonly { asset: string; version: string }[],
  ): Promise<readonly string[]>;
  content(
    vault: string,
    asset: string,
    version: string,
    entries: readonly { readonly key: string; readonly text: string }[],
  ): Promise<void>;
}

/**
 * Every content document the registry holds out of the trash, with its type, a page at a time.
 */
async function documentsOf(vault: WalkVault): Promise<Map<string, string>> {
  const documents = new Map<string, string>();
  let after: string | null = null;
  // The finder's pages follow one another by the last id; a page with no next is the last.
  do {
    const query = { sort: "oldest" as const, group: "document" as const, trashed: false };
    const page = await findAssets(vault, { ...query, addedBefore: null, after, limit: 200 });
    for (const asset of page.assets) {
      if (asset.kind === "document") documents.set(asset.id, asset.type);
    }
    after = page.next;
  } while (after !== null && documents.size < MAX_WALKED_DOCUMENTS);
  return documents;
}

/**
 * The documents among `documents` whose saved entries search did not read at their version now.
 */
async function staleOf(
  vaultId: string,
  vault: WalkVault,
  search: WalkSearch,
  documents: readonly string[],
): Promise<Map<string, string>> {
  const versions = new Map<string, string>();
  for (let start = 0; start < documents.length; start += WALK_VERSION_BATCH) {
    const batch = documents.slice(start, start + WALK_VERSION_BATCH);
    for (const [document, version] of await vault.contentVersions(batch)) {
      versions.set(document, version);
    }
  }
  const named = [...versions].map(([asset, version]) => ({ asset, version }));
  const stale = new Map<string, string>();
  for (let start = 0; start < named.length; start += MAX_SEARCH_STALE) {
    for (const asset of await search.stale(vaultId, named.slice(start, start + MAX_SEARCH_STALE))) {
      const version = versions.get(asset);
      if (version !== undefined) stale.set(asset, version);
    }
  }
  return stale;
}

/**
 * Walks `vault`'s content documents once for search, while `open()` says the vault is still
 * attached. Answers how many documents were read. A failure to list or name them is logged, and
 * the walk ends; a document that fails to read is logged and passed over.
 */
export async function walkVaultContent(
  vaultId: string,
  vault: WalkVault,
  search: WalkSearch,
  open: () => boolean,
): Promise<number> {
  let stale: Map<string, string>;
  let types: Map<string, string>;
  try {
    types = await documentsOf(vault);
    stale = await staleOf(vaultId, vault, search, [...types.keys()]);
  } catch (error) {
    return loggedFallback(error, 0, "core");
  }
  let read = 0;
  for (const [document, version] of stale) {
    // A timer turn between documents, so the walk never holds the core; a closed vault ends it.
    await nextTimerTurn();
    if (!open()) break;
    const type = types.get(document) ?? "";
    try {
      const copy = CrdtDocument.create();
      copy.import(await vault.readContent(document));
      await search.content(vaultId, document, version, contentSearchEntries(type, copy));
      read += 1;
    } catch (error) {
      loggedFallback(error, undefined, "core");
    }
  }
  return read;
}
