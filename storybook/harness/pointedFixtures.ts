/**
 * @module
 * The generated board with pointed blocks, for the performance probe (#1670, #1723): every fiftieth
 * block is a table that points at its dataset document, so a 10,000-block board holds 200 of them.
 * The page holds none of their content, so they are drawn as the skeleton's bars in their stored
 * boxes at the middle and far levels (ADR-0434 §17), panned and zoomed against the same frame
 * rate budget as the largest board (`canvas.pan-zoom.fps`).
 */
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * One in this many of a generated board's blocks points at a dataset.
 */
export const POINTED_EVERY = 50;

/**
 * An asset id for the document the block at `index` points at: 26 characters of Crockford base 32.
 */
function assetOf(index: number): string {
  return `D${index.toString(32).toUpperCase().padStart(25, "0")}`.replaceAll(
    "I",
    "1",
  )
    .replaceAll("L", "1").replaceAll("O", "0").replaceAll("U", "V");
}

/**
 * A generated block as a table that points at its dataset: the same place, a table's size, its
 * title, and the pointer. No rows are on the board, as a pointed table's are not.
 */
function pointedOf(given: SceneBlock, index: number): SceneBlock {
  return {
    ...given,
    kind: "table",
    title: `Dataset ${index + 1}`,
    text: "",
    w: 320,
    h: 240,
    style: {},
    content: { asset: assetOf(index) },
  };
}

/**
 * The generated board of `count` blocks with every fiftieth one a table pointing at a dataset.
 */
export function pointedGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((given, index) =>
    index % POINTED_EVERY === 0 ? pointedOf(given, index) : given
  );
  const kept = new Set(
    blocks.filter((block) => block.content === undefined).map((block) => block.id),
  );
  // A pointed table is worked out by nothing, so only the other blocks keep their results.
  return {
    ...board,
    blocks,
    results: board.results.filter((result) => kept.has(result.block)),
  };
}
