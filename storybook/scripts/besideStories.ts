/**
 * @module
 * The stories the performance probe pans and zooms beside the largest board, and the budget each
 * is held to (performanceProbe.ts lists them in `BESIDE_BOARDS`): the board of 10,000 blocks that
 * are all styled, shapes, turned shapes, stamps, clipping frames, and the 1,000 board link cards.
 * They live apart so the probe stays within the size its list allows; the probe re-exports them.
 */

/**
 * The story with every one of 10,000 blocks styled (#213), measured with the same gestures.
 */
export const STYLED_STORY = "canvas-board--largest-styled-board";

/**
 * The budget the styled board is held to.
 */
export const STYLED_BUDGET = "canvas.pan-zoom.styled.fps";

/**
 * The story of 10,000 blocks, 2,000 of them shapes (#53), measured with the same gestures.
 */
export const SHAPES_STORY = "canvas-board--largest-shapes-board";

/**
 * The budget the shapes board is held to.
 */
export const SHAPES_BUDGET = "canvas.pan-zoom.shapes.fps";

/**
 * The story of 10,000 turned shapes (ADR-0104), measured with the same gestures.
 */
export const TURNED_STORY = "canvas-board--largest-turned-board";

/**
 * The budget the turned board is held to.
 */
export const TURNED_BUDGET = "canvas.pan-zoom.turned.fps";

/**
 * The story of 10,000 stamps (#1310, ADR-0330), measured with the same gestures and held to the
 * largest board's budget.
 */
export const STAMPS_STORY = "canvas-board--largest-stamp-board";

/**
 * The story of 10,000 blocks in 200 clipping frames (#134), measured with the same gestures.
 */
export const CLIPPED_STORY = "canvas-board--largest-clipped-board";

/**
 * The budget the clipping frames board is held to.
 */
export const CLIPPED_BUDGET = "canvas.pan-zoom.clipped.fps";

/**
 * The story of 1,000 board link cards (#417), measured with the same gestures.
 */
export const LINKS_STORY = "canvas-board--link-cards-board";

/**
 * The budget the board link cards are held to.
 */
export const LINKS_BUDGET = "canvas.pan-zoom.links.fps";

/**
 * The board size the board link budget is measured at, in cards.
 */
export const LINKS_BLOCKS = 1_000;
