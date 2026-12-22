/**
 * @module
 * The board of the visual pass rows (#3492): the per kind board and, beside its frame, a frame
 * added as the product adds one.
 */
import { NEW_FRAME_STYLE } from "@notorious/model/blocks";
import { type HarnessBoard, note, perKindBoard } from "./fixtures/baseBoards.ts";

/**
 * The per kind board and, beside its frame, a frame added as the product adds one (its declared
 * white fill stored, visual pass V8, #3492), so the visual pass rows read a frame made before, with
 * no fill of its own, and a new one in the same board.
 */
export function visualRowsBoard(): HarnessBoard {
  const board = perKindBoard();
  return {
    ...board,
    blocks: [
      ...board.blocks,
      note({
        id: "kind-frame-new",
        kind: "frame",
        x: 1260,
        y: 0,
        w: 420,
        h: 320,
        title: "New frame",
        style: NEW_FRAME_STYLE,
      }),
    ],
  };
}
