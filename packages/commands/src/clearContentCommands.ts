/**
 * @module
 * Clear content (rule N1 of the interaction model, ADR-0417): `board.block.clear_content` empties
 * the text a block holds, its body and a heading or a sticky's title line, and keeps the block,
 * its place, its style and its connectors, as one change and one undo step, as the reference
 * whiteboard's Clear content does. A frame's name and a picture's caption are what names the block,
 * not content, so they stay. `app.selection.clear_content` runs it on the person's selection with
 * Ctrl+Backspace and from the menu's Clear content row.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+Backspace, menu row"] --> VIEW["app.selection.clear_content"]
 *   AGENT["agent: board_block_clear_content"] --> EDIT["board.block.clear_content"]
 *   VIEW --> EDIT
 *   EDIT -->|"delete the body, empty the title"| BOARD["one change, one undo step"]
 * ```
 */
import type { Board } from "@notorious/model";
import { clearedContent } from "@notorious/model/blocks";
import { type BoardOperation, ITEM_ID_PATTERN, MAX_LOCK_BLOCKS } from "@notorious/protocol";
import { CommandError, type EditCommand, type ViewCommand } from "./registry.ts";
import { type Infer, list, object, text } from "./schema.ts";

/**
 * The input of `board.block.clear_content`: the blocks to clear, each named once.
 */
export const CLEAR_CONTENT_INPUT = object({
  ids: list(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id" }), {
    min: 1,
    max: MAX_LOCK_BLOCKS,
    unique: true,
    description: "The blocks whose content to clear",
  }),
});

/**
 * What `board.block.clear_content` reads.
 */
type ClearContentInput = Infer<typeof CLEAR_CONTENT_INPUT>;

/**
 * The edits that clear each of `ids`: its body deleted and a heading or a title line emptied. A
 * block with no content to clear is left as it is. Refused with `missing` for a block the board
 * does not have; a block locked in place is refused by the board itself with `locked_block`.
 */
export function clearContentEdits(board: Board, ids: readonly string[]): BoardOperation[] {
  const edits: BoardOperation[] = [];
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `no block ${id}`);
    const cleared = clearedContent(block);
    if (cleared.text) edits.push({ action: "delete", id, at: 0, length: block.text.length });
    if (cleared.title) edits.push({ action: "title", id, title: "" });
  }
  return edits;
}

/**
 * `board.block.clear_content`, MCP `board_block_clear_content`.
 */
export const CLEAR_CONTENT_COMMAND:
  & EditCommand<ClearContentInput>
  & { readonly name: "board.block.clear_content" } = {
    kind: "edit",
    name: "board.block.clear_content",
    title: "Clear content",
    description: "Empties the text of blocks and keeps the blocks, their places, styles and " +
      "connectors, as one change and one undo step: a note's heading and body, a sticky's title " +
      "line and text, a text block's, a shape's and a diagram's text. A frame's name and an " +
      "image's caption name the block and stay. A block with nothing to clear is left as it is, " +
      "and when nothing changes the answer's seq is null. Refused with missing for a block the " +
      "board does not have and with locked_block for a block locked in place.",
    effect: "write",
    input: CLEAR_CONTENT_INPUT,
    plan: (input: ClearContentInput, board: Board): readonly BoardOperation[] =>
      clearContentEdits(board, input.ids),
  };

/**
 * The clear content edit commands, joined to the board's.
 */
export const CLEAR_CONTENT_COMMANDS = [
  CLEAR_CONTENT_COMMAND,
] as const satisfies readonly EditCommand[];

/**
 * No input.
 */
const NOTHING = object({});

/**
 * `app.selection.clear_content`: Clear content on the person's selection, Ctrl+Backspace.
 */
export const CLEAR_SELECTION_COMMAND: ViewCommand<Infer<typeof NOTHING>> & {
  readonly name: "app.selection.clear_content";
} = {
  kind: "view",
  name: "app.selection.clear_content",
  title: "Clear content",
  description: "Empties the text of the selected blocks with board.block.clear_content, as one " +
    "change, and keeps the blocks; a block locked in place is left out and said.",
  effect: "write",
  input: NOTHING,
  keys: [{ keys: "Ctrl+Backspace", when: "selection" }],
};

/**
 * The clear content view commands, joined to the view commands.
 */
export const CLEAR_CONTENT_VIEW_COMMANDS = [
  CLEAR_SELECTION_COMMAND,
] as const satisfies readonly ViewCommand[];

/**
 * The clear content commands' names, which a menu row may run.
 */
export type ClearContentCommandName =
  | (typeof CLEAR_CONTENT_COMMANDS)[number]["name"]
  | (typeof CLEAR_CONTENT_VIEW_COMMANDS)[number]["name"];
