/**
 * @module
 * The search worker's messages (ADR-0146). The core hands the worker each board's history as
 * bytes, which the worker reads into its index whole, then each change's blocks as they change;
 * a query answers the blocks that match, best first. Given its folder, the worker saves each
 * board's entries there and loads them back when the board's vault is attached again (ADR-0154). The worker reads every request through
 * `parseSearchRequest` before it acts, and the core every reply through `parseSearchReply`:
 * each a plain object with exactly the fields its type allows, every id, text and number checked
 * and every list bounded.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Search as Search worker
 *   Core->>Search: search.start (the folder entries are saved in)
 *   Search-->>Core: search.started
 *   Core->>Search: search.load (a vault's boards)
 *   Search-->>Core: search.loaded (the boards it had saved)
 *   Core->>Search: search.board (a board's history as bytes)
 *   Search-->>Core: search.indexed (how many blocks it holds for the board)
 *   Core->>Search: search.blocks (the blocks a change set and removed)
 *   Search-->>Core: search.indexed
 *   Core->>Search: search.content (a content document's or a file's entries)
 *   Search-->>Core: search.contentIndexed (how many entries it holds for the asset)
 *   Core->>Search: search.query
 *   Search-->>Core: search.answer (the best blocks, the pointed matches with their blocks)
 * ```
 *
 * Content documents and text files are searched by entries of their own, one a row, kept in
 * segments of their own on disk and loaded on query (ADR-0414 §8); a match in one is attributed
 * at query time to every block that points at it, through the worker's pointer table.
 */
import {
  boolean,
  bytes,
  check,
  fieldsOf,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  refine,
  type Schema,
  text,
} from "@notorious/validation";
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";
import { ASSET_ID } from "./assets.ts";
import { MESSAGE_ID } from "./messages.ts";
import { ok, type ParseResult, refuse } from "./result.ts";
import * as described from "./schema.ts";

/**
 * The largest board history the worker reads: 256 MiB of Loro bytes, as for a board.
 */
export const MAX_SEARCH_BOARD_BYTES = 256 * 1024 * 1024;

/**
 * The most blocks one `search.blocks` sets, and the most it removes.
 */
export const MAX_SEARCH_BLOCKS = 10_000;

/**
 * The longest query the worker reads, as Find's field caps it.
 */
export const MAX_SEARCH_QUERY = 256;

/**
 * The most words of a query the index reads; words past it are dropped. `vault.search` refuses a
 * longer query by name rather than quietly searching for less than was asked.
 */
export const MAX_SEARCH_QUERY_WORDS = 16;

/**
 * The most results one query answers.
 */
export const MAX_SEARCH_HITS = 1_000;

/**
 * The most kinds one query narrows to.
 */
export const MAX_SEARCH_KINDS = 64;

/**
 * The longest block title or connector label the worker reads, as the board allows.
 */
export const MAX_SEARCH_TITLE = 500;

/**
 * The longest block text the worker reads, as the board allows.
 */
export const MAX_SEARCH_TEXT = 1_000_000;

/**
 * The longest kind name: a block kind, or `connector`.
 */
const MAX_KIND = 32;

const BOARD = text({ max: 26, pattern: BOARD_ID_PATTERN });
const ITEM = text({ max: 64, pattern: ITEM_ID_PATTERN });
/**
 * How a kind the index keeps is written: a block kind, camel cased as `textBlock` and `boardLink`
 * are, or `connector` (#823). Read as a pattern rather than the list of kinds, so a kind a newer
 * build adds is still an entry the index can keep and answer.
 */
export const SEARCH_KIND_PATTERN = /^[a-z][A-Za-z_]*$/;

/**
 * The most assets one block's search entry names: what the derived pointer table keeps.
 */
export const MAX_SEARCH_BLOCK_ASSETS = 64;

