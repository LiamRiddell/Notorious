/**
 * @module
 * The drawing's own bar controls (#1899): the Tool menu in the first slot, which switches the
 * selected drawings between the pen and the highlighter, and Opacity beside the ink, from 10% to
 * 100%. Each choice is one `board.block.style` change over the whole selection, so one undo step,
 * and a drawing with no opacity of its own shows what its tool draws at (`strokeInk`), the pen
 * opaque and the highlighter at the token's 35 percent.
 */
import { PEN_TOOLS, type PenTool, strokeInk } from "@notorious/model/blocks";
import {
  type ControlChoice,
  type ControlState,
  SECTION_GROUP,
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { worded } from "./drawingsWords.ts";

/**
 * The opacities the Opacity menu offers, in percent: the reference whiteboard's range from a tenth
 * to opaque, with the highlighter's own 35 among them.
 */
export const OPACITY_STOPS = Object.freeze([10, 25, 35, 50, 75, 100]);

/**
 * The glyph of each tool.
 */
const TOOL_ICONS: Readonly<Record<PenTool, string>> = Object.freeze({
  pen: "pen-line",
  highlighter: "highlighter",
});

/**
 * The one value every selected drawing reads, `mixed` when they differ, undefined for none.
 */
function across<Value extends string | number>(
  selection: SelectionView,
  read: (block: SelectionView["blocks"][number]) => Value,
): Value | "mixed" | undefined {
  let found: Value | undefined;
  for (const block of selection.blocks) {
    const value = read(block);
    if (found !== undefined && found !== value) return "mixed";
    found = value;
  }
  return found;
}

/**
 * The tool every selected drawing was drawn with, or `mixed`.
 */
export function toolState(selection: SelectionView): ControlState {
  return across(selection, (block) => strokeInk(block).pen);
}

/**
 * The opacity every selected drawing draws at, in whole percent as text, or `mixed`.
 */
export function opacityState(selection: SelectionView): ControlState {
  return across(selection, (block) => String(Math.round(strokeInk(block).opacity * 100)));
}

/**
 * The one input that sets `patch` on every selected drawing, or none for no drawing.
 */
function styleInputs(
  patch: Readonly<Record<string, unknown>>,
): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, patch }];
  };
}

/**
 * The Tool menu's choices: the pen and the highlighter.
 */
export const TOOL_CHOICES: readonly ControlChoice[] = Object.freeze(
  PEN_TOOLS.map((tool): ControlChoice =>
    worded<ControlChoice>(tool === "pen" ? "tool.stroke.pen" : "tool.stroke.highlighter", {
      id: tool,
      icon: TOOL_ICONS[tool],
      command: "board.block.style",
      inputs: styleInputs({ pen: tool }),
    })
  ),
);

/**
 * The Opacity menu's choices, one per stop.
 */
export const OPACITY_CHOICES: readonly ControlChoice[] = Object.freeze(
  OPACITY_STOPS.map((percent): ControlChoice =>
    worded<ControlChoice>("stroke.opacityStop", {
      id: String(percent),
      command: "board.block.style",
      inputs: styleInputs({ strokeOpacity: percent / 100 }),
    }, { percent })
  ),
);

/**
 * The Tool section, first on the bar where a shape's outline sits on a shape's.
 */
export const TOOL_SECTION: ToolbarSection = Object.freeze({
  id: "stroke.tool",
  order: SECTION_ORDER.shapeType,
  priority: 10,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("stroke.tool", {
      id: "tool",
      kind: "menu",
      icon: "pen-line",
      action: Object.freeze({ choices: TOOL_CHOICES, shows: "chosen" }),
      state: toolState,
      enabled: () => true,
    }),
  ]),
});

/**
 * The Opacity section, after the ink in the appearance group.
 */
export const OPACITY_SECTION: ToolbarSection = Object.freeze({
  id: "stroke.opacity",
  order: SECTION_ORDER.border + 0.5,
  priority: 9,
  group: SECTION_GROUP.appearance,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("stroke.opacity", {
      id: "opacity",
      kind: "menu",
      icon: "eye",
      action: Object.freeze({ choices: OPACITY_CHOICES, shows: "icon" }),
      state: opacityState,
      enabled: () => true,
    }),
  ]),
});
