/**
 * @module
 * The context toolbar's Add comment button (#208, ADR-0192): with one block selected it starts a
 * comment pinned to the block's middle and opens its card for typing, as the block's right-click
 * menu does. It runs `app.comment.add` and sits on locked and held blocks too, since a comment
 * changes nothing about the block. Like the reaction button it is built here and not declared by
 * a kind, because every kind offers it the same way; a selection of several blocks has none, as a
 * comment pins to one place. One selected line has it too (#1901), pinned at the middle of the
 * line, where comments anchor to lines already.
 */
import type { ComposedSection } from "./selectionToolbar.ts";
import type { SceneBlock, ToolbarControl } from "./shared/contract.ts";
import { SECTION_ORDER } from "./shared/sections.ts";
import { worded } from "./shared/worded.ts";

/**
 * The toolbar section's id and its control's.
 */
export const COMMENT_SECTION_ID = "comment";

/**
 * The button: the comment icon, the same press whatever the block. Its words, the tooltip and the
 * accessible name, come from the catalog each time they are read.
 */
const COMMENT_CONTROL: ToolbarControl = worded<ToolbarControl>("ctx.addComment", {
  id: COMMENT_SECTION_ID,
  kind: "button",
  icon: "message-square",
  action: Object.freeze({ command: "app.comment.add", inputs: () => [{}] }),
  state: () => undefined,
  enabled: () => true,
});

/**
 * The block a comment on several is pinned to: the first in paint order, the lowest in the stack,
 * then by id, so the same selection always pins to the same block (#1834).
 */
export function firstInPaintOrder<Block extends { readonly id: string; readonly z: string }>(
  blocks: readonly Block[],
): Block | undefined {
  let first: Block | undefined;
  for (const block of blocks) {
    const before = first === undefined || block.z < first.z ||
      (block.z === first.z && block.id < first.id);
    if (before) first = block;
  }
  return first;
}

/**
 * The toolbar's Add comment section for the selected `blocks` and `lines`: one button for one
 * block, pinning the comment to it, for several, pinning it to the first in paint order, and for
 * one line with no block, pinning it at the line's middle; null for none, or for several lines
 * alone. An edit leaves it where it is, as it does the reaction button, so typing draws the bar no
 * more (ADR-0184).
 */
export function commentSection(
  blocks: readonly SceneBlock[],
  lines: readonly { readonly id: string }[] = [],
): ComposedSection | null {
  const first = firstInPaintOrder(blocks);
  const [line] = lines;
  // The first block, whatever lines go with it; or one line alone.
  const pinned = first !== undefined
    ? { block: first.id }
    : blocks.length === 0 && lines.length === 1 && line !== undefined
    ? { connector: line.id }
    : null;
  if (pinned === null) return null;
  return {
    id: COMMENT_SECTION_ID,
    order: SECTION_ORDER.comment,
    priority: 20,
    group: COMMENT_SECTION_ID,
    controls: [{
      control: COMMENT_CONTROL,
      state: undefined,
      enabled: true,
      does: { command: "app.comment.add", input: pinned },
    }],
  };
}
