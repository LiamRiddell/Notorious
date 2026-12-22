/**
 * @module
 * An open dot vote as one writer sees it (#1010, ADR-0243). The board's actor sends each writer its
 * own view: who started the vote, what can be voted on, how many dots each person has, the dots
 * this writer has placed and how many are left, and how many people have placed all of theirs.
 * Nobody is sent another person's dots; the counts reach the board only when the vote ends.
 *
 * ```mermaid
 * flowchart LR
 *   START["board.vote.start"] --> ACTOR["The board's actor holds the dots"]
 *   PLACE["board.vote.place / take"] --> ACTOR
 *   ACTOR -->|"votes: only your own dots"| EACH["Each writer"]
 *   END["board.vote.end"] --> ACTOR
 *   ACTOR -->|"one change: a votes count on each block"| BOARD["The board and its history"]
 * ```
 */
import {
  boolean,
  type InferReadonly,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  text,
} from "@notorious/validation";
import { BLOCK_KINDS, ITEM_ID_PATTERN, MAX_NAME, WRITER_KINDS } from "./collaboration.ts";

/**
 * The most dots one person can be given in a vote.
 */
export const MAX_DOTS = 20;

/**
 * The most dots one person can place on a single block.
 */
export const MAX_DOTS_PER_BLOCK = MAX_DOTS;

/**
 * Where a vote runs: the whole board, or the frame whose id is named (the frame and what it holds).
 */
export const VOTE_SCOPE = text({ max: 64, pattern: ITEM_ID_PATTERN });

/**
 * How a vote is told to a writer: a view of one vote, or null when none is open.
 */
export const VOTE_STATE = object({
  /**
   * Who started the vote, the facilitator.
   */
  by: object({ kind: oneOf(WRITER_KINDS), name: text({ max: MAX_NAME }) }),
  /**
   * Whether this writer is the facilitator, who can end the vote.
   */
  facilitator: boolean(),
  /**
   * `board`, or the id of the frame the vote is held in.
   */
  scope: VOTE_SCOPE,
  /**
   * The kinds of block that take dots.
   */
  kinds: list(oneOf(BLOCK_KINDS), { max: BLOCK_KINDS.length, unique: true }),
  /**
   * How many dots each person has.
   */
  dots: number({ min: 1, max: MAX_DOTS, whole: true }),
  /**
   * The dots this writer has placed: the block and how many.
   */
  mine: list(
    object({
      block: text({ max: 64, pattern: ITEM_ID_PATTERN }),
      count: number({ min: 1, max: MAX_DOTS, whole: true }),
    }),
    { max: 10_000 },
  ),
  /**
   * How many people have taken part and how many of those have placed every dot.
   */
  voters: number({ min: 0, max: 10_000, whole: true }),
  done: number({ min: 0, max: 10_000, whole: true }),
});

/**
 * An open vote as one writer sees it.
 */
export type VoteState = InferReadonly<typeof VOTE_STATE>;

/**
 * The state of the board's vote for one writer, sent when it changes and when the writer
 * subscribes: the vote, or null when none is open.
 */
export const VOTES_MESSAGE = object({
  type: literal("votes"),
  board: text({ max: 64 }),
  vote: nullable(VOTE_STATE),
});

/**
 * A `votes` message.
 */
export type VotesMessage = InferReadonly<typeof VOTES_MESSAGE>;
