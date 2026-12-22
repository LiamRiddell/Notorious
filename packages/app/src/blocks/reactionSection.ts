/**
 * @module
 * The context toolbar's reaction button (#232, ADR-0184): a smiling face with a plus that opens a
 * short row of emoji and a search. Pressing an emoji adds the viewer's reaction to every selected
 * block, or takes it back from every one when they all carry it already, each block as one
 * `board.block.react`. It sits on the bar for any selection of blocks, locked ones included, since
 * a reaction answers a block without changing it; it is built here and not declared by a kind,
 * for the same reason Filter is, because every kind offers it the same way.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected blocks and who the viewer is"] --> ROWS["One row per emoji: checked when all carry mine"]
 *   ROWS -->|"press"| ON{"All carry my reaction?"}
 *   ON -->|"yes"| TAKE["board.block.react, on false, each block"]
 *   ON -->|"no"| ADD["board.block.react, on true, the blocks without it"]
 * ```
 */
import { hasReacted, type Reactor } from "@notorious/model/blocks";
import type { ComposedSection } from "./selectionToolbar.ts";
import type { MenuRow, SceneBlock, ToolbarControl } from "./shared/contract.ts";
import { SECTION_GROUP, SECTION_ORDER } from "./shared/sections.ts";
import { translate, worded } from "./shared/worded.ts";
import { PICKABLE_EMOJI, QUICK_EMOJI } from "./reactionEmoji.ts";

/**
 * The toolbar section's id and its control's.
 */
export const REACTION_ID = "react";

/**
 * The most blocks one press of an emoji reacts to: a selection of a whole 10,000-block board.
 */
export const MAX_REACTED_BLOCKS = 10_000;

/**
 * Whether the viewer's reaction with `emoji` is on every one of `blocks`; false for none.
 */
export function reactedOnAll(
  blocks: readonly SceneBlock[],
  emoji: string,
  self: Reactor | null,
): boolean {
  if (self === null || blocks.length === 0) return false;
  return blocks.every((block) => hasReacted(block.reactions, emoji, self));
}

/**
 * The inputs one press of `emoji` runs: the viewer's reaction taken back from every block when all
 * carry it, otherwise added to the blocks that lack it. At most MAX_REACTED_BLOCKS blocks.
 */
export function reactionInputs(
  blocks: readonly SceneBlock[],
  emoji: string,
  self: Reactor | null,
): readonly { readonly id: string; readonly emoji: string; readonly on: boolean }[] {
  const taking = reactedOnAll(blocks, emoji, self);
  const named = taking
    ? blocks
    : blocks.filter((block) => self === null || !hasReacted(block.reactions, emoji, self));
  return named.slice(0, MAX_REACTED_BLOCKS).map((block) => ({
    id: block.id,
    emoji,
    on: !taking,
  }));
}

/**
 * What a press of `emoji` does: `board.block.react` once per block. The inputs are made when
 * first read, not when the row is, so a selection of thousands of blocks does not build about a
 * hundred lists of thousands of inputs for a bar that is only looked at.
 */
function reactionAction(
  blocks: readonly SceneBlock[],
  emoji: string,
  self: Reactor | null,
): { readonly command: "board.block.react"; readonly each: readonly unknown[] } {
  let inputs: readonly unknown[] | undefined;
  return {
    command: "board.block.react",
    get each() {
      inputs ??= reactionInputs(blocks, emoji, self);
      return inputs;
    },
  };
}

/**
 * The picker's rows for `blocks`: one per emoji the picker offers, checked when the viewer's
 * reaction is on every selected block, each running `board.block.react` once per block.
 */
export function reactionRows(
  blocks: readonly SceneBlock[],
  self: Reactor | null,
): readonly MenuRow[] {
  // With no reaction on any selected block, no emoji is checked, and nothing need be searched.
  const anyReacted = self !== null && blocks.some((block) => block.reactions !== undefined);
  return PICKABLE_EMOJI.map((entry, index): MenuRow => ({
    id: `${REACTION_ID}-${index}`,
    label: entry.name,
    emoji: entry.emoji,
    ...(anyReacted && reactedOnAll(blocks, entry.emoji, self) ? { checked: true } : {}),
    does: reactionAction(blocks, entry.emoji, self),
  }));
}

/**
 * The id of the right-click menu's reaction row (#894).
 */
export const REACT_ROW_ID = "react";

/**
 * The right-click menu's reaction row (#894, ADR-0184): React, opening the short row of emoji the
 * toolbar's picker leads with, each running `board.block.react` once per selected block exactly as
 * a press in the toolbar does (a reaction already on every block is taken back). It is offered for
 * any selection of blocks, locked ones and ones someone holds included, since a reaction answers a
 * block without changing it; the search over the larger set stays on the toolbar.
 */
export function reactionMenuRow(blocks: readonly SceneBlock[], self: Reactor | null): MenuRow {
  return {
    id: REACT_ROW_ID,
    label: translate("ctx.react"),
    icon: "add-reaction",
    does: { items: reactionRows(blocks, self).slice(0, QUICK_EMOJI) },
  };
}

/**
 * The button's control: a menu of emoji. Its rows are made for each selection, so it declares no
 * choices of its own.
 */
const REACTION_CONTROL: ToolbarControl = worded<ToolbarControl>("bar.addReaction", {
  id: REACTION_ID,
  kind: "menu",
  icon: "add-reaction",
  action: Object.freeze({ choices: Object.freeze([]), shows: "grid" }),
  state: () => undefined,
  enabled: () => true,
});

/**
 * The last section made, with what it was made from, so a selection that moves or is typed into
 * answers the same section and the bar compares it in one step instead of walking about a
 * hundred rows of up to MAX_REACTED_BLOCKS inputs each.
 */
let lastSection: {
  readonly blocks: readonly SceneBlock[];
  readonly self: Reactor | null;
  readonly section: ComposedSection;
} | null = null;

/**
 * Whether the section made from `before` would be the one `after` makes: the same blocks by id,
 * each with the same reactions, and the same viewer.
 */
function sameInputs(
  before: readonly SceneBlock[],
  after: readonly SceneBlock[],
  beforeSelf: Reactor | null,
  afterSelf: Reactor | null,
): boolean {
  if (beforeSelf?.kind !== afterSelf?.kind || beforeSelf?.name !== afterSelf?.name) return false;
  if (before === after) return true;
  if (before.length !== after.length) return false;
  return before.every((block, at) => {
    const other = after[at];
    return other !== undefined && other.id === block.id && other.reactions === block.reactions;
  });
}

/**
 * The toolbar's reaction section for the selected `blocks` and who `self` is, or null when no
 * block is selected. The section last made is answered again while the blocks' ids and reactions
 * and the viewer stay as they were.
 */
export function reactionSection(
  blocks: readonly SceneBlock[],
  self: Reactor | null,
): ComposedSection | null {
  if (blocks.length === 0) return null;
  if (lastSection !== null && sameInputs(lastSection.blocks, blocks, lastSection.self, self)) {
    return lastSection.section;
  }
  const section: ComposedSection = {
    id: REACTION_ID,
    order: SECTION_ORDER.react,
    priority: 25,
    // With Show author and Add tag, as the reference whiteboard's emoji sits with them, so no rule
    // falls between.
    group: SECTION_GROUP.content,
    controls: [{
      control: REACTION_CONTROL,
      state: undefined,
      enabled: true,
      does: { items: reactionRows(blocks, self) },
    }],
  };
  lastSection = { blocks, self, section };
  return section;
}
