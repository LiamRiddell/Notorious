/**
 * @module
 * The limits every block on a board is held to, in a file of their own so the parts of the model
 * that never touch the CRDT (fragments and copies, fragment.ts and copies.ts) read the same
 * numbers as the board (board.ts) without bringing Loro into the page.
 */

/**
 * Ids of blocks and connectors: letters, digits, `_` and `-`, 1 to 64 characters.
 */
export const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Positions stay within a billion pixels of the origin.
 */
export const MAX_COORDINATE = 1e9;

/**
 * A block's width and height are at most a million pixels.
 */
export const MAX_SIZE = 1e6;

/**
 * A block's text is at most a million characters.
 */
export const MAX_TEXT = 1_000_000;

/**
 * A block's title is at most 500 characters.
 */
export const MAX_TITLE = 500;

/**
 * The deepest frame nesting the board accepts.
 */
export const MAX_FRAME_DEPTH = 64;
