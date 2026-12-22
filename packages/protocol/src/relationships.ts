/**
 * @module
 *
 * The relationship read of the collaboration protocol (#1274, ADR-0320): a `read` that carries a
 * `relationships` query is answered with a `relationships` section beside its blocks, Mermaid
 * flowchart text of the part of the board the query names and a map from each alias in it to its
 * block or connector id. The board actor writes it from the board's relationship index, kept as
 * the board changes (#1270), so a read costs what it answers rather than the whole board.
 *
 * ```mermaid
 * sequenceDiagram
 *   Agent->>Server: read (blocks, relationships: focus, depth, detail, ids, budget, since)
 *   Server->>Server: the relationship index, caught up with the last change
 *   Server-->>Agent: blocks (relationships: version, text, ids, folded, omitted, missing)
 * ```
 */
import {
  boolean,
  dictionary,
  type Infer,
  type InferReadonly,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";
import { ITEM_ID_PATTERN, MAX_LOCK_BLOCKS, MAX_READ_BLOCKS } from "./collaboration.ts";

/**
 * How much the text says: `topology` (aliases, kinds and connectors), `labels` (adds titles and
 * connector labels) or `geometry` (adds a `%%` line with each block's place and size).
 */
export const RELATIONSHIP_DETAILS = Object.freeze(["topology", "labels", "geometry"] as const);

/**
 * Which ids the answer maps: those of the `focus` blocks and the connectors between them,
 * `all` that the text names, or `none`.
 */
export const RELATIONSHIP_ID_CHOICES = Object.freeze(["focus", "all", "none"] as const);

/**
 * Which way connectors are followed from the focus, as `board.flow.read` follows them.
 */
export const RELATIONSHIP_DIRECTIONS = Object.freeze(["in", "out", "both"] as const);

/**
 * The tokens an answer's text may take unless the reader says otherwise.
 */
export const DEFAULT_RELATIONSHIP_BUDGET = 8_000;

/**
 * The most tokens a reader may give an answer's text.
 */
export const MAX_RELATIONSHIP_BUDGET = 100_000;

/**
 * The fewest tokens a reader may give an answer's text: enough for its header and a few blocks.
 */
export const MIN_RELATIONSHIP_BUDGET = 100;

/**
 * The longest text an answer carries, in characters: the largest budget at well over the
 * characters a token takes.
 */
export const MAX_RELATIONSHIP_TEXT = 1_000_000;

/**
 * An alias in the text: a letter, then letters and digits.
 */
const ALIAS_PATTERN = /^[a-z][a-z0-9]{0,11}$/;

/**
 * A block or connector id.
 */
const ITEM = text({ max: 64, pattern: ITEM_ID_PATTERN });

/**
 * A board version: how many changes the board's history holds.
 */
const VERSION = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * What part of the board a relationship read answers, and how.
 */
export const RELATIONSHIP_QUERY = object({
  /**
   * The blocks to start from, or null for the whole board. A frame or group in the focus brings
   * everything it holds.
   */
  focus: nullable(list(ITEM, { max: MAX_LOCK_BLOCKS, unique: true })),
  /**
   * How many connectors out from the focus.
   */
  depth: number({ min: 0, max: MAX_READ_BLOCKS, whole: true }),
  direction: oneOf(RELATIONSHIP_DIRECTIONS),
  detail: oneOf(RELATIONSHIP_DETAILS),
  ids: oneOf(RELATIONSHIP_ID_CHOICES),
  /**
   * The most tokens the text may take, estimated from its characters.
   */
  budget: number({ min: MIN_RELATIONSHIP_BUDGET, max: MAX_RELATIONSHIP_BUDGET, whole: true }),
  /**
   * A board version an earlier answer named: only what changed after it is answered.
   */
  since: optional(VERSION),
});

/**
 * What part of the board a relationship read answers.
 */
export type RelationshipQuery = InferReadonly<typeof RELATIONSHIP_QUERY>;

/**
 * A relationship query as a `read` message carries it, built by a command.
 */
export type RelationshipRequest = Infer<typeof RELATIONSHIP_QUERY>;

/**
 * A frame or group folded into one node to keep the text inside its budget.
 */
const FOLDED_FRAME = object({
  alias: text({ max: 12, pattern: ALIAS_PATTERN }),
  id: ITEM,
  /**
   * Its label: at most 120 characters, each of which may take two code units.
   */
  title: text({ max: 240 }),
  /**
   * How many of the blocks the read answers it holds.
   */
  blocks: number({ min: 0, max: MAX_READ_BLOCKS, whole: true }),
});

/**
 * A frame or group folded into one node.
 */
export type FoldedFrame = InferReadonly<typeof FOLDED_FRAME>;

/**
 * The fields of the answer to a relationship read, for the schemas that extend it.
 */
export const RELATIONSHIP_SECTION_FIELDS = {
  /**
   * The board version the text was written at, which a later `since` names.
   */
  version: VERSION,
  text: text({ max: MAX_RELATIONSHIP_TEXT }),
  /**
   * Each alias the answer maps, to its block or connector id.
   */
  ids: dictionary(ITEM, { max: MAX_READ_BLOCKS, names: ALIAS_PATTERN }),
  folded: list(FOLDED_FRAME, { max: MAX_READ_BLOCKS }),
  /**
   * How many blocks were left out to keep the text inside its budget, after every frame that
   * could fold had folded.
   */
  omitted: number({ min: 0, max: MAX_READ_BLOCKS, whole: true }),
  /**
   * The focus blocks the board does not hold.
   */
  missing: list(ITEM, { max: MAX_LOCK_BLOCKS }),
  /**
   * True when a `since` read was answered whole: the index cannot tell what changed after that
   * version (built or caught up after it, or a version it never reached).
   */
  whole: optional(boolean()),
};

/**
 * The answer to a relationship read.
 */
export const RELATIONSHIP_SECTION = object(RELATIONSHIP_SECTION_FIELDS);

/**
 * The answer to a relationship read.
 */
export type RelationshipSection = InferReadonly<typeof RELATIONSHIP_SECTION>;
