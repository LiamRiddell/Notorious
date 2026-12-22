/**
 * @module
 * Switch type (#173, ADR-0225): the context toolbar's menu that changes a sticky, a text block or
 * a note into another of the three, keeping its text, as the reference whiteboard's Switch type
 * does. The menu shows the kind every selected block is (its icon and name), Mixed over several,
 * and lists the three; each choice runs `board.block.convert` for the selected blocks that are not
 * locked in place, one change and one undo step however many blocks. All three kinds offer it, so
 * it shows for a selection of any of them and for no selection that holds another kind, a frame
 * above all, which does not convert. The command is an agent's tool too (`board_block_convert`).
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected stickies, text blocks, notes"] --> STATE["Kind they share, or Mixed"]
 *   SELECTION --> FREE["Those not locked in place"]
 *   FREE -->|"choose a kind"| RUN["board.block.convert { ids, kind }"]
 * ```
 */
import { CONVERTIBLE_KINDS, type ConvertibleKind } from "@notorious/model/blocks";
import { MAX_CONVERTED_BLOCKS } from "@notorious/commands";
import { translate } from "../../language.ts";
import type { MessageId } from "../../messages/english.ts";
import type {
  ControlChoice,
  ControlEnabled,
  ControlState,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "./toolbarItem.ts";
import { SECTION_GROUP, SECTION_ORDER } from "./sections.ts";
import { worded } from "./worded.ts";

/**
 * Each kind's words (as a message) and icon on the menu: the same words and icons as its tool on
 * the rail.
 */
const KIND_LOOKS: Readonly<Record<ConvertibleKind, { name: MessageId; icon: string }>> = Object
  .freeze({
    sticky: Object.freeze({ name: "bar.kind.sticky", icon: "sticky-note" }),
    textBlock: Object.freeze({ name: "bar.kind.text", icon: "type" }),
    note: Object.freeze({ name: "bar.kind.note", icon: "notepad-text" }),
  });

/**
 * The kind every selected block is, or `mixed` when they differ; nothing for no block.
 */
export function switchTypeState(selection: SelectionView): ControlState {
  const first = selection.blocks[0];
  if (first === undefined) return undefined;
  return selection.blocks.every((block) => block.kind === first.kind) ? first.kind : "mixed";
}

/**
 * The blocks of the selection a conversion reaches: those not locked in place.
 */
function unlocked(selection: SelectionView): readonly string[] {
  return selection.blocks.flatMap((block) => block.locked ? [] : [block.id]);
}

/**
 * The inputs that convert the unlocked selected blocks to `kind`, in runs of at most
 * MAX_CONVERTED_BLOCKS, which are still one change; none when every block is locked.
 */
function switchInputs(kind: ConvertibleKind): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = unlocked(selection);
    const runs: unknown[] = [];
    for (let at = 0; at < ids.length; at += MAX_CONVERTED_BLOCKS) {
      runs.push({ ids: ids.slice(at, at + MAX_CONVERTED_BLOCKS), kind });
    }
    return runs;
  };
}

/**
 * Whether a choice can run: not while every selected block is locked in place.
 */
function switchEnabled(selection: SelectionView): ControlEnabled {
  return unlocked(selection).length === 0 ? { reason: translate("bar.lockedInPlace") } : true;
}

/**
 * Each kind as a choice of the menu, in the order of the rail: sticky, text, note.
 */
export const SWITCH_TYPE_CHOICES: readonly ControlChoice[] = Object.freeze(
  CONVERTIBLE_KINDS.map((kind): ControlChoice =>
    worded<ControlChoice>(KIND_LOOKS[kind].name, {
      id: kind,
      icon: KIND_LOOKS[kind].icon,
      command: "board.block.convert",
      makes: kind,
      inputs: switchInputs(kind),
      enabled: switchEnabled,
    })
  ),
);

/**
 * The Switch type section: a menu first on the bar, drawn as the kind the selection is.
 */
export const SWITCH_TYPE_SECTION: ToolbarSection = Object.freeze({
  id: "switch-type",
  order: SECTION_ORDER.switchType,
  priority: 40,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.switchType", {
      id: "switch-type",
      kind: "menu",
      icon: "swap-horiz",
      action: Object.freeze({ choices: SWITCH_TYPE_CHOICES, shows: "chosen" }),
      state: switchTypeState,
      enabled: () => true,
    }),
  ]),
});
