/**
 * @module
 * A board of stickies for the performance probe (#1544): the generated board with every block a
 * sticky, a square 200 units across in one of the sixteen sticky colors in turn, each with a short
 * idea, so 10,000 stickies are panned and zoomed against the same frame rate budget as the largest
 * board, with the stickies plugin on and its drawing handed in by the page's composition.
 */
import { STICKY_COLORS } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The size of each sticky on the board: the sticky's own square at S.
 */
const STICKY_SIDE = 200;

/**
 * The generated board of `count` cells with a sticky in each, through every sticky color in turn.
 */
export function stickiesGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((given, index): SceneBlock => ({
    ...given,
    kind: "sticky",
    w: STICKY_SIDE,
    h: STICKY_SIDE,
    title: "",
    text: `Idea ${index + 1}: ask the team`,
    style: { fill: STICKY_COLORS[index % STICKY_COLORS.length] ?? "light_yellow" },
  }));
  return { ...board, blocks, results: [] };
}
