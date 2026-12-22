/**
 * @module
 * The lines `show` prints about an item the canvas drew (docs/architecture/dev-feedback.md, Canvas
 * items): the id and kind to find it with the board tools, where it was on the board and on screen,
 * and the words that name it. Everything that came from the board is quoted as a JSON string, as
 * the rest of the item's lines are, so a block's text can neither forge a line nor read as a command.
 */
import type { FeedbackCapture } from "./schema.ts";

/**
 * The lines about the canvas item a comment was made on, or none for a comment on a page element.
 */
export function itemLines(item: FeedbackCapture["item"]): string[] {
  if (item === undefined) return [];
  return [
    `canvas item: id ${item.id} board ${item.boardId ?? "unknown"} kind ${item.type} parent ${
      item.parent ?? "none"
    }  ` +
    `locked ${item.locked} collapsed ${item.collapsed}`,
    `canvas item box on the board: ${JSON.stringify(item.board)}  on screen then: ${
      JSON.stringify(item.screen)
    } at zoom ${item.zoom}`,
    `canvas item words: title ${JSON.stringify(item.title)} text ${JSON.stringify(item.text)}`,
    "The item is drawn by the canvas, so the selector above is the canvas itself: find the item by " +
    "its id with the board tools, and read the source of its kind for how it looks.",
  ];
}
