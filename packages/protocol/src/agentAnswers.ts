/**
 * @module
 * What the first five reads answer an agent (ADR-0413, #1770's follow-up #1771): the schemas of
 * `board.block.read`, `board.graph.read`, `board.find`, `vault.search` and `board.comment.list`,
 * as the tool's structured content and as the value a Code Mode script gets back. Each command
 * carries its schema as `output`, so the generated declarations type its answer instead of
 * `unknown` and the gateway gives it to the tools as `outputSchema`.
 *
 * Each is built from the schema of what it is made from: a read's blocks from the server's block
 * view, with the link fields `board.block.read` adds; a thread from the comment thread; the
 * relationships from their section. Every answer read from a board carries the board's change
 * number it was read at, `seq`, as the gateway answers it.
 */
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN, MAX_READ_BLOCKS } from "./collaboration.ts";
import { COMMENT_THREAD } from "./boardComment.ts";
import { RELATIONSHIP_SECTION, RELATIONSHIP_SECTION_FIELDS } from "./relationships.ts";
import { BLOCK_VIEW_FIELDS, CONNECTOR_VIEW } from "./serverMessages.ts";
import { boolean, list, nullable, number, object, oneOf, optional, text } from "./schema.ts";

/**
 * The most threads `board.comment.list` answers.
 */
export const MAX_LISTED_THREADS = 1_000;

/**
 * The most hits `vault.search` answers: its `limit`'s most (MAX_VAULT_SEARCH_LIMIT in
 * `@notorious/commands`, which a test holds this to).
 */
export const MAX_VAULT_SEARCH_ANSWER_HITS = 100;

/**
 * A count that fits a number exactly.
 */
const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * The board's change number an answer was read at, which every answer read from a board carries.
 */
const SEQ = number({
  min: 0,
  max: Number.MAX_SAFE_INTEGER,
  whole: true,
  description: "The board's change number the answer was read at",
});

/**
 * How a board link's target reads from the vault (ADR-0072): `ok`, `deleted` (in Recently
 * deleted), `missing`, `self` (the board it is on) or `hidden` (outside the boards the agent may
 * use).
 */
export const LINK_TARGET_STATES = ["ok", "deleted", "missing", "self", "hidden"] as const;

/**
 * A block as `board.block.read` answers it: the server's block, and for a board link where its
 * target is and whether the agent may open it.
 */
export const READ_BLOCK = object({
  ...BLOCK_VIEW_FIELDS,
  targetName: optional(text({ max: 200, description: "The linked board's name" })),
  targetProject: optional(nullable(text({ max: 32, description: "The linked board's project" }))),
  targetState: optional(oneOf(LINK_TARGET_STATES, "Whether the linked board can be opened")),
});

/**
 * What `board.block.read` answers: the blocks and connectors read, the board's comment threads
 * for a whole-board read, and the relationships of the blocks read.
 */
export const BLOCK_READ_ANSWER = object({
  seq: SEQ,
  blocks: list(READ_BLOCK, { max: MAX_READ_BLOCKS }),
  connectors: list(CONNECTOR_VIEW, { max: MAX_READ_BLOCKS }),
  comments: optional(list(COMMENT_THREAD, { max: MAX_LISTED_THREADS * 20 })),
  relationships: optional(RELATIONSHIP_SECTION),
});

/**
 * What `board.graph.read` answers: the relationships section, read at `seq`.
 */
export const GRAPH_READ_ANSWER = object({ seq: SEQ, ...RELATIONSHIP_SECTION_FIELDS });

/**
 * One match `board.find` answers: the block or connector, its kind, and whether a hidden frame
 * holds it.
 */
export const FIND_MATCH = object({
  id: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  kind: text({ min: 1, max: 32, description: "The block's kind, or `connector`" }),
  inHiddenFrame: boolean("Whether a frame that hides its contents holds it"),
});

/**
 * What `board.find` answers: the ids in reading order, how many matched in all, whether the
 * index was still reading the board, and each match.
 */
export const FIND_ANSWER = object({
  seq: SEQ,
  ids: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), { max: MAX_READ_BLOCKS }),
  total: COUNT,
  indexing: boolean("Whether the index was still reading the board"),
  matches: list(FIND_MATCH, { max: MAX_READ_BLOCKS }),
});

/**
 * One hit `vault.search` answers: the board and its name, the block, its kind and title, the
 * words around the match and how well it matched.
 */
export const VAULT_SEARCH_HIT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  boardName: text({ max: 200 }),
  block: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  kind: text({ min: 1, max: 32 }),
  title: text({ max: 1_000 }),
  snippet: text({ max: 2_000 }),
  score: number({ min: 0, max: Number.MAX_VALUE }),
});

/**
 * The most blocks one pointed match lists: as many as the search worker names.
 */
export const MAX_POINTING_BLOCKS = 100;

/**
 * One block that shows a pointed match: its board and the board's name, the block, its kind and
 * its title.
 */
export const VAULT_SEARCH_POINTING_BLOCK = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  boardName: text({ max: 200 }),
  block: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  kind: text({ min: 1, max: 32 }),
  title: text({ max: 1_000 }),
});

/**
 * One match inside a content document (#1675): its asset, the entry it was found in (a dataset's
 * row id), how well it matched, and the blocks the agent may read that show it.
 */
export const VAULT_SEARCH_POINTED = object({
  asset: text({ min: 26, max: 26, pattern: BOARD_ID_PATTERN }),
  entry: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  score: number({ min: 0, max: Number.MAX_VALUE }),
  blocks: list(VAULT_SEARCH_POINTING_BLOCK, { min: 1, max: MAX_POINTING_BLOCKS }),
});

/**
 * What `vault.search` answers: the hits, how many matched in all, how many boards the index had
 * not read yet, how many boards holding hits could not be read now, and the matches inside content
 * documents, each once with the blocks that show it, and how many there were in all.
 */
export const VAULT_SEARCH_ANSWER = object({
  total: COUNT,
  reading: COUNT,
  hits: list(VAULT_SEARCH_HIT, { max: MAX_VAULT_SEARCH_ANSWER_HITS }),
  unreadBoards: optional(COUNT),
  pointedTotal: optional(COUNT),
  pointed: optional(list(VAULT_SEARCH_POINTED, { max: MAX_VAULT_SEARCH_ANSWER_HITS })),
});

/**
 * What `board.comment.list` answers: the threads that match, oldest first, at most
 * MAX_LISTED_THREADS, and how many matched in all.
 */
export const COMMENT_LIST_ANSWER = object({
  seq: SEQ,
  threads: list(COMMENT_THREAD, { max: MAX_LISTED_THREADS }),
  total: COUNT,
});
