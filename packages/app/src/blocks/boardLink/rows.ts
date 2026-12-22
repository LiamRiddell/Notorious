/**
 * @module
 * What a board link card offers when it is selected (ADR-0072): Open board and Change board on
 * its context toolbar beside its fill, and the same rows in its right-click menu, with Restore
 * board for a card whose board is in Recently deleted. Each runs a registered view command for
 * the card; Open board is dimmed with the reason when the card's board cannot be opened.
 */
import type { LinkState } from "@notorious/model/blocks";
import type {
  CommandCallOf,
  ControlEnabled,
  MenuRow,
  SceneBlock,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "../shared/contract.ts";
import { SECTION_ORDER } from "../shared/sections.ts";
import { oneBlock } from "../shared/oneBlock.ts";
import { type MessageId, translate, worded } from "../shared/worded.ts";

/**
 * What the card's line under its name says for each state that is not a board of the vault, as
 * the messages that say it. The same words are the model's `DELETED_BOARD_TEXT`,
 * `MISSING_BOARD_TEXT`, `SELF_LINK_TEXT` and `HIDDEN_BOARD_TEXT`, which the canvas draws in
 * English unless the page gives the words (`SceneLink.caption`, ADR-0310).
 */
export const STATE_WORDS: Readonly<Record<Exclude<LinkState, "ok">, MessageId>> = Object.freeze({
  deleted: "boardLink.deleted",
  missing: "boardLink.missing",
  self: "boardLink.self",
  hidden: "boardLink.hidden",
});

/**
 * Why a card's board cannot be opened now, or null when it can, as a dimmed row says it. A card
 * the page has not resolved yet reads as not found.
 */
export function openRefusal(block: SceneBlock): string | null {
  const state = block.link?.state ?? "missing";
  if (state === "ok") return null;
  if (state === "deleted") return translate("boardLink.deletedFirst");
  return translate(state === "self" ? "boardLink.selfOpen" : STATE_WORDS[state]);
}

/**
 * Opening the card's board: what a double click, Enter, the Open arrow and Open board run.
 */
export function openCall(block: SceneBlock): CommandCallOf {
  return { command: "app.board.open_link", input: { block: block.id } };
}

/**
 * Whether a control for one card can run, or why not.
 */
function oneCardEnabled(selection: SelectionView): ControlEnabled {
  return selection.blocks.length === 1 ? true : { reason: translate("boardLink.pickOne") };
}

/**
 * The card's own section: Open board, then Change board.
 */
export const LINK_SECTION: ToolbarSection = Object.freeze({
  id: "link",
  order: SECTION_ORDER.link,
  priority: 50,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("boardLink.open", {
      id: "open-board",
      kind: "button",
      icon: "arrow-up-right",
      shortcut: "Enter",
      action: Object.freeze({ command: "app.board.open_link", inputs: oneBlock }),
      state: () => undefined,
      enabled: (selection: SelectionView): ControlEnabled => {
        const [only, second] = selection.blocks;
        if (only === undefined || second !== undefined) return oneCardEnabled(selection);
        const refusal = openRefusal(only);
        return refusal === null ? true : { reason: refusal };
      },
    }),
    worded<ToolbarControl>("boardLink.change", {
      id: "change-board",
      kind: "button",
      icon: "link-2",
      action: Object.freeze({ command: "app.board.change_link", inputs: oneBlock }),
      state: () => undefined,
      enabled: oneCardEnabled,
    }),
  ]),
});

/**
 * The right-click rows for the selected cards: for one card, Open board (dimmed with the reason
 * when its board cannot be opened), Restore board when its board is in Recently deleted, and
 * Change board; for several, none of them.
 */
export function linkRows(blocks: readonly SceneBlock[]): readonly MenuRow[] {
  const [only, second] = blocks;
  if (only === undefined || second !== undefined) return [];
  const input = { block: only.id };
  // Open board is always offered, dimmed with the reason when the board cannot be opened.
  const refusal = openRefusal(only);
  const open: MenuRow = {
    id: "open-board",
    label: translate("boardLink.open"),
    icon: "arrow-up-right",
    kbd: "Enter",
    ...(refusal === null ? {} : { disabled: refusal }),
    does: { command: "app.board.open_link", input },
  };
  // Restore board only for a board in Recently deleted; Change board for every card.
  const restore: MenuRow[] = only.link?.state === "deleted"
    ? [{
      id: "restore-board",
      label: translate("boardLink.restore"),
      icon: "rotate-ccw",
      does: { command: "app.board.restore_link", input },
    }]
    : [];
  const change: MenuRow = {
    id: "change-board",
    label: translate("boardLink.change"),
    icon: "link-2",
    does: { command: "app.board.change_link", input },
  };
  return [open, ...restore, change];
}

/**
 * Whether two lists of rows say the same: the same rows, in order, each disabled for the same
 * reason and acting on the same card.
 */
export function sameRows(first: readonly MenuRow[], second: readonly MenuRow[]): boolean {
  return first.length === second.length && first.every((row, index) => {
    const other = second[index];
    return other !== undefined && row.id === other.id && row.label === other.label &&
      row.disabled === other.disabled &&
      JSON.stringify(row.does) === JSON.stringify(other.does);
  });
}
