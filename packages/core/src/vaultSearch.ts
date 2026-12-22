/**
 * @module
 * The core's side of `vault.search` (#1482, ADR-0149): the boards of one vault are asked of the
 * search index, narrowed to the boards the caller named, and the best blocks come back with their
 * boards' names. It goes through the same search service as the page's `search.query`, which it
 * leaves as it is. The snippets are not cut here: the index keeps words, not text, so the gateway
 * reads each hit's block from its board, where an agent's scope is already enforced.
 *
 * ```mermaid
 * flowchart LR
 *   COMMAND["vault.search: query, boards, kinds, limit"] --> LIVE["The vault's boards now"]
 *   LIVE --> NARROW["Narrowed to the boards named"]
 *   NARROW --> INDEX["Search service: the index's best blocks"]
 *   INDEX --> NAMES["Each hit with its board's name"]
 *   INDEX --> POINTED["Each content match once, with the blocks that show it"]
 * ```
 */
import {
  DEFAULT_VAULT_SEARCH_LIMIT,
  type VaultSearchFound,
  type VaultSearchInput,
  type VaultSearchPointed,
} from "@notorious/commands";
import type { SearchPointedHit } from "@notorious/protocol";
import { acceptedContent } from "@notorious/model";
import { contentPluginOf } from "./contentPointers.ts";
import type { SearchService } from "./searchService.ts";

/**
 * A board of the vault as the tree lists it.
 */
export interface VaultBoardName {
  readonly id: string;
  readonly name: string;
}

/**
 * The best blocks of `boards` for the search `input` names, each with its board's name. A board
 * the vault does not hold is never searched, whatever `input.boards` names, and `reading` counts
 * only the boards that were searched, so an answer narrowed to one board says whether that board
 * is still being read.
 */
export async function searchVaultBoards(
  search: Pick<SearchService, "query">,
  boards: readonly VaultBoardName[],
  input: VaultSearchInput,
): Promise<VaultSearchFound> {
  const names = new Map(boards.map((board) => [board.id, board.name]));
  const asked = input.boards === undefined ? null : new Set(input.boards);
  const allowed = boards.filter((board) => asked === null || asked.has(board.id)).map((board) =>
    board.id
  );
  const found = await search.query({
    query: input.query,
    limit: input.limit ?? DEFAULT_VAULT_SEARCH_LIMIT,
    kinds: input.kinds ?? null,
    boards: allowed,
  });
  const pointed = namedPointed(found.pointed, names);
  return {
    total: found.total,
    reading: found.reading,
    words: found.words,
    // A content match whose every block left the vault is not counted.
    pointedTotal: Math.max(0, found.pointedTotal - (found.pointed.length - pointed.length)),
    pointed,
    // A hit of a board that left the vault between the query and now is dropped.
    hits: found.hits.flatMap((hit) => {
      const boardName = names.get(hit.board);
      return boardName === undefined
        ? []
        : [{ board: hit.board, boardName, id: hit.id, kind: hit.kind, score: hit.score }];
    }),
  };
}

/**
 * The plugin that owns the content a block of `kind` shows, whatever its switch, or null when no
 * plugin here does: a kind names the types it accepts, the first being the one it makes.
 */
export function contentOwnerOf(kind: string): string | null {
  const type = acceptedContent(kind)[0];
  return type === undefined ? null : contentPluginOf(type, () => true)?.owner ?? null;
}

/**
 * The content matches with each block's board named and the owner of what it shows, which the
 * gateway gates an agent's groups by (#1677): a block of a board that left the vault between the
 * query and now is dropped, and a match left with no block is dropped too.
 */
export function namedPointed(
  pointed: readonly SearchPointedHit[],
  names: ReadonlyMap<string, string>,
): VaultSearchPointed[] {
  return pointed.flatMap((hit) => {
    const blocks = hit.blocks.flatMap((block) => {
      const boardName = names.get(block.board);
      return boardName === undefined
        ? []
        : [{ ...block, boardName, owner: contentOwnerOf(block.kind) }];
    });
    return blocks.length === 0
      ? []
      : [{ asset: hit.asset, entry: hit.entry, score: hit.score, blocks }];
  });
}
