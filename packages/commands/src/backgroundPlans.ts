/**
 * @module
 * The board background's edit (#222, ADR-0254): one command, `board.background.set`, that sets
 * the board's background to one of eleven names or clears it with null. A background equal to the
 * one set already changes nothing, so a repeated choice adds no undo step and no change for the
 * other writers.
 */
import type { Board } from "@notorious/model";
import type { BoardBackgroundName, BoardOperation } from "@notorious/protocol";

/**
 * The edits that give the board the background `name`, or the theme's own with null; none when
 * the board already has it.
 */
export function planBackground(name: BoardBackgroundName | null, board: Board): BoardOperation[] {
  return board.background() === name ? [] : [{ action: "background", name }];
}