const KIND = text({ min: 1, max: MAX_KIND, pattern: SEARCH_KIND_PATTERN });
const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A block, or a connector, as the index takes it: what it is, and the words on it. `title` is a
 * frame's name or a connector's label; `text` is everything else a person reads on it.
 */
export const SEARCH_BLOCK = object({
  id: ITEM,
  kind: KIND,
  title: text({ max: MAX_SEARCH_TITLE }),
  text: text({ max: MAX_SEARCH_TEXT }),
  // The assets the block points at, for the derived pointer table (ADR-0435): never words.
  assets: optional(list(ASSET_ID, { max: MAX_SEARCH_BLOCK_ASSETS })),
});

/**
 * A block as the index takes it.
 */
export type SearchBlock = Infer<typeof SEARCH_BLOCK>;

/**
 * The longest folder path the worker is given.
 */
const MAX_FOLDER = 4_096;

/**
 * The most boards one `search.load` names.
 */
export const MAX_SEARCH_LOAD = 10_000;

/**
 * Give the worker the folder it saves each board's entries in (ADR-0154): this device's search
 * index folder in the app data folder, the one folder the worker may read and write. Without it
 * the worker keeps its index in memory only.
 */
export const SEARCH_START_REQUEST = object({
  type: literal("search.start"),
  id: MESSAGE_ID,
  folder: text({ min: 1, max: MAX_FOLDER }),
});

/**
 * Give the worker its folder.
 */
export type SearchStartRequest = Infer<typeof SEARCH_START_REQUEST>;

/**
 * How many bytes a vault's key is: 256 bits, as the sealing in `@notorious/storage` takes it.
 */
export const SEARCH_KEY_BYTES = 32;

/**
 * How a vault's saved entries are kept, for a vault the worker was told about: `plain` (the
 * vault's files are plain, so are its saved entries), `sealed` (its files are sealed, so every
 * file the worker writes for it is sealed and every file it reads is opened) or `off` (its files
 * are sealed and the worker has no key it can use, so nothing is saved for it and nothing is read
 * back: it answers from memory only).
 */
export const SEARCH_SEAL_STATES = ["plain", "sealed", "off"] as const;

/**
 * How a vault's saved entries are kept.
 */
export type SearchSealState = (typeof SEARCH_SEAL_STATES)[number];

/**
 * Tell the worker how `vault`'s saved entries are kept (#1485, ADR-0154 addendum). An `encrypted`
 * vault carries the 32 bytes of its key, the one in the operating system's key store, in this
 * message alone; the worker derives the key for device caches from it and keeps no copy of the
 * bytes. `encrypted` with no key (the key store failed) turns the vault's saved entries off. A
 * message for a plain vault carries no key. Sent before the vault's boards are loaded or read, and
 * again when a vault is converted while the worker runs; the worker saves a vault it was never
 * told about as plain, so the core always tells it.
 */
export const SEARCH_SEAL_REQUEST = refine(
  object({
    type: literal("search.seal"),
    id: MESSAGE_ID,
    vault: BOARD,
    encrypted: boolean(),
    key: nullable(bytes({ min: SEARCH_KEY_BYTES, max: SEARCH_KEY_BYTES })),
  }),
  (request) => request.encrypted || request.key === null,
  "a vault that is not encrypted has no key",
);

/**
 * Tell the worker how a vault's entries are kept.
 */
export type SearchSealRequest = Infer<typeof SEARCH_SEAL_REQUEST>;

/**
 * Load the entries saved for `boards` of `vault`, for each board the index does not hold yet
 * (ADR-0154), so they answer queries before their history is read.
 */
export const SEARCH_LOAD_REQUEST = object({
  type: literal("search.load"),
  id: MESSAGE_ID,
  vault: BOARD,
  boards: list(BOARD, { max: MAX_SEARCH_LOAD }),
});

/**
 * Load a vault's saved boards.
 */
export type SearchLoadRequest = Infer<typeof SEARCH_LOAD_REQUEST>;

