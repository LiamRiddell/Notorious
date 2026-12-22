/**
 * @module
 * The generated board with placeholders, for the performance probe (#1570): every second block is
 * a later version's, handed over as the core hands one, a plain card marked `foreign` with nothing
 * of its own, and drawn as the read-only placeholder card at its stored place and size. 10,000
 * blocks, 5,000 of them placeholders, are panned and zoomed against the same frame rate budget as
 * the largest board (`canvas.pan-zoom.fps`).
 */
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * A generated block as a later version's placeholder: the same place and size, nothing else.
 */
function placeholderOf(given: SceneBlock): SceneBlock {
  const plain: SceneBlock = { ...given, kind: "note", title: "", text: "", style: {} };
  // The scene keeps a block as the core sent it, its `foreign` field with it.
  const marked = { ...plain, foreign: true };
  return marked;
}

/**
 * The generated board of `count` blocks with every second one a later version's placeholder.
 */
export function placeholdersGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((given, index) => index % 2 === 0 ? placeholderOf(given) : given);
  const kept = new Set(blocks.filter((block) => !("foreign" in block)).map((block) => block.id));
  // A placeholder is worked out by nothing, so only the other blocks keep their results.
  return { ...board, blocks, results: board.results.filter((result) => kept.has(result.block)) };
}
