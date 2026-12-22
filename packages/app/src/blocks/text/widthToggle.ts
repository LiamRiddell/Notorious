/**
 * @module
 * A text block's Auto width (#1743, text.md sections 18 and 19): the block's width follows its text
 * while it is `auto`, and a side handle or a drawn width makes it `fixed`, the text wrapping there.
 * Auto width is the way back, from the bar's toggle and from the block's menu row, each one
 * `board.block.style` for the selected text blocks as one change and one undo step. The toggle is
 * on while every selected text block follows its text, mixed while some do, and pressing it makes
 * every one the other way round from the first's state: all auto when any is fixed, all fixed when
 * every one is auto (they keep the width they have).
 */
import type {
  ControlEnabled,
  MenuRow,
  SceneBlock,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "../shared/contract.ts";
import { SECTION_GROUP, SECTION_ORDER } from "../shared/sections.ts";
import { translate, worded } from "../shared/worded.ts";
import { autoWidth } from "./look.ts";

/**
 * The text blocks among `blocks`.
 */
function textBlocks(blocks: readonly SceneBlock[]): readonly SceneBlock[] {
  return blocks.filter((block) => block.kind === "textBlock");
}

/**
 * The width mode a press gives every block of `blocks`: auto when any is fixed, fixed when every
 * one is auto.
 */
function nextMode(blocks: readonly SceneBlock[]): "auto" | "fixed" {
  return blocks.every(autoWidth) ? "fixed" : "auto";
}

/**
 * The input of the style command a press runs, or none when no text block is selected.
 */
function widthInputs(
  blocks: readonly SceneBlock[],
): readonly { readonly ids: readonly string[]; readonly patch: { readonly widthMode: string } }[] {
  const texts = textBlocks(blocks);
  if (texts.length === 0) return [];
  return [{ ids: texts.map((block) => block.id), patch: { widthMode: nextMode(texts) } }];
}

/**
 * Whether the selected text blocks follow their text: true for all, false for none, mixed between.
 */
function widthState(blocks: readonly SceneBlock[]): boolean | "mixed" | undefined {
  const texts = textBlocks(blocks);
  if (texts.length === 0) return undefined;
  const auto = texts.filter(autoWidth).length;
  return auto === texts.length ? true : auto === 0 ? false : "mixed";
}

/**
 * The bar's Auto width toggle, before the alignment, in the block's own bar (not while text is
 * edited, when the bar is the text run).
 */
export const AUTO_WIDTH_SECTION: ToolbarSection = Object.freeze({
  id: "text.width",
  order: SECTION_ORDER.textWidth,
  priority: 21,
  group: SECTION_GROUP.text,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.autoWidth", {
      id: "autoWidth",
      kind: "toggle",
      icon: "ruler",
      action: Object.freeze({
        command: "board.block.style",
        inputs: (selection: SelectionView) => widthInputs(selection.blocks),
      }),
      state: (selection: SelectionView) => widthState(selection.blocks),
      enabled: (selection: SelectionView): ControlEnabled =>
        textBlocks(selection.blocks).length > 0 ? true : { reason: translate("bar.noTextBlock") },
    }),
  ]),
});

/**
 * The menu's Auto width row for the selected text blocks `blocks`: checked while every one follows
 * its text, and a press turns it on for all or, from all on, off for all.
 */
export function autoWidthRow(blocks: readonly SceneBlock[]): readonly MenuRow[] {
  const inputs = widthInputs(blocks);
  const [input] = inputs;
  if (input === undefined) return [];
  return [{
    id: "autoWidth",
    label: translate("bar.autoWidth"),
    icon: "ruler",
    ...(widthState(blocks) === true ? { checked: true } : {}),
    does: { command: "board.block.style", input },
  }];
}
