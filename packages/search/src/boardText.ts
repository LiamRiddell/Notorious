/**
 * @module
 * What the index reads from a board (ADR-0146): for each block, its kind, its title (a frame's
 * name, a link's title) and the rest of what a person reads on it (its text, a link's address,
 * the names of the tags it carries, and for a table its column names and its cells, #1480); for each
 * connector, its label. Pictures, strokes and
 * positions hold no words and are left out.
 */
import {
  Board,
  type BoardChanges,
  boardChangesSince,
  boardVersion,
  CrdtDocument,
  type CrdtVersion,
  cutWhole,
  migrateBoard,
  pointersOfBlock,
} from "@notorious/model";
import {
  MAX_SEARCH_TEXT,
  MAX_SEARCH_TITLE,
  type SearchBlock,
  type TableData,
} from "@notorious/protocol";
import { BOARD_LINK } from "@notorious/model/blocks";
import { tableWordsOf } from "./tableText.ts";

/**
 * The kind a connector is indexed as, beside the block kinds.
 */
export const CONNECTOR_KIND = "connector";

/**
 * The reserved word a board link's target is indexed behind (#1745): a board link holds only the
 * target's document id, never its name, so a search for the board's name finds the card by asking
 * for this word with the id, `linkedBoardQuery`, for each board the name matches. The name itself
 * is read from the vault when the query runs, so a rename never leaves the index stale.
 */
export const LINKED_BOARD_WORD = "linkedboard";

/**
 * The query that finds the board links pointing at board `document`: the reserved word and the
 * id, with a space after them so the last word is matched whole, not as a prefix.
 */
export function linkedBoardQuery(document: string): string {
  return `${LINKED_BOARD_WORD}${document} `;
}

/**
 * A block's words as the index takes them: its title, then its text, its link's address and its
 * tags' names, one per line. A table's column names join its title and its rows (a line each,
 * cells apart by a tab, #1480) follow the rest of its text, cut on a whole character. Each is cut
 * to the length the search worker reads, and a broken character (a lone surrogate, which an edit
 * can leave mid text) becomes a replacement character, so the worker never refuses a change for
 * one block's text.
 */
export function searchBlockOf(
  block: {
    readonly id: string;
    readonly kind: string;
    readonly title: string;
    readonly text: string;
    readonly href?: string;
    readonly target?: string;
    readonly tags?: readonly string[];
    readonly table?: TableData | undefined;
  },
  tagNames: ReadonlyMap<string, string>,
): SearchBlock {
  const parts = [block.text];
  if (block.href !== undefined) parts.push(block.href);
  // A board link is found by its board's name through the target's id (#1745).
  if (block.kind === BOARD_LINK.kind && block.target !== undefined) {
    parts.push(linkedBoardQuery(block.target).trim());
  }
  for (const tag of block.tags ?? []) {
    const name = tagNames.get(tag);
    if (name !== undefined) parts.push(name);
  }
  // The assets a block points at go into the derived pointer table, never into its words.
  const pointers = pointersOfBlock(block);
  const assets = pointers.length === 0 ? {} : { assets: pointers };
  if (block.table === undefined) {
    return {
      id: block.id,
      kind: block.kind,
      title: wellFormed(block.title, MAX_SEARCH_TITLE),
      text: wellFormed(parts.join("\n"), MAX_SEARCH_TEXT),
      ...assets,
    };
  }
  const words = tableWordsOf(block.table, MAX_SEARCH_TEXT);
  // The rows take what room the rest of the text leaves, and are cut on a whole character.
  const rest = parts.filter((part) => part !== "").join("\n");
  const joint = rest === "" ? "" : "\n";
  const room = MAX_SEARCH_TEXT - rest.length - joint.length;
  const rows = room > 0 ? cutWhole(words.lines.join("\n"), room) : "";
  return {
    id: block.id,
    kind: block.kind,
    title: wellFormed([block.title, ...words.names].join(" ").trim(), MAX_SEARCH_TITLE),
    text: wellFormed(rows === "" ? rest : `${rest}${joint}${rows}`, MAX_SEARCH_TEXT),
    ...assets,
  };
}

/**
 * `value` cut to `limit` code units with every broken character replaced, so the cut never
 * leaves half a pair behind.
 */
export function wellFormed(value: string, limit: number): string {
  return value.slice(0, limit).toWellFormed();
}

/**
 * Every block and connector of `board` as the index takes them.
 */
export function searchBlocksOf(board: Board): SearchBlock[] {
  const tagNames = tagNamesOf(board);
  const out: SearchBlock[] = [];
  for (const block of board.blocks().values()) out.push(searchBlockOf(block, tagNames));
  out.push(...searchConnectorsOf(board));
  return out;
}

/**
 * Every block and connector of the board whose history `state` holds, brought up to this build's
 * schema first as a board is when it loads (the copy is the worker's own, so nothing is written
 * back). Throws, naming the problem, for bytes that are not a board's history or a board from a
 * newer build.
 */
export function searchBlocksOfState(state: Uint8Array): SearchBlock[] {
  return searchBlocksOf(boardOfState(state));
}

/**
 * The board whose history `state` holds, as `searchBlocksOfState` reads it.
 */
export function boardOfState(state: Uint8Array): Board {
  return readBoardState(state, null).board;
}

/**
 * A board read from its history (ADR-0154): the board, the version its history had reached, and
 * what changed since `since`, or null when that cannot be told (no version given, one the history
 * does not hold, too much changed, or a schema migration the history did not carry yet, which may
 * change any block). The version and the changes are those of the vault's own copy, taken before
 * this copy is brought up to the build's schema by `migrate` (the build's own migrations unless a
 * test gives others).
 */
export function readBoardState(
  state: Uint8Array,
  since: CrdtVersion | null,
  migrate: (document: CrdtDocument) => unknown = migrateBoard,
): { readonly board: Board; readonly version: CrdtVersion; readonly changes: BoardChanges | null } {
  const document = CrdtDocument.create();
  document.import(state);
  const version = boardVersion(document);
  const changes = since === null ? null : boardChangesSince(document, since);
  migrate(document);
  // A migration writes into this copy; what it changed is not in the diff, so nothing is known.
  const migrated = JSON.stringify(boardVersion(document)) !== JSON.stringify(version);
  return { board: Board.open(document), version, changes: migrated ? null : changes };
}

/**
 * The board's tags as the index reads them, by id.
 */
export function tagNamesOf(board: Board): Map<string, string> {
  return new Map(board.tags().map((tag) => [tag.id, tag.name]));
}

/**
 * Every connector of `board` as the index takes it: its first label as its title, and the rest of
 * its labels, one a line, as its text (ADR-0176).
 */
export function searchConnectorsOf(board: Board): SearchBlock[] {
  return [...board.connectors().values()].map((connector) => ({
    id: connector.id,
    kind: CONNECTOR_KIND,
    title: wellFormed(connector.label, MAX_SEARCH_TITLE),
    text: wellFormed(
      (connector.labels ?? []).slice(1).map((label) => label.text).join("\n"),
      MAX_SEARCH_TEXT,
    ),
  }));
}
