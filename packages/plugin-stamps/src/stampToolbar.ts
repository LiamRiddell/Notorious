/**
 * @module
 * The stamp's toolbar menu (#1310, ADR-0330): Stamp, drawn as the glyph of the stamp the selection
 * is, Mixed over stamps of more than one, whose choices make every selected stamp that stamp with
 * one `board.block.style` change and one undo step. The votes and the marks are rows of the menu;
 * the numbers sit in a submenu of their own, so the menu stays short.
 */
import { STAMPS } from "@notorious/model/blocks";
import { stampOf } from "./stampDefinition.ts";
import type { Stamp } from "@notorious/model/blocks";
import {
  type ChoiceSubmenu,
  type ControlChoice,
  type ControlState,
  SECTION_GROUP,
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { worded } from "./stampsWords.ts";
import { STAMP_LOOKS, stampIcon, stampValues } from "./stampLooks.ts";

/**
 * The stamp every selected stamp is, or `mixed` when they differ; undefined for no stamp.
 */
export function stampState(selection: SelectionView): ControlState {
  let found: Stamp | undefined;
  for (const block of selection.blocks) {
    const stamp = stampOf(block);
    if (found !== undefined && found !== stamp) return "mixed";
    found = stamp;
  }
  return found;
}

/**
 * The one input making every selected stamp `stamp`, or none for no stamp.
 */
function stampInputs(stamp: Stamp): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, patch: { stamp } }];
  };
}

/**
 * The submenu the numbered stamps are gathered in.
 */
const NUMBERS_SUBMENU: ChoiceSubmenu = worded<ChoiceSubmenu>("stamp.group.numbers", {
  id: "stamp.numbers",
  icon: stampIcon("number_1"),
});

/**
 * Each stamp as a choice of the Stamp menu, the numbers in their submenu.
 */
export const STAMP_MENU_CHOICES: readonly ControlChoice[] = Object.freeze(
  STAMPS.map((stamp): ControlChoice =>
    worded<ControlChoice>(STAMP_LOOKS[stamp].words, {
      id: stamp,
      icon: stampIcon(stamp),
      command: "board.block.style",
      inputs: stampInputs(stamp),
      ...(STAMP_LOOKS[stamp].group === "numbers" ? { submenu: NUMBERS_SUBMENU } : {}),
    }, stampValues(stamp))
  ),
);

/**
 * The stamp's own section: its Stamp menu, where a shape's outline sits on a shape's bar.
 */
export const STAMP_SECTION: ToolbarSection = Object.freeze({
  id: "stamp.kind",
  order: SECTION_ORDER.shapeType,
  priority: 35,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("stamp.menu", {
      id: "stamp",
      kind: "menu",
      icon: stampIcon("thumbs_up"),
      action: Object.freeze({ choices: STAMP_MENU_CHOICES, shows: "chosen" }),
      state: stampState,
      enabled: () => true,
    }),
  ]),
});
