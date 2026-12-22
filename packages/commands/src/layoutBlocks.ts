/**
 * @module
 * How the layout commands read a board's blocks: each block's place, size, frame and kind, and each
 * frame's direct children, found in one pass the first time they are asked for. The arranging
 * plugin's align, distribute, tidy, layout, separate and flip, `board.image.match_size` and the
 * frames plugin's fit read the board this way, so it is the core's whichever of them is on: a
 * block's frame is board data every process keeps (#1544, ADR-0387).
 */
// The page imports the commands, so the board is read through its type only: the model's main
// entry point would pull Loro into the page.
import type { Board } from "@notorious/model";

/**
 * The most blocks one layout command moves or one match sizes: the arranging plugin's align,
 * distribute, tidy, layout and separate, and `board.image.match_size`.
 */
export const MAX_LAYOUT_BLOCKS = 10_000;

/**
 * A block as framing reads it: its place, its size and its frame.
 */
export interface WrapBlock {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent: string | null;
}

/**
 * A block as fitting reads it: framing's reading and its kind.
 */
export interface FitBlock extends WrapBlock {
  readonly kind: string;
  /**
   * Whether the block is locked in place: align keeps it where it is and lines the others up to
   * it (#1737). Not locked when absent.
   */
  readonly locked?: boolean;
}

/**
 * A board as fitting reads it: its blocks one at a time and each frame's direct children. The
 * board's own reading is `boardFitSource`.
 */
export interface FitSource {
  block(id: string): FitBlock | undefined;
  childrenOf(id: string): readonly string[];
}

/**
 * `board` as fitting reads it: every block's children found in one pass over the board, made
 * the first time a frame's children are asked for.
 */
export function boardFitSource(board: Board): FitSource {
  let children: Map<string, string[]> | null = null;
  const index = (): Map<string, string[]> => {
    if (children !== null) return children;
    children = new Map();
    for (const block of board.blocks().values()) {
      if (block.parent === null) continue;
      const list = children.get(block.parent) ?? [];
      list.push(block.id);
      children.set(block.parent, list);
    }
    return children;
  };
  return {
    block: (id) => board.block(id),
    childrenOf: (id) => index().get(id) ?? [],
  };
}
