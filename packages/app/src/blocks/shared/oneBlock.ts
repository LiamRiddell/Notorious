/**
 * @module
 * The input of a control that acts on one selected block.
 */
import type { SelectionView } from "./contract.ts";

/**
 * The one selected block's input, or none for any other selection: Open link, Open board and
 * Change board act on one card.
 */
export function oneBlock(selection: SelectionView): readonly { readonly block: string }[] {
  const [only, second] = selection.blocks;
  return only === undefined || second !== undefined ? [] : [{ block: only.id }];
}