/**
 * Save now every board whose entries changed since they were last saved, as before the app
 * closes.
 */
export const SEARCH_SAVE_REQUEST = object({
  type: literal("search.save"),
  id: MESSAGE_ID,
});

/**
 * Save every changed board now.
 */
export type SearchSaveRequest = Infer<typeof SEARCH_SAVE_REQUEST>;

/**
 * Read a board of `vault` from its history into the index. With `only` null, every block that
 * changed since the version the index last read is read again, or every block when it has read
 * none (ADR-0154); with a list, those blocks are read again too (set, or removed when the board
 * no longer has them). Every connector is read again each time (ADR-0149). A board whose tags
 * changed is read whole.
 */
export const SEARCH_BOARD_REQUEST = object({
  type: literal("search.board"),
  id: MESSAGE_ID,
  board: BOARD,
  vault: BOARD,
  state: bytes({ min: 1, max: MAX_SEARCH_BOARD_BYTES }),
  only: nullable(list(ITEM, { max: MAX_SEARCH_BLOCKS })),
});

/**
 * Read a board's whole history into the index.
 */
export type SearchBoardRequest = Infer<typeof SEARCH_BOARD_REQUEST>;

/**
 * Set the blocks a change made or changed, and remove the ones it removed, on one board.
 */
export const SEARCH_BLOCKS_REQUEST = object({
  type: literal("search.blocks"),
  id: MESSAGE_ID,
  board: BOARD,
  set: list(SEARCH_BLOCK, { max: MAX_SEARCH_BLOCKS }),
  removed: list(ITEM, { max: MAX_SEARCH_BLOCKS }),
});

/**
 * Set and remove one board's blocks.
 */
export type SearchBlocksRequest = Infer<typeof SEARCH_BLOCKS_REQUEST>;

/**
 * Forget every block of a board: as when its vault closes, its entries saved first when they
 * changed, or with `discard` as when it is removed, its saved entries removed too.
 */
export const SEARCH_FORGET_REQUEST = object({
  type: literal("search.forget"),
  id: MESSAGE_ID,
  board: BOARD,
  discard: boolean(),
});

/**
 * Forget every block of a board.
 */
export type SearchForgetRequest = Infer<typeof SEARCH_FORGET_REQUEST>;

/**
 * The blocks matching `query`, at most `limit`, only on `boards` and of `kinds` when given.
 */
export const SEARCH_QUERY_REQUEST = object({
  type: literal("search.query"),
  id: MESSAGE_ID,
  query: text({ max: MAX_SEARCH_QUERY }),
  limit: number({ min: 1, max: MAX_SEARCH_HITS, whole: true }),
  boards: nullable(list(BOARD, { max: 10_000 })),
  kinds: nullable(list(KIND, { max: MAX_SEARCH_KINDS })),
  /**
   * True to match each word as written only: no longer forms of the word being typed, no near
   * spellings. The core asks this for the reserved word a board link's target is indexed behind
   * (#1745), which is no word a person types. Left out, a query reads as a person typed it.
   */
  exact: optional(boolean()),
});

/**
 * The blocks matching a query.
 */
export type SearchQueryRequest = Infer<typeof SEARCH_QUERY_REQUEST>;

/**
 * Ask how much memory the worker's index holds, as the benchmark that holds the worker to
 * `search.memory.100k` does (ADR-0145 addendum). It reads nothing from the index and changes
 * nothing.
 */
export const SEARCH_MEASURE_REQUEST = object({
  type: literal("search.measure"),
  id: MESSAGE_ID,
});

/**
 * Measure the worker's memory.
 */
export type SearchMeasureRequest = Infer<typeof SEARCH_MEASURE_REQUEST>;

/**
 * Ask which blocks point at an asset, from the derived pointer table the index keeps (ADR-0435).
 * It reads only the table and changes nothing.
 */
