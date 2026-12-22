/**
 * @module
 * One step of a dot vote as the page asks the core for it (#1010, ADR-0243): the Core API's
 * `board.vote` parameters. Each step is the registered command `board.vote.<step>`.
 */
import { type InferReadonly } from "@notorious/validation";
import { BLOCK_KINDS, BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";
import { list, nullable, number, object, oneOf, optional, text } from "./schema.ts";
import { MAX_DOTS, VOTE_STATE } from "./voteState.ts";

/**
 * The steps of a vote a person can take from the page, each the command `board.vote.<step>`.
 */
export const VOTE_ACTIONS = ["start", "place", "take", "end", "cancel"] as const;

/**
 * One step of a vote a person takes from the page: the step, and what it needs. `start` takes
 * `dots`, `scope` and `kinds`; `place` and `take` take `block`; `end` and `cancel` take nothing.
 */
export const VOTE_STEP = object({
  board: text({ max: 64, pattern: BOARD_ID_PATTERN }),
  action: oneOf(VOTE_ACTIONS),
  dots: optional(number({ min: 1, max: MAX_DOTS, whole: true })),
  scope: optional(text({ max: 64, pattern: ITEM_ID_PATTERN })),
  kinds: optional(list(oneOf(BLOCK_KINDS), { max: BLOCK_KINDS.length, unique: true })),
  block: optional(text({ max: 64, pattern: ITEM_ID_PATTERN })),
});

/**
 * A step of a vote.
 */
export type VoteStep = InferReadonly<typeof VOTE_STEP>;

/**
 * The `board.votes` event: the board's open dot vote as this person sees it, or null for none.
 */
export const BOARD_VOTES = object({
  board: text({ max: 64, pattern: BOARD_ID_PATTERN }),
  vote: nullable(VOTE_STATE),
});
