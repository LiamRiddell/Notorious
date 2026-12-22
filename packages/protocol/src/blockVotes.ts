/**
 * @module
 * The dots a block received in a dot vote (#1010, ADR-0243). The collaboration server writes the
 * count when a vote ends and clears it when the next one starts, so no edit, command or tool
 * carries a `votes` field to set: it is only read back, in every block a read returns.
 */
import { number } from "@notorious/validation";

/**
 * The most dots one block can hold: 20 dots each for 5,000 people.
 */
export const MAX_VOTES = 100_000;

/**
 * A block's vote count: a whole number from 1 to MAX_VOTES. A block with no dots has no count.
 */
export const BLOCK_VOTES = number({ min: 1, max: MAX_VOTES, whole: true });