export const SEARCH_PLACES_REQUEST = object({
  type: literal("search.places"),
  id: MESSAGE_ID,
  asset: ASSET_ID,
});

/**
 * Ask which blocks point at an asset.
 */
export type SearchPlacesRequest = Infer<typeof SEARCH_PLACES_REQUEST>;

/**
 * The most blocks one `search.describe` reads, as many as a page of results shows.
 */
export const MAX_SEARCH_DESCRIBED = 20;

/**
 * The most characters of one block the worker reads for a description: the part a snippet is cut
 * from, so a block of a million characters costs no more than one of fifty thousand.
 */
export const MAX_SEARCH_DESCRIBED_TEXT = 50_000;

/**
 * Ask for the words of some blocks of one board, read from the board's history as the index reads
 * them, so a result can show where its words are (a title and the text a snippet is cut from).
 * It reads the history it is given and changes nothing in the index.
 */
export const SEARCH_DESCRIBE_REQUEST = object({
  type: literal("search.describe"),
  id: MESSAGE_ID,
  board: BOARD,
  /**
   * The board's history. Left out to ask for the blocks the worker still holds the words of
   * (ADR-0501): the answer names the blocks it could not give in `missing`, and the caller then
   * asks again with the history for those.
   */
  state: optional(bytes({ min: 1, max: MAX_SEARCH_BOARD_BYTES })),
  blocks: list(ITEM, { min: 1, max: MAX_SEARCH_DESCRIBED }),
});

/**
 * Ask for the words of some blocks of a board.
 */
export type SearchDescribeRequest = Infer<typeof SEARCH_DESCRIBE_REQUEST>;

/**
 * The most places one answer names.
 */
export const MAX_ASSET_PLACES = 10_000;

/**
 * The most entries one `search.content` sets, and the most it removes.
 */
export const MAX_SEARCH_CONTENT_ENTRIES = 10_000;

/**
 * The most characters of entries search keeps for one asset (ADR-0414 §8), as the core caps a
 * content document's search text; entries past it are not kept.
 */
export const MAX_SEARCH_CONTENT_TEXT = 1_000_000;

/**
 * The most assets one `search.contentStale` asks about.
 */
export const MAX_SEARCH_STALE = 10_000;

/**
 * The most blocks one pointed match lists: a dataset shown on more boards lists the first.
 */
export const MAX_POINTED_BLOCKS = 100;

/**
 * What an asset's entries were read at, as the vault names it without opening the document: a
 * hash of a content document's chunk names, or a file's blob name.
 */
const CONTENT_VERSION = text({ min: 1, max: 256, pattern: /^[A-Za-z0-9._:-]+$/ });

/**
 * One entry of a content document or a file: a dataset's row under its id, say.
 */
export const SEARCH_ENTRY = object({
  key: ITEM,
  text: text({ max: MAX_SEARCH_TEXT }),
});

/**
 * One entry as search takes it.
 */
export type SearchEntryView = Infer<typeof SEARCH_ENTRY>;

/**
 * Set the entries of one asset of `vault`, read at `version`, and remove the ones `removed`
 * names: a content document's rows from its actor's change stream, or a text file's pages. With
 * `replace`, every entry the worker held for the asset goes first, so a document read whole in
 * several messages sends `replace` on the first only.
 */
export const SEARCH_CONTENT_REQUEST = object({
  type: literal("search.content"),
  id: MESSAGE_ID,
  vault: BOARD,
  asset: ASSET_ID,
  version: CONTENT_VERSION,
  replace: boolean(),
  set: list(SEARCH_ENTRY, { max: MAX_SEARCH_CONTENT_ENTRIES }),
  removed: list(ITEM, { max: MAX_SEARCH_CONTENT_ENTRIES }),
});

/**
 * Set and remove an asset's entries.
 */
export type SearchContentRequest = Infer<typeof SEARCH_CONTENT_REQUEST>;

/**
 * Forget every entry of an asset, and what was saved for it: a trashed or erased asset.
 */
