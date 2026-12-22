/**
 * @module
 * The page's search over the vault on screen: `search.query` answers the blocks that match, as
 * you type, and `search.describe` answers what each block says where it matched (ADR-0478). The
 * two are asked one after the other so the rows of a result can be drawn at once, with their
 * boards named from the tree the page already holds, and the snippets fill in as they arrive.
 *
 * A board that is not one of the vault on screen is never read, whatever the page names: the hits
 * of a describe are held to the vault's boards as a query's are. The index keeps words, not text,
 * so the describe reads each hit's block from its board's history in the search worker, a few
 * boards at a time, and cuts the title and snippet as an agent's `vault_search` does: one line of
 * plain text, invisible format and direction characters dropped, nothing read as markup.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Search as Search worker
 *   Page->>Core: search.query (words, kinds, boards)
 *   Core->>Search: search.query, narrowed to the vault's boards
 *   Search-->>Page: the best blocks, the words matched
 *   Page->>Core: search.describe (the hits shown, the words)
 *   Core->>Search: search.describe, a board at a time
 *   Search-->>Page: each block's title and snippet
 * ```
 */
import { matchedWords, snippetOf, titleOf } from "@notorious/commands";
import { MAX_SEARCH_DESCRIBED, type SearchResults } from "@notorious/protocol";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { SearchService } from "./searchService.ts";

/**
 * The most boards one describe reads; a hit of a board past them is answered with no text.
 */
export const MAX_DESCRIBED_BOARDS = 8;

/**
 * What the page's search asks of the search service: the page's query and the describe.
 */
export type PageSearchService = Pick<SearchService, "pageQuery" | "describe">;

/**
 * The vault on screen as the page's search needs it: its boards, and how to read one's history.
 */
export interface SearchedVault {
  readonly id: string;
  boardList(): readonly { readonly id: string }[];
}

/**
 * A block the page shows a result for.
 */
export interface DescribedPlace {
  readonly board: string;
  readonly id: string;
}

/**
 * What a result says: the block's title and the snippet around the words, both one line of text.
 */
export interface DescribedHit extends DescribedPlace {
  readonly title: string;
  readonly snippet: string;
}

/**
 * Where the time of one board's part of a describe went, in milliseconds (#1532, ADR-0501): the
 * vault worker reading the board's history, the search worker's call as a whole, what that worker
 * spent reading the history in and reading the blocks from it, and the rest of the call, which is
 * the transfer of the history and the wait behind the boards the worker had to read first.
 */
export interface DescribeTiming {
  readonly historyMs: number;
  readonly callMs: number;
  readonly importMs: number;
  readonly readMs: number;
  readonly transferMs: number;
  readonly stateBytes: number;
  /**
   * How many of the board's blocks the search worker answered from the words it held (ADR-0501);
   * when it answered all of them, no history was read or sent and the other figures but the call
   * are zero.
   */
  readonly cachedBlocks: number;
}

/**
 * The page's search over the vault in a window.
 */
export class PageSearch {
  /**
   * The timings of the boards the last describe read, for the benchmark's split; empty before one.
   */
  lastTimings: readonly DescribeTiming[] = [];
  readonly #search: () => PageSearchService;
  readonly #vaultAt: (window: string) => SearchedVault | null;
  readonly #history: (vault: string, board: string) => Promise<Uint8Array>;

  constructor(
    search: () => PageSearchService,
    vaultAt: (window: string) => SearchedVault | null,
    history: (vault: string, board: string) => Promise<Uint8Array>,
  ) {
    this.#search = search;
    this.#vaultAt = vaultAt;
    this.#history = history;
  }

  /**
   * The blocks of the vault on screen matching `query`, best first, at most `limit`, narrowed to
   * `kinds` and to `boards` when given (ADR-0149). A board of no vault on screen is never read,
   * whatever `boards` names, and with no vault on screen nothing matches.
   */
  query(
    query: string,
    limit: number,
    kinds: readonly string[] | null,
    boards: readonly string[] | null,
    window: string,
  ): Promise<SearchResults> {
    const live = this.#vaultAt(window)?.boardList().map((board) => board.id) ?? [];
    const asked = boards === null ? null : new Set(boards);
    const allowed = asked === null ? live : live.filter((board) => asked.has(board));
    return this.#search().pageQuery({ query, limit, kinds, boards: allowed });
  }

