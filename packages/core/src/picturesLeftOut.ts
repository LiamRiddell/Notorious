/**
 * @module
 * How an answer says which pictures a restore, an undo of a writer's changes or a discard left
 * out because the vault doesn't have their files (#4352).
 */
import type { BoardRestoreView } from "@notorious/protocol";
import type { PicturesLeftOut } from "./replayService.ts";

/**
 * Why a picture was left out. It holds for a file that was removed and for one that has not synced
 * to this device yet: the board's history keeps the block, so a later restore brings it back.
 */
const REASON = "The vault doesn't have the files of these pictures now; once it does, restoring " +
  "the board to a point where it held them brings them back.";

/**
 * The `picturesLeftOut` field of an answer, or no field when no picture was left out. The ids are
 * copied, so the answer holds none of the plan.
 */
export function picturesLeftOutView(
  leftOut: PicturesLeftOut,
): Pick<BoardRestoreView, "picturesLeftOut"> {
  if (leftOut.count === 0) return {};
  return {
    picturesLeftOut: { count: leftOut.count, blocks: [...leftOut.blocks], reason: REASON },
  };
}