export const SEARCH_CONTENT_FORGET_REQUEST = object({
  type: literal("search.contentForget"),
  id: MESSAGE_ID,
  vault: BOARD,
  asset: ASSET_ID,
});

/**
 * Forget an asset's entries.
 */
export type SearchContentForgetRequest = Infer<typeof SEARCH_CONTENT_FORGET_REQUEST>;

/**
 * Ask which of `assets` need reading again: those the worker holds no entries for, or holds at
 * another version. Answered from the versions saved beside the entries, never from the entries.
 */
export const SEARCH_CONTENT_STALE_REQUEST = object({
  type: literal("search.contentStale"),
  id: MESSAGE_ID,
  vault: BOARD,
  assets: list(object({ asset: ASSET_ID, version: CONTENT_VERSION }), { max: MAX_SEARCH_STALE }),
});

/**
 * Ask which assets need reading again.
 */
export type SearchContentStaleRequest = Infer<typeof SEARCH_CONTENT_STALE_REQUEST>;

/**
 * Every request the search worker takes besides a ping.
 */
export type SearchRequest =
  | SearchStartRequest
  | SearchSealRequest
  | SearchLoadRequest
  | SearchSaveRequest
  | SearchBoardRequest
  | SearchBlocksRequest
  | SearchForgetRequest
  | SearchQueryRequest
  | SearchMeasureRequest
  | SearchPlacesRequest
  | SearchDescribeRequest
  | SearchContentRequest
  | SearchContentForgetRequest
  | SearchContentStaleRequest;

/**
 * How many blocks the index holds for a board after a `search.board`, `search.blocks` or
 * `search.forget`.
 */
export const SEARCH_INDEXED_REPLY = object({
  type: literal("search.indexed"),
  id: MESSAGE_ID,
  board: BOARD,
  blocks: COUNT,
});

/**
 * How many blocks the index holds for a board.
 */
export type SearchIndexedReply = Infer<typeof SEARCH_INDEXED_REPLY>;

/**
 * The worker has its folder.
 */
export const SEARCH_STARTED_REPLY = object({
  type: literal("search.started"),
  id: MESSAGE_ID,
});

/**
 * The worker has its folder.
 */
export type SearchStartedReply = Infer<typeof SEARCH_STARTED_REPLY>;

/**
 * How the worker now keeps a vault's saved entries (`state`), which is `off` when it was given no
 * key or one it cannot use. The reply never holds the key.
 */
export const SEARCH_SEALED_REPLY = object({
  type: literal("search.sealed"),
  id: MESSAGE_ID,
  vault: BOARD,
  state: oneOf(SEARCH_SEAL_STATES),
});

/**
 * How a vault's saved entries are kept.
 */
export type SearchSealedReply = Infer<typeof SEARCH_SEALED_REPLY>;

/**
 * The boards a `search.load` found saved entries for and now holds.
 */
export const SEARCH_LOADED_REPLY = object({
  type: literal("search.loaded"),
  id: MESSAGE_ID,
  boards: list(BOARD, { max: MAX_SEARCH_LOAD }),
});

/**
 * The boards a load found saved.
 */
export type SearchLoadedReply = Infer<typeof SEARCH_LOADED_REPLY>;

/**
 * How many boards a `search.save` wrote.
 */
export const SEARCH_SAVED_REPLY = object({
  type: literal("search.saved"),
  id: MESSAGE_ID,
  boards: COUNT,
});

/**
 * How many boards a save wrote.
 */
export type SearchSavedReply = Infer<typeof SEARCH_SAVED_REPLY>;

/**
 * One block a query found, with its score: higher is a better match.
 */
export const SEARCH_HIT = object({
  id: ITEM,
  board: BOARD,
  kind: KIND,
  score: number({ min: 0, max: Number.MAX_VALUE }),
});

/**
 * One block a query found.
 */