  /**
   * What each of `places` says around `words` (the words a query answered), in the order asked.
   * A place on a board the vault on screen does not hold is dropped, as is one the board no
   * longer holds; at most `MAX_SEARCH_DESCRIBED` places are read, from at most
   * `MAX_DESCRIBED_BOARDS` boards, and a board whose history cannot be read leaves its places with
   * an empty title and snippet (the failure is logged).
   */
  async describe(
    places: readonly DescribedPlace[],
    words: readonly string[],
    window: string,
  ): Promise<DescribedHit[]> {
    const vault = this.#vaultAt(window);
    if (vault === null) return [];
    // Only boards of the vault on screen, a page of hits, a few boards: nothing else is read.
    const live = new Set(vault.boardList().map((board) => board.id));
    const asked = places.filter((place) => live.has(place.board)).slice(0, MAX_SEARCH_DESCRIBED);
    const byBoard = new Map<string, string[]>();
    for (const place of asked) {
      byBoard.set(place.board, [...byBoard.get(place.board) ?? [], place.id]);
    }
    // Each board's blocks are read in the search worker, the boards together.
    const reading = [...byBoard].slice(0, MAX_DESCRIBED_BOARDS);
    const timings: DescribeTiming[] = [];
    const read = await Promise.all(
      reading.map(([board, ids]) => this.#readBoard(vault.id, board, ids, timings)),
    );
    this.lastTimings = timings;
    // The cut is the one an agent's vault_search uses: one line of plain text around the words.
    const found = new Map(read.flat().map((block) => [`${block.board}/${block.id}`, block]));
    const readBoards = new Set(reading.map(([board]) => board));
    const folded = matchedWords(words);
    return asked.flatMap((place) => {
      const block = found.get(`${place.board}/${place.id}`);
      // A block of a board that was read and is not there was lost; a board past the cap has no text.
      if (block === undefined) {
        return readBoards.has(place.board) ? [] : [{ ...place, title: "", snippet: "" }];
      }
      return [{
        board: place.board,
        id: place.id,
        title: titleOf(block.title),
        snippet: snippetOf([block.text, block.title], folded),
      }];
    });
  }

  /**
   * The words the search worker holds of `ids` on `board` at the version its index holds the board
   * at, and the ids it does not: a worker that cannot say, or fails, holds none, so the history is
   * sent for all of them (the failure is logged).
   */
  async #heldWords(
    board: string,
    ids: readonly string[],
  ): Promise<{ blocks: { id: string; title: string; text: string }[]; missing: string[] }> {
    try {
      const reply = await this.#search().describe(board, null, ids);
      const found = new Set(reply.blocks.map((block) => block.id));
      // Whatever the reply did not answer is missing, whether or not it said so.
      return {
        blocks: reply.blocks.filter((block) => ids.includes(block.id)),
        missing: ids.filter((id) => !found.has(id)),
      };
    } catch (error) {
      return loggedFallback(error, { blocks: [], missing: [...ids] }, "core");
    }
  }

  /**
   * The title and text of `ids` on `board`, or the ids with no words when its history cannot be
   * read. A block the board lost since the index read it is left out.
   */
  async #readBoard(
    vault: string,
    board: string,
    ids: readonly string[],
    timings: DescribeTiming[],
  ): Promise<{ board: string; id: string; title: string; text: string }[]> {
    try {
      const started = performance.now();
      // First what the search worker still holds the words of (ADR-0501); only for the blocks it
      // does not is the board's history read from the vault and sent.
      const first = await this.#heldWords(board, ids);
      const held = first.blocks.map((block) => ({ board, ...block }));
      if (first.missing.length === 0) {
        const callMs = performance.now() - started;
        timings.push({
          historyMs: 0,
          callMs,
          importMs: 0,
          readMs: 0,
          transferMs: callMs,
          stateBytes: 0,
          cachedBlocks: held.length,
        });
        return held;
      }
      const historyStart = performance.now();
      const state = await this.#history(vault, board);
      const historyDone = performance.now();
      const reply = await this.#search().describe(board, state, first.missing);
      const callMs = performance.now() - historyDone;
      const importMs = reply.workerMs?.import ?? 0;
      const readMs = reply.workerMs?.read ?? 0;
      timings.push({
        historyMs: historyDone - historyStart,
        callMs,
        importMs,
        readMs,
        transferMs: Math.max(0, callMs - importMs - readMs),
        stateBytes: state.byteLength,
        cachedBlocks: held.length,
      });
      return [...held, ...reply.blocks.map((block) => ({ board, ...block }))];
    } catch (error) {
      // A board that left the vault, or a worker that stopped: its results show no text.
      return loggedFallback(
        error,
        ids.map((id) => ({ board, id, title: "", text: "" })),
        "core",
      );
    }
  }
}
