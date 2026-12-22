/**
 * @module
 * The board of one group of 5,000 members (#1822): the generated board's first cell is the group
 * and the other 5,000 are the notes it holds, the group's box the box round them, which the
 * performance probe hovers (`canvas.selection.hover`, groupHoverProbe.ts).
 */
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, generatedId, type HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * How many members the group holds.
 */
export const ONE_GROUP_MEMBERS = 5_000;

/**
 * The board: a group, then its members, the group's box fitted round them as the collaboration
 * server fits a group's.
 */
export function oneGroupBoard(): HarnessBoard {
  const board = generatedBoard(ONE_GROUP_MEMBERS + 1);
  const root = generatedId(0);
  const made = board.blocks.map((given, index): SceneBlock =>
    index === 0 ? { ...given, kind: "group", title: "", text: "" } : { ...given, parent: root }
  );
  const members = made.filter((block) => block.parent === root);
  const left = Math.min(...members.map((member) => member.x));
  const top = Math.min(...members.map((member) => member.y));
  const right = Math.max(...members.map((member) => member.x + member.w));
  const bottom = Math.max(...members.map((member) => member.y + member.h));
  const blocks = made.map((block) =>
    block.id === root ? { ...block, x: left, y: top, w: right - left, h: bottom - top } : block
  );
  return { ...board, blocks, results: [] };
}