export type SearchHitView = Infer<typeof SEARCH_HIT>;

/**
 * One match in an asset's entry, with every block in the query's boards that points at the asset
 * (ADR-0404 §3): found once, listed under each block that shows it.
 */
export const SEARCH_POINTED_HIT = object({
  asset: ASSET_ID,
  entry: ITEM,
  score: number({ min: 0, max: Number.MAX_VALUE }),
  blocks: list(object({ board: BOARD, id: ITEM, kind: KIND }), {
    min: 1,
    max: MAX_POINTED_BLOCKS,
  }),
});

/**
 * One pointed match.
 */
export type SearchPointedHit = Infer<typeof SEARCH_POINTED_HIT>;

/**
 * What the page sends a `search.describe` (ADR-0478): the hits it shows (a board and a block id
 * each, at most one page of them) and the words its query answered, which the snippets are cut
 * around.
 */
export const SEARCH_DESCRIBE_PARAMS = described.object({
  hits: list(object({ board: BOARD, id: ITEM }), { min: 1, max: MAX_SEARCH_DESCRIBED }),
  words: list(text({ max: 64 }), { max: MAX_SEARCH_QUERY_WORDS * 64 }),
});

/**
 * What `search.describe` answers through the Core API (ADR-0478): for each block asked for that
 * the vault on screen still holds, its board, its id, its title (one line, at most 120 characters)
 * and a snippet cut around the words matched (one line, at most 160 characters). The text is data
 * from a vault: the page draws it as text.
 */
export const SEARCH_DESCRIBED = described.object({
  hits: list(
    object({
      board: BOARD,
      id: ITEM,
      title: text({ max: 120 }),
      snippet: text({ max: 160 }),
    }),
    { max: MAX_SEARCH_DESCRIBED },
  ),
});

/**
 * What `search.describe` answers.
 */
export type SearchDescribed = Infer<typeof SEARCH_DESCRIBED>;

/**
 * The fields of a query's answer, which the worker and the Core API share.
 */
const ANSWER_FIELDS = {
  total: COUNT,
  hits: list(SEARCH_HIT, { max: MAX_SEARCH_HITS }),
  words: list(text({ max: 64 }), { max: 1_024 }),
};

/**
 * What a query found: how many blocks match, the best of them, and the index's words it read,
 * so the blocks shown can mark them.
 */
export const SEARCH_ANSWER_REPLY = object({
  type: literal("search.answer"),
  id: MESSAGE_ID,
  ...ANSWER_FIELDS,
  pointedTotal: COUNT,
  pointed: list(SEARCH_POINTED_HIT, { max: MAX_SEARCH_HITS }),
});

/**
 * What a query found.
 */
export type SearchAnswerReply = Infer<typeof SEARCH_ANSWER_REPLY>;

/**
 * What the Core API's `search.query` answers (ADR-0149): the worker's answer, and how many boards
 * of the vault it holds nothing for yet, neither loaded from disk nor read (ADR-0154), so a page
 * can say the results may grow. `savedIndexOff` is true when an encrypted vault among the boards
 * asked for has its saved index turned off, because its key could not be used (#1485): search
 * still answers, from memory, and is built again at each start.
 */
export const SEARCH_RESULTS = described.object({
  ...ANSWER_FIELDS,
  reading: COUNT,
  savedIndexOff: described.boolean("An encrypted vault's saved index is off"),
});

/**
 * What the Core API's `search.query` answers.
 */
export type SearchResults = Infer<typeof SEARCH_RESULTS>;

/**
 * A kind a query may narrow to: a block kind, or `connector`.
 */
export const SEARCH_KIND = KIND;

/**
 * The memory the worker holds: its JavaScript heap (`heapBytes`) and the buffers outside it
 * (`externalBytes`: typed arrays, WebAssembly memory), read after the garbage collector ran when
 * the runtime lets the worker run it (`collected` says whether it did, since a read without it
 * counts garbage still waiting to go), and how many blocks the index holds.
 */
