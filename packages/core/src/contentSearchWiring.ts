/**
 * @module
 * How the core joins the content worker's search entries to the search worker (#1675, ADR-0414
 * §8): each hosted document's entries, as `contentSearchFeed.ts` posts them, go to search under
 * the vault of a board that shows the document. The boards showing one document are all of one
 * vault, since a pointer reaches only its own vault's assets; a document no attached vault's board
 * shows is not searched.
 *
 * ```mermaid
 * flowchart LR
 *   WORKER["content worker: content.searchEntries"] --> POOL["ContentPool: read through its schema"]
 *   POOL --> HOLDERS["the boards holding the document"]
 *   HOLDERS --> VAULT["their vault"]
 *   VAULT --> SEARCH["SearchService.content: search.content"]
 * ```
 */
import type { ContentSearchEntries } from "./contentSearchEntries.ts";
import type { StartedContentPool } from "./contentViews.ts";
import type { SearchService } from "./searchService.ts";
import type { WalkVault } from "./contentWalk.ts";
import { logFailure } from "./failureLog.ts";

/**
 * The content pool as the wiring uses it: started when first asked, with its holders, and told
 * where its documents' entries go.
 */
export interface ContentEntriesSource {
  get(): Promise<Pick<StartedContentPool, "holdersOf">>;
  feedSearch(listener: (found: ContentSearchEntries) => void): void;
}

/**
 * An attached vault as search's content reads it: its id, and its worker for the documents'
 * versions and states.
 */
export interface ContentVault {
  readonly id: string;
  readonly thread: WalkVault;
}

/**
 * The listener that hands each document's entries from `pool` to `search`, in the vault
 * `vaultOf` names for a board that holds it, or null for a board of no attached vault. The
 * entries are named by the document's saved version as the vault worker names it (#2079), so the
 * walk at the next attach tells them current without reading the document; entries newer than
 * the chunks are read once more after their chunks land, never missed.
 */
export function contentSearchFeed(
  pool: Pick<ContentEntriesSource, "get">,
  search: Pick<SearchService, "content">,
  vaultOf: (board: string) => ContentVault | null,
): (found: ContentSearchEntries) => void {
  return (found) => {
    void (async () => {
      const started = await pool.get();
      const vault = started.holdersOf(found.document).map(vaultOf).find((each) => each !== null);
      if (vault === undefined || vault === null) return;
      const versions = await vault.thread.contentVersions([found.document]);
      const version = versions.get(found.document) ?? found.version;
      await search.content(vault.id, found.document, version, found.entries);
    })().catch((error: unknown) => logFailure(error, "core"));
  };
}
