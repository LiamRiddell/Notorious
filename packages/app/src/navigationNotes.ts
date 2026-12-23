/**
 * @module
 * The notes the navigation panel's search finds on every board of the vault (#3983). The panel asks
 * the core's `search.query` for the blocks whose words match, then `search.describe` for the line
 * each says around the words, the same two calls the core answers an agent's `vault_search` with.
 * Everything here is about the answer: how a query is cut to what the core reads, how a hit is
 * matched to the board that holds it, and how an answer that fails or arrives late is never taken
 * for the current one. Text from a board is data and is drawn only as text.
 *
 * ```mermaid
 * flowchart LR
 *   QUERY["Search text"] --> CUT["notesQuery: trimmed, at most 256 characters"]
 *   CUT --> ASK["search.query: the best blocks of the vault"]
 *   ASK --> DESCRIBE["search.describe: the line around the words"]
 *   DESCRIBE --> ROWS["noteRows: each hit with its board's name"]
 * ```
 */
import {
  MAX_SEARCH_DESCRIBED,
  MAX_SEARCH_QUERY,
  MAX_SEARCH_QUERY_WORDS,
} from "@notorious/protocol";
import type { Bridge } from "./bridge.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The most notes the panel lists: one page of what `search.describe` reads at a time.
 */
export const NOTE_ROWS = MAX_SEARCH_DESCRIBED;

/**
 * The longest word the core reads of a query.
 */
const MAX_WORD = 64;

/**
 * One block the search found, with the line it says around the words.
 */
export interface NoteHit {
  /**
   * The document id of the board that holds the block.
   */
  readonly board: string;
  readonly id: string;
  /**
   * The block's title, one line.
   */
  readonly title: string;
  /**
   * The line around the words that matched, one line.
   */
  readonly snippet: string;
}

/**
 * What the core answered: the blocks found, best first, and how many boards it was still reading
 * (an answer then may miss a block on one of them).
 */
export interface NotesAnswer {
  readonly hits: readonly NoteHit[];
  readonly reading: number;
}

/**
 * Asks the core for the notes matching a query. Rejects when the core refuses or cannot be
 * reached; the caller says so calmly and goes on.
 */
export type NotesSearch = (query: string) => Promise<NotesAnswer>;

/**
 * The query the core is asked: trimmed, and cut to the longest it reads, by characters so a pair
 * is never split. Empty for a blank query, which is never asked.
 */
export function notesQuery(query: string): string {
  return [...query.trim()].slice(0, MAX_SEARCH_QUERY).join("");
}

/**
 * The words the snippets are cut around: the query's words, at most as many as the index reads,
 * each cut to the longest word it reads.
 */
export function notesWords(query: string): string[] {
  return notesQuery(query).split(/\s+/u).filter((word) => word !== "").slice(
    0,
    MAX_SEARCH_QUERY_WORDS,
  )
    .map((word) => [...word].slice(0, MAX_WORD).join(""));
}

/**
 * The search over the core: the best blocks of the vault for a query, each with its line. A query
 * that is blank asks nothing and finds nothing.
 */
export function searchNotesThroughCore(bridge: Pick<Bridge, "call">): NotesSearch {
  return async (query) => {
    const asked = notesQuery(query);
    if (asked === "") return { hits: [], reading: 0 };
    const found = await bridge.call("search.query", {
      query: asked,
      limit: NOTE_ROWS,
      kinds: null,
      boards: null,
    });
    const places = found.hits.slice(0, NOTE_ROWS).map((hit) => ({ board: hit.board, id: hit.id }));
    if (places.length === 0) return { hits: [], reading: found.reading };
    const described = await bridge.call("search.describe", {
      hits: places,
      words: notesWords(asked),
    });
    return { hits: described.hits, reading: found.reading };
  };
}

/**
 * One note as the panel lists it: its text, the board that holds it and the block to go to.
 */
export interface NoteRow {
  readonly key: string;
  /**
   * The board's tree entry, which is what opens it.
   */
  readonly board: TreeEntry;
  readonly block: string;
  /**
   * The line to read: the snippet, else the title.
   */
  readonly text: string;
}

/**
 * The rows for an answer: each hit with a line to read and a board still in the vault, in the
 * order the core ranked them. A hit on a board the vault no longer lists, or with no words to
 * show, is left out, so a row always names a board that opens.
 */
export function noteRows(
  hits: readonly NoteHit[],
  entries: readonly TreeEntry[],
): NoteRow[] {
  const byDocument = new Map<string, TreeEntry>();
  for (const entry of entries) {
    if (entry.kind === "board" && entry.documentId !== null) {
      byDocument.set(entry.documentId, entry);
    }
  }
  const rows: NoteRow[] = [];
  for (const hit of hits) {
    const board = byDocument.get(hit.board);
    const text = (hit.snippet.trim() === "" ? hit.title : hit.snippet).trim();
    if (board === undefined || text === "") continue;
    rows.push({ key: `n:${hit.board}:${hit.id}`, board, block: hit.id, text });
  }
  return rows;
}

/**
 * Where the notes search is, as the panel reads it: not wired (`off`), asked but not yet worth a
 * skeleton (`quiet`), taking long enough to show one (`waiting`), answered, or failed.
 */
export type NotesPhase = "off" | "quiet" | "waiting" | "done" | "failed";

/**
 * What the panel knows of its notes search for the text typed now.
 */
export interface NotesView {
  readonly phase: NotesPhase;
  readonly hits: readonly NoteHit[];
  /**
   * How many boards the core was still reading when it answered.
   */
  readonly reading: number;
}

/**
 * The view of a panel with no notes search.
 */
export const NOTES_OFF: NotesView = { phase: "off", hits: [], reading: 0 };
