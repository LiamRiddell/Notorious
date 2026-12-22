/**
 * @module
 * Finding a board link by the name of the board it points at (#1745, board-link.md section 18). A
 * board link holds only its target's document id, and the search worker reads only board
 * histories, so the name is joined to the card when the query runs: the boards of the query's scope
 * whose name the query matches are found in the vault's tree, and for each the worker is asked for
 * the board links that point at it (`linkedBoardQuery`, the id the index holds behind a reserved
 * word). The card's own hits stay first; the cards found by name follow, each once.
 *
 * Reading the name when the query runs means a rename is found at once, with nothing to index
 * again, and a board deleted or moved is found by what the tree says now. Cost: one scan of the
 * scope's names, and a worker query for each matching board, at most `MAX_NAMED_BOARDS`, only when
 * a name matches.
 *
 * ```mermaid
 * flowchart LR
 *   QUERY["Query"] --> WORDS["Words of the query"]
 *   WORDS --> NAMES["Boards whose name begins each word"]
 *   NAMES -->|"at most 8"| ASK["Worker: board links to each"]
 *   ASK --> MERGE["Own hits, then cards found by name"]
 * ```
 */
import type { SearchHitView } from "@notorious/protocol";
import { splitQuery, splitWords } from "./words.ts";

/**
 * The most boards a query's words may match by name, whose cards are then asked for.
 */
export const MAX_NAMED_BOARDS = 8;

/**
 * The kind of block a board link is stored as.
 */
export const BOARD_LINK_KIND = "boardLink";

/**
 * The boards in `names` (document id to name) whose name holds every word of `query`, the last
 * as the start of a word when it is still being typed; at most `MAX_NAMED_BOARDS`, in the order
 * `names` lists them. A query with no words matches none.
 */
export function boardsNamed(names: ReadonlyMap<string, string>, query: string): string[] {
  const { words, typing } = splitQuery(query);
  if (words.length === 0) return [];
  const found: string[] = [];
  for (const [document, name] of names) {
    const held = splitWords(name);
    const matches = words.every((word, at) => {
      const last = typing && at === words.length - 1;
      return held.some((each) => each === word || (last && each.startsWith(word)));
    });
    if (matches) found.push(document);
    if (found.length >= MAX_NAMED_BOARDS) break;
  }
  return found;
}

/**
 * `hits` followed by the cards found by name, each block once, at most `limit` in all, with how
 * many blocks match: the answer's own total and every card found by name it did not already
 * count.
 */
export function withNamedLinks(
  hits: readonly SearchHitView[],
  total: number,
  named: readonly (readonly SearchHitView[])[],
  limit: number,
): { readonly hits: SearchHitView[]; readonly total: number } {
  const seen = new Set(hits.map((hit) => `${hit.board}\u0000${hit.id}`));
  const merged = [...hits];
  let extra = 0;
  for (const found of named) {
    for (const hit of found) {
      const key = `${hit.board}\u0000${hit.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      extra++;
      if (merged.length < limit) merged.push(hit);
    }
  }
  return { hits: merged, total: total + extra };
}

/**
 * The names of `boards` in the trees of the vaults held, by document id; a board no tree holds is
 * left out, and a project (which has no document) is never a board.
 */
export function namesOfBoards(
  trees: readonly (readonly {
    readonly kind: string;
    readonly name: string;
    readonly documentId: string | null;
  }[])[],
  boards: readonly string[],
): Map<string, string> {
  const wanted = new Set(boards);
  const names = new Map<string, string>();
  for (const tree of trees) {
    for (const entry of tree) {
      if (entry.kind === "board" && entry.documentId !== null && wanted.has(entry.documentId)) {
        names.set(entry.documentId, entry.name);
      }
    }
  }
  return names;
}