export const SEARCH_MEASURED_REPLY = object({
  type: literal("search.measured"),
  id: MESSAGE_ID,
  heapBytes: COUNT,
  externalBytes: COUNT,
  collected: boolean(),
  blocks: COUNT,
});

/**
 * The worker's memory.
 */
export type SearchMeasuredReply = Infer<typeof SEARCH_MEASURED_REPLY>;

/**
 * The blocks that point at an asset, by board, as far as the index has read: candidates a reader
 * checks against the board before it acts.
 */
export const SEARCH_PLACES_REPLY = object({
  type: literal("search.places.answer"),
  id: MESSAGE_ID,
  places: list(object({ board: BOARD, block: ITEM }), { max: MAX_ASSET_PLACES }),
});

/**
 * The blocks that point at an asset.
 */
export type SearchPlacesReply = Infer<typeof SEARCH_PLACES_REPLY>;

/**
 * What a `search.describe` read: for each block the board still holds, its title and the start of
 * its text (at most `MAX_SEARCH_DESCRIBED_TEXT` characters), or a connector's labels. A block the
 * board no longer holds is left out. The text is data from a vault: whoever shows it draws it as
 * text.
 */
export const SEARCH_DESCRIBE_REPLY = object({
  type: literal("search.describe.answer"),
  id: MESSAGE_ID,
  blocks: list(
    object({
      id: ITEM,
      title: text({ max: MAX_SEARCH_TITLE }),
      text: text({ max: MAX_SEARCH_DESCRIBED_TEXT }),
    }),
    { max: MAX_SEARCH_DESCRIBED },
  ),
  /**
   * How long the worker took, in milliseconds: to read the history in (`import`) and to read the
   * blocks asked for from it (`read`). A measure for the benchmark's split of a describe, left out
   * by a worker that does not take it (#1532, ADR-0501).
   */
  /**
   * The blocks asked for that the worker could not answer without the history: for a request with
   * no `state`, those it holds no current words of; left out for a request with one (ADR-0501).
   */
  missing: optional(list(ITEM, { max: MAX_SEARCH_DESCRIBED })),
  workerMs: optional(object({
    import: number({ min: 0, max: 3_600_000 }),
    read: number({ min: 0, max: 3_600_000 }),
  })),
});

/**
 * The words of the blocks a `search.describe` asked for.
 */
export type SearchDescribeReply = Infer<typeof SEARCH_DESCRIBE_REPLY>;

/**
 * How many entries the worker holds for an asset after a `search.content` or a
 * `search.contentForget`.
 */
export const SEARCH_CONTENT_INDEXED_REPLY = object({
  type: literal("search.contentIndexed"),
  id: MESSAGE_ID,
  asset: ASSET_ID,
  entries: COUNT,
});

/**
 * How many entries the worker holds for an asset.
 */
export type SearchContentIndexedReply = Infer<typeof SEARCH_CONTENT_INDEXED_REPLY>;

/**
 * The assets a `search.contentStale` named that need reading again.
 */
export const SEARCH_STALE_REPLY = object({
  type: literal("search.stale"),
  id: MESSAGE_ID,
  assets: list(ASSET_ID, { max: MAX_SEARCH_STALE }),
});

/**
 * The assets that need reading again.
 */
export type SearchStaleReply = Infer<typeof SEARCH_STALE_REPLY>;

/**
 * Every reply the search worker sends besides a pong or an error.
 */
export type SearchReply =
  | SearchStartedReply
  | SearchSealedReply
  | SearchLoadedReply
  | SearchSavedReply
  | SearchIndexedReply
  | SearchAnswerReply
  | SearchMeasuredReply
  | SearchPlacesReply
  | SearchDescribeReply
  | SearchContentIndexedReply
  | SearchStaleReply;

/**
 * The schema for each request type. A `Map`, so a type named after an inherited property finds
 * nothing.
 */
