/**
 * @module
 * The boards the performance probe pans and zooms beside the largest one, each 10,000 blocks held to
 * `canvas.pan-zoom.fps` like it: every second block a later version's placeholder (#1570), every
 * block carrying two tags as chips (#1741, K12), so the chip layer is working while it is measured,
 * the board under the lost-connection banner (#1714), and the board with 50 agents each holding a
 * block (#1914). The board on which an agent has 200 ovals selected (#4274) is held to the shapes
 * board's budget. This module holds no import of the probe, so the probe can list them.
 */
import { OUTLINED_SELECTION_BOARD } from "./outlinedSelectionProbe.ts";

/**
 * The board of placeholders: its report entry, story, budget and the fewest blocks a reading counts
 * at.
 */
export const PLACEHOLDERS_BOARD = Object.freeze({
  entry: "placeholders",
  story: "canvas-board--largest-placeholder-board",
  budget: "canvas.pan-zoom.fps",
  minimumBlocks: 10_000,
});

/**
 * The board with two chips on every block.
 */
export const CHIPPED_BOARD = Object.freeze({
  entry: "chipped",
  story: "canvas-board--largest-chipped-board",
  budget: "canvas.pan-zoom.fps",
  minimumBlocks: 10_000,
});

/**
 * The largest board under the lost-connection banner (#1714): the banner sits above the workspace
 * and pushes the board down by its height, so the board is panned and zoomed in the smaller box
 * the banner leaves, with the same gestures and the largest board's budget.
 */
export const PUSHED_BOARD = Object.freeze({
  entry: "pushed",
  story: "canvas-board--largest-pushed-board",
  budget: "canvas.pan-zoom.fps",
  minimumBlocks: 10_000,
});

/**
 * The largest board with 50 agents each holding one block, spread over the board (#1914): every
 * hold is an outline with a name chip that breathes, drawn over the board while it pans and zooms,
 * held to the largest board's budget like it.
 */
export const HOLDS_BOARD = Object.freeze({
  entry: "holds",
  story: "canvas-board--largest-agent-holds-board",
  budget: "canvas.pan-zoom.fps",
  minimumBlocks: 10_000,
});

/**
 * The boards beside the largest one that this module holds, in the order the probe opens them.
 */
export const LATER_BOARDS = Object.freeze([
  PLACEHOLDERS_BOARD,
  CHIPPED_BOARD,
  PUSHED_BOARD,
  HOLDS_BOARD,
  OUTLINED_SELECTION_BOARD,
]);
