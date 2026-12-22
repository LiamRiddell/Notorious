/**
 * @module
 * The start view's edits (#158, ADR-0088): the board rectangle a first visit shows, fitted to
 * the window. The page sets it to the view on screen; an agent, which has no view, may give a
 * rectangle or take the bounds of every block on the board.
 */
import type { Board } from "@notorious/model";
import { boundsOfBlocks } from "@notorious/model/fragment";
import { type BoardOperation, MAX_SIZE, type StartView } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * Sets the start view to `rect`, or to the bounds of every block when no rectangle is given.
 * A rectangle equal to the start view already set changes nothing. Refused with `missing` for
 * an empty board and no rectangle, since there is nothing to frame.
 */
export function planStartView(rect: StartView | undefined, board: Board): BoardOperation[] {
  const chosen = rect ?? contentBounds(board);
  const now = board.startView();
  if (
    now !== null && now.x === chosen.x && now.y === chosen.y && now.w === chosen.w &&
    now.h === chosen.h
  ) {
    return [];
  }
  return [{ action: "startView", rect: chosen }];
}

/**
 * Clears the start view; a board with none changes nothing.
 */
export function planClearStartView(board: Board): BoardOperation[] {
  return board.startView() === null ? [] : [{ action: "startView", rect: null }];
}

/**
 * The bounds of every block on the board, each side at least one board unit and at most the
 * largest size a rectangle may have.
 */
function contentBounds(board: Board): StartView {
  const blocks = [...board.blocks().values()];
  if (blocks.length === 0) {
    throw new CommandError("missing", "rect: the board has no blocks to frame; give a rect");
  }
  const bounds = boundsOfBlocks(blocks);
  const size = (value: number) => Math.min(MAX_SIZE, Math.max(1, value));
  return { x: bounds.x, y: bounds.y, w: size(bounds.w), h: size(bounds.h) };
}
