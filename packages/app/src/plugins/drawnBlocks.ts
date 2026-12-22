/**
 * @module
 * The blocks on the board as it is drawn now, for a plugin's handler that reads them before it
 * edits the selection (ADR-0392): the groups plugin's Group reads each selected block's kind,
 * parent and lock to say why the board would refuse, and its Ungroup reads what each group holds
 * before the group is gone. The board's controller answers from its scene in the app, and the story
 * harness from its fake board, so a story groups exactly as the app does.
 */
import type { SceneBlock } from "@notorious/canvas";

/**
 * The board's blocks as drawn.
 */
export interface DrawnBlocks {
  /**
   * Block `id` as drawn, or undefined when the board does not draw it.
   */
  block(id: string): SceneBlock | undefined;
  /**
   * Every block on the board as drawn; none before the board is drawn.
   */
  blocks(): Iterable<SceneBlock>;
}
