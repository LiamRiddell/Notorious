/**
 * @module
 * The generated board with chips, for the performance probe (#1741, K12): every block carries two
 * tags, drawn as chips along its bottom edge, so the 10,000 blocks are panned and zoomed against the
 * same frame rate budget as the largest board (`canvas.pan-zoom.fps`) with the chip layer working.
 */
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The two tags every block carries, shared by every block so a card is drawn again only when its
 * chips change.
 */
const TAGS = Object.freeze([
  Object.freeze({ id: "tag-a", name: "Plan", color: "blue" }),
  Object.freeze({ id: "tag-b", name: "Later", color: "orange" }),
]);

/**
 * The generated board of `count` blocks with the two tags on every one.
 */
export function chippedGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((given): SceneBlock => ({ ...given, chips: TAGS }));
  return { ...board, blocks };
}