const REQUESTS: ReadonlyMap<string, Schema<SearchRequest>> = new Map<
  string,
  Schema<SearchRequest>
>([
  ["search.start", SEARCH_START_REQUEST],
  ["search.seal", SEARCH_SEAL_REQUEST],
  ["search.load", SEARCH_LOAD_REQUEST],
  ["search.save", SEARCH_SAVE_REQUEST],
  ["search.board", SEARCH_BOARD_REQUEST],
  ["search.blocks", SEARCH_BLOCKS_REQUEST],
  ["search.forget", SEARCH_FORGET_REQUEST],
  ["search.query", SEARCH_QUERY_REQUEST],
  ["search.measure", SEARCH_MEASURE_REQUEST],
  ["search.places", SEARCH_PLACES_REQUEST],
  ["search.describe", SEARCH_DESCRIBE_REQUEST],
  ["search.content", SEARCH_CONTENT_REQUEST],
  ["search.contentForget", SEARCH_CONTENT_FORGET_REQUEST],
  ["search.contentStale", SEARCH_CONTENT_STALE_REQUEST],
]);

/**
 * The schema for each reply type.
 */
const REPLIES: ReadonlyMap<string, Schema<SearchReply>> = new Map<string, Schema<SearchReply>>([
  ["search.started", SEARCH_STARTED_REPLY],
  ["search.sealed", SEARCH_SEALED_REPLY],
  ["search.loaded", SEARCH_LOADED_REPLY],
  ["search.saved", SEARCH_SAVED_REPLY],
  ["search.indexed", SEARCH_INDEXED_REPLY],
  ["search.answer", SEARCH_ANSWER_REPLY],
  ["search.measured", SEARCH_MEASURED_REPLY],
  ["search.places.answer", SEARCH_PLACES_REPLY],
  ["search.describe.answer", SEARCH_DESCRIBE_REPLY],
  ["search.contentIndexed", SEARCH_CONTENT_INDEXED_REPLY],
  ["search.stale", SEARCH_STALE_REPLY],
]);

const TYPE_FIELD = fieldsOf({ type: text({ max: 100_000 }) });

/**
 * The `type` of an untrusted message, read without trusting anything else in it.
 */
function readType(value: unknown): string | undefined {
  const read = check(TYPE_FIELD, value);
  return read.ok ? read.value.type : undefined;
}

/**
 * Reads `value` with the schema `schemas` holds for its type, refusing a type it does not hold
 * as unknown and any other problem as an invalid message naming the field at fault.
 */
function readTyped<Message>(
  schemas: ReadonlyMap<string, Schema<Message>>,
  value: unknown,
  kind: string,
): ParseResult<Message> {
  const type = readType(value);
  if (type === undefined) return refuse("invalid_message", `a ${kind} needs a text type`);
  const schema = schemas.get(type);
  if (schema === undefined) {
    return refuse("unknown_type", `unknown ${kind} type ${JSON.stringify(type.slice(0, 64))}`);
  }
  const read = check(schema, value, type);
  return read.ok
    ? ok(read.value)
    : refuse("invalid_message", `${read.problem.path}: ${read.problem.message}`);
}

/**
 * True when an untrusted message names one of the search worker's own request types, so the
 * worker can tell its messages from the core's pings before reading them.
 */
export function isSearchRequestType(value: unknown): boolean {
  const type = readType(value);
  return type !== undefined && type.startsWith("search.");
}

/**
 * Reads an untrusted request to the search worker.
 */
export function parseSearchRequest(value: unknown): ParseResult<SearchRequest> {
  return readTyped(REQUESTS, value, "request");
}

/**
 * Reads an untrusted reply from the search worker. Pongs and error replies are read by the
 * worker channel, not here.
 */
export function parseSearchReply(value: unknown): ParseResult<SearchReply> {
  return readTyped(REPLIES, value, "reply");
}
