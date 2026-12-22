/**
 * @module
 * The right-click menu for the selection, and the toolbar's More, in the reference whiteboard's
 * order (#77, owner screenshot 2480ff59): Copy, Copy link, Copy as image, Duplicate, Delete |
 * Filter for two or more kinds (#56, a count per kind), the rows the selected kinds offer (Edit or
 * Rename) and those every selected block shares (Collapse or expand), Collapse flow and Expand flow
 * (#550), Connect (#525) | Add comment, Scale to original size | Arrange, Layout for two or more
 * blocks (#1264), Flip horizontal and Flip vertical (#163)
 * | Link to, Lock, Group or Ungroup, Create frame | Info. Each group is filled as its commands
 * land and a row with no command is left out, never shown doing nothing: today that leaves Copy,
 * Copy as image (#197), Cut, Paste in place (#129), Duplicate, Delete, the kinds' rows, Arrange,
 * a submenu of Bring forward, Bring to front, Send backward and Send to back (#191), each
 * dimmed when it would move nothing, Lock (#136) and Create frame (#74), dimmed when a block is
 * locked, then Group for two or more blocks, dimmed with the reason the
 * board would refuse them, and Ungroup when a group is selected (#188). A selection locked in place
 * whole gets Unlock, then the rows that only read it (Copy, Copy link, Copy as image, Export as
 * image, Save as template, Copy style and Duplicate; the copies are unlocked), React and Info;
 * a selection with some locked blocks changes only the unlocked ones, Cut copying it whole. A
 * selection someone else holds part of gets a dimmed first line naming them, and every row that
 * would change it is dimmed with that reason; Copy, Copy as image, Paste in place and Duplicate
 * leave it as it is, so they stay (#192, #126).
 * Each row that changes the board names one registered command; the board screen runs it through
 * the board controller.
 *
 * ```mermaid
 * flowchart LR
 *   KINDS["Kind instances: rows every kind offers"] --> MENU["selectionMenu"]
 *   BLOCKS["Selected blocks: folds? held?"] --> MENU
 *   MENU -->|"notice, groups in the reference whiteboard's order"| SCREEN["Right-click, More, Shift F10"]
 * ```
 */
import {
  type ArrangeTarget,
  blockDefinition,
  hasClearableContent,
  isGroupKind,
  KIND_ROWS_MOST,
  kindFlips,
  LINE_INTERACTION,
  type Reactor,
} from "@notorious/model/blocks";
import { NOTHING_TO_ARRANGE } from "./shared/arrangeWords.ts";
import { nextLayerName } from "../boardLayers.ts";
import { LOCKED_FRAME } from "../frameSelection.ts";
import { groupRefusal } from "../groupRefusal.ts";
import type { MenuRow, SceneBlock } from "./shared/contract.ts";
import type { SceneConnector } from "@notorious/canvas";
import { shownLines } from "../plugins/pageComposition.ts";
import { collapseInputs, expandInputs } from "./shared/sections.ts";
import { foldRows } from "./foldRows.ts";
import { DETAILS_ID, detailsMenuRow } from "./detailRows.ts";
import { firstInPaintOrder } from "./commentSection.ts";
import { REACT_ROW_ID } from "./reactionSection.ts";
import { FILTER_ID } from "./selectionFilter.ts";
import { MAX_LAYERS, MAX_STYLE_PRESETS } from "@notorious/protocol";
import { translate } from "../language.ts";
import type { MessageId } from "../messages/english.ts";
import { worded } from "./shared/worded.ts";
import { kindIsShown, shownMenuSections } from "./pluginRows.ts";
import { kindNeedsUpdate } from "../pagePlugins.ts";
import { isForeignBlock } from "./shared/foreignBlock.ts";

/**
 * The menu's sections, drawn with a separator between each.
 */
export type MenuSections = readonly (readonly MenuRow[])[];

/**
 * The selection's menu: a dimmed first line when someone else holds a selected block, and the
 * rows in groups.
 */
export interface SelectionMenu {
  readonly notice: string | null;
  readonly sections: MenuSections;
}

/**
 * What the menu needs to know besides the rows and the blocks.
 */
export interface SelectionMenuOptions {
  /**
   * Who else holds a block, or undefined.
   */
  lockedBy(id: string): string | undefined;
  /**
   * False while a selected block belongs to no mounted kind, which then offers no rows, so no
   * kind's own row shows (a mixed selection shows only what every kind offers).
   */
  readonly covers: boolean;
  /**
   * Whether arranging the selection that way would move anything, read from the canvas's order
   * and places; an Arrange row that would not is dimmed with the reason. Every row is offered
   * when this is not given.
   */
  arrangeMoves?(to: ArrangeTarget): boolean;
  /**
   * How many lines are selected with the blocks, which Filter counts as a kind of their own
   * (#56); none when not given.
   */
  readonly connectors?: number;
  /**
   * The board's layers from the bottom up, and the layer every selected block is on (null when
   * they are on different layers), for Arrange, Move to layer (#140); no submenu when not given.
   */
  readonly layers?: readonly MenuLayer[];
  readonly selectionLayer?: string | null;
  /**
   * Whether a flow runs through block `id`: a connector from another block arrives at it and one
   * leaves it for another, so Delete and reconnect has something to join (#502). The row is not
   * offered when this is not given.
   */
  flowsThrough?(id: string): boolean;
  /**
   * Whether a flow leaves block `id` for another block, so folding it has something to put away
   * (#550, ADR-0139). Collapse flow is not offered when this is not given.
   */
  leadsOn?(id: string): boolean;
  /**
   * Whether Copy style has kept a style (#127), so Paste style has one to set; dimmed when not.
   */
  readonly styleCopied?: boolean;
  /**
   * The vault's style presets by name (#223), which Apply preset lists; neither Save style as
   * preset nor Apply preset is offered when not given, as on a board with no vault.
   */
  readonly presets?: readonly MenuPreset[];
  /**
   * Who the viewer is on this board, which marks the emoji of the React row they chose already
   * (#894); null or left out before presence has said, when no emoji is marked.
   */
  readonly self?: Reactor | null;
}

/**
 * A style preset as the menu lists it: its id and name.
 */
export interface MenuPreset {
  readonly id: string;
  readonly name: string;
}

/**
 * The row that saves the first selected block's style as a named preset in the vault (#223,
 * ADR-0233), asking for its name; left out at the vault's cap (rule N2).
 */
export const SAVE_PRESET_ROW: MenuRow = worded<MenuRow>("ctx.saveStylePreset", {
  id: "save-style-preset",
  icon: "bookmark",
  does: Object.freeze({ command: "app.selection.save_style_preset", input: Object.freeze({}) }),
});

/**
 * The Apply preset submenu's id.
 */
export const APPLY_PRESET_ID = "apply-preset";

/**
 * Save style as preset and the Apply preset submenu (#223): each preset by name, setting its style
 * on the selection as one change. A row that cannot apply is left out (rule N2): Save at the
 * vault's cap, Apply with no preset saved, both on a board with no vault (`presets` not given).
 */
export function presetRows(presets: readonly MenuPreset[] | undefined): MenuRow[] {
  if (presets === undefined) return [];
  const save = presets.length >= MAX_STYLE_PRESETS ? [] : [SAVE_PRESET_ROW];
  if (presets.length === 0) return save;
  const items = presets.map((preset): MenuRow => ({
    id: `apply-preset-${preset.id}`,
    label: preset.name,
    does: { command: "app.selection.apply_style_preset", input: { id: preset.id } },
  }));
  return [...save, worded<MenuRow>("ctx.applyPreset", { id: APPLY_PRESET_ID, does: { items } })];
}

/**
 * A layer as the menu lists it: its id and name, and whether it is locked.
 */
export interface MenuLayer {
  readonly id: string;
  readonly name: string;
  readonly locked: boolean;
}

/**
 * Why a locked layer's row in Move to layer is dimmed.
 */
export function lockedLayer(): string {
  return translate("ctx.lockedLayer");
}

/**
 * The Move to layer submenu (#140): each layer from the top down, the one holding the whole
 * selection checked and a locked one dimmed, then New layer, which adds `newLayer` at the top and
 * moves the selection onto it. Every row runs `app.selection.move_to_layer` by the layer's name.
 */
function moveToLayerRow(
  layers: readonly MenuLayer[],
  selectionLayer: string | null,
  newLayer: string | null,
): MenuRow {
  const rows = [...layers].reverse().map((layer): MenuRow => {
    const row: MenuRow = {
      id: `move-to-layer-${layer.id}`,
      label: layer.name,
      checked: layer.id === selectionLayer,
      does: { command: "app.selection.move_to_layer", input: { layer: layer.name } },
    };
    return layer.locked ? { ...row, disabled: lockedLayer() } : row;
  });
  const fresh: MenuRow = {
    id: "move-to-layer-new",
    label: translate("ctx.newLayer"),
    icon: "plus",
    does: { command: "app.selection.move_to_layer", input: { layer: newLayer ?? "" } },
  };
  const added = newLayer === null
    ? { ...fresh, disabled: translate("ctx.layersFull", { max: MAX_LAYERS }) }
    : fresh;
  return {
    id: "move-to-layer",
    label: translate("ctx.moveToLayer"),
    does: { items: [...rows, added] },
  };
}

/**
 * The Arrange rows in the reference whiteboard's order, each with the reference whiteboard's key
 * (#191).
 */
const ARRANGE_ROWS: readonly (readonly [ArrangeTarget, MessageId, string])[] = Object.freeze(
  [
    ["forward", "ctx.bringForward", "Shift PgUp"],
    ["front", "ctx.bringToFront", "PgUp"],
    ["backward", "ctx.sendBackward", "Shift PgDn"],
    ["back", "ctx.sendToBack", "PgDn"],
  ] as const,
);

/**
 * The Arrange submenu: the four ways, each running `app.selection.arrange`, dimmed with the
 * reason when it would move nothing.
 */
function arrangeRow(options: SelectionMenuOptions): MenuRow {
  const items = ARRANGE_ROWS.map(([to, name, kbd]): MenuRow => {
    const row: MenuRow = {
      id: `arrange-${to}`,
      label: translate(name),
      kbd,
      does: { command: "app.selection.arrange", input: { to } },
    };
    return options.arrangeMoves?.(to) === false
      ? { ...row, disabled: NOTHING_TO_ARRANGE[to] }
      : row;
  });
  const layers = options.layers;
  const label = translate("ctx.arrange");
  const icon = "stack-simple";
  if (layers === undefined) return { id: "arrange", label, icon, does: { items } };
  const moves = moveToLayerRow(layers, options.selectionLayer ?? null, nextLayerName(layers));
  return { id: "arrange", label, icon, does: { items: [...items, moves] } };
}

/**
 * The row that mirrors the selection left to right (#163), as Shift+H does on any selection but a
 * lone block that types: a design tool's Flip horizontal.
 */
const FLIP_HORIZONTAL_ROW: MenuRow = worded<MenuRow>("ctx.flipHorizontal", {
  id: "flip-horizontal",
  kbd: "Shift H",
  does: Object.freeze({
    command: "app.selection.flip",
    input: Object.freeze({ axis: "horizontal" }),
  }),
});

/**
 * The row that mirrors the selection top to bottom (#163), as Shift+V does.
 */
const FLIP_VERTICAL_ROW: MenuRow = worded<MenuRow>("ctx.flipVertical", {
  id: "flip-vertical",
  kbd: "Shift V",
  does: Object.freeze({
    command: "app.selection.flip",
    input: Object.freeze({ axis: "vertical" }),
  }),
});

/**
 * The Flip submenu (#1895): Flip horizontal and Flip vertical under one row, for a kind whose
 * interaction row declares `flip` among its kind rows (a shape), so its own rows keep the top.
 */
function flipRow(flips: readonly MenuRow[]): MenuRow {
  return { id: "flip", label: translate("ctx.flip"), does: { items: flips } };
}

/**
 * Flip horizontal and Flip vertical (#163, ADR-0218), after Arrange, for a selection whose blocks
 * that may change hold at least one of a kind that flips (a shape, an image); none otherwise, so a
 * selection of stickies offers no row that would only move them.
 */
export function flipRows(free: readonly SceneBlock[]): MenuRow[] {
  return free.some((block) => kindFlips(block.kind))
    ? [FLIP_HORIZONTAL_ROW, FLIP_VERTICAL_ROW]
    : [];
}

/**
 * Nothing to show.
 */
const EMPTY: SelectionMenu = Object.freeze({ notice: null, sections: Object.freeze([]) });

/**
 * The menu of a selection of lines alone (#44, #31), in the one order every kind shares (rule N1
 * of the interaction model, ADR-0417): the line's own rows, as `LINE_INTERACTION` declares them
 * (Add label, Line type, Line ends, Reverse direction, the connectors plugin's rows, ADR-0397),
 * then Add comment (for one line, #1901), Copy style and Paste style (#1901, once a style is
 * copied), then Delete, then Lock or Unlock. The shared rows a line cannot take (Copy, Duplicate,
 * Arrange, Info) are left out (rule N2). Lines locked in place whole (#1099) keep the same rows,
 * those that would change them dimmed "Locked"; with no plugin that edits lines on, nothing on a
 * line can be changed, so the menu is empty.
 */
export function connectorMenu(
  connectors: readonly SceneConnector[] = [],
  options: { readonly styleCopied?: boolean } = {},
): SelectionMenu {
  const lines = shownLines();
  if (lines === undefined) return EMPTY;
  if (connectors.length === 0) return held(lines.menu([], DELETE_ROW), undefined);
  const free = connectors.filter((connector) => connector.locked !== true);
  const own = lines.menu(free.length === 0 ? connectors : free, DELETE_ROW)[0] ?? [];
  const [only, second] = connectors;
  const styleRows = [
    ...(only !== undefined && second === undefined ? [lineCommentRow(only.id)] : []),
    COPY_STYLE_ROW,
    ...(options.styleCopied === true ? [PASTE_STYLE_ROW] : []),
  ];
  const sections = [
    lineKindRows(own),
    styleRows,
    [DELETE_ROW],
    [free.length === 0 ? UNLOCK_ROW : LOCK_ROW],
  ].filter((rows) => rows.length > 0);
  return held(free.length === 0 ? lockedRows(sections) : sections, undefined);
}

/**
 * The line's own rows in the order its interaction row declares, its two ends' rows joined as
 * one Line ends submenu, at most four.
 */
function lineKindRows(own: readonly MenuRow[]): MenuRow[] {
  const byId = new Map(own.map((row) => [row.id, row]));
  const ends = ["line-start", "line-end"].flatMap((id) => byId.get(id) ?? []);
  if (ends.length > 0) {
    byId.set("line-ends", {
      id: "line-ends",
      label: translate("ctx.lineEnds"),
      does: { items: ends },
    });
  }
  return LINE_INTERACTION.kindRows.flatMap((id) => byId.get(id) ?? []).slice(0, KIND_ROWS_MOST);
}

/**
 * The row that folds the selected blocks down to their title row, or unfolds them all when
 * every one is folded, as one change: the same as the toolbar's toggle.
 */
function collapseRow(blocks: readonly SceneBlock[]): MenuRow {
  const expand = blocks.length > 0 && blocks.every((block) => block.collapsed);
  return {
    id: "collapse",
    label: translate("bar.collapseOrExpand"),
    icon: "chevrons-down-up",
    kbd: "Alt C",
    does: expand
      ? { command: "board.block.expand", each: expandInputs({ blocks }) }
      : { command: "board.block.collapse", each: collapseInputs({ blocks }) },
  };
}

/**
 * Why Scale to original size is dimmed: every block it would scale is that size already.
 */
export function atOriginalSize(): string {
  return translate("ctx.atOriginalSize");
}

/**
 * The row that sets the selected blocks back to their kind's original size (#78), the reference
 * whiteboard's Scale to original size: null when no selected block's kind has one (a frame, a text
 * block), dimmed when every one that has is that size already.
 */
export function originalSizeRow(blocks: readonly SceneBlock[]): MenuRow | null {
  const sized = blocks.flatMap((block) => {
    const size = blockDefinition(block.kind)?.originalSize(block) ?? null;
    return size === null ? [] : [{ id: block.id, there: block.w === size.w && block.h === size.h }];
  });
  if (sized.length === 0) return null;
  const row: MenuRow = {
    id: "original-size",
    label: translate("ctx.scaleToOriginalSize"),
    does: { command: "board.block.original_size", input: { ids: sized.map((item) => item.id) } },
  };
  return sized.every((item) => item.there) ? { ...row, disabled: atOriginalSize() } : row;
}

/**
 * The id of the Add comment row.
 */
const COMMENT_ROW_ID = "comment";

/**
 * The row that starts a comment pinned to block `id` (#208), its card open for typing.
 */
export function commentRow(id: string): MenuRow {
  return {
    id: COMMENT_ROW_ID,
    label: translate("ctx.addComment"),
    icon: "message-square",
    does: { command: "app.comment.add", input: { block: id } },
  };
}

/**
 * The row that starts a comment pinned to line `id` at its middle (#1901), its card open for
 * typing.
 */
export function lineCommentRow(id: string): MenuRow {
  return {
    id: "comment",
    label: translate("ctx.addComment"),
    icon: "message-square",
    does: { command: "app.comment.add", input: { connector: id } },
  };
}

/**
 * The row that duplicates the selection beside it and selects the copies (#192), as Ctrl+D does.
 */
const DUPLICATE_ROW: MenuRow = worded<MenuRow>("ctx.duplicate", {
  id: "duplicate",
  icon: "plus-square",
  kbd: "Ctrl D",
  does: Object.freeze({ command: "app.selection.duplicate", input: Object.freeze({}) }),
});

/**
 * The row that copies a PNG of the selection (#197), as Ctrl+Shift+C does: the reference
 * whiteboard's Copy as image.
 */
const COPY_IMAGE_ROW: MenuRow = worded<MenuRow>("ctx.copyAsImage", {
  id: "copy-image",
  icon: "image",
  kbd: "Ctrl Shift C",
  does: Object.freeze({ command: "app.selection.copy_image", input: Object.freeze({}) }),
});

/**
 * The row that opens the export dialog on a PNG of the selection (#236): a frame's picture holds
 * what the frame holds, its hidden content included.
 */
const EXPORT_IMAGE_ROW: MenuRow = worded<MenuRow>("ctx.exportAsImage", {
  id: "export-image",
  does: Object.freeze({ command: "app.export.open", input: Object.freeze({ format: "png" }) }),
});

/**
 * The rows that open the export dialog on the selection's Markdown files and CSV tables (#2612,
 * rule N1 of the interaction model): each writes only the selected blocks and what their frames hold.
 */
const EXPORT_MARKDOWN_ROW: MenuRow = worded<MenuRow>("ctx.exportAsMarkdown", {
  id: "export-markdown",
  does: Object.freeze({ command: "app.export.open", input: Object.freeze({ format: "markdown" }) }),
});
const EXPORT_CSV_ROW: MenuRow = worded<MenuRow>("ctx.exportAsCsv", {
  id: "export-csv",
  does: Object.freeze({ command: "app.export.open", input: Object.freeze({ format: "csv" }) }),
});

/**
 * Whether a block is a table: a kind that writes a CSV file of its own, its rows (ADR-0331).
 */
function writesCsvFile(block: SceneBlock): boolean {
  const csv = blockDefinition(block.kind)?.formats.csv;
  return csv !== undefined && !("none" in csv) && csv.file !== undefined;
}

/**
 * The row that opens the Save as template dialog on the selection (#228): a frame's template holds
 * what the frame holds.
 */
const SAVE_TEMPLATE_ROW: MenuRow = worded<MenuRow>("ctx.saveAsTemplate", {
  id: "save-template",
  icon: "layout",
  does: Object.freeze({ command: "app.save_template.open", input: Object.freeze({}) }),
});

/**
 * The row that copies the selection to the system clipboard (#126), as Ctrl+C does.
 */
const COPY_ROW: MenuRow = worded<MenuRow>("ctx.copy", {
  id: "copy",
  icon: "copy",
  kbd: "Ctrl C",
  does: Object.freeze({ command: "app.selection.copy", input: Object.freeze({}) }),
});

/**
 * The row that copies the selection and removes it (#126), as Ctrl+X does, the reference
 * whiteboard's Cut (pass 8).
 */
const CUT_ROW: MenuRow = worded<MenuRow>("ctx.cut", {
  id: "cut",
  icon: "scissors",
  kbd: "Ctrl X",
  does: Object.freeze({ command: "app.selection.cut", input: Object.freeze({}) }),
});

/**
 * The row that pastes what the clipboard holds beside the selection, as Ctrl+V does, the reference
 * whiteboard's Paste (pass 8).
 */
const PASTE_ROW: MenuRow = worded<MenuRow>("ctx.paste", {
  id: "paste",
  icon: "clipboard-text",
  kbd: "Ctrl V",
  does: Object.freeze({ command: "app.board.paste", input: Object.freeze({}) }),
});

/**
 * The row that copies a link to the selected blocks (#225), as the reference whiteboard's Copy link
 * does; it has no key, since the reference whiteboard's Ctrl+Alt+Shift+C would take AltGr's
 * characters.
 */
const COPY_LINK_ROW: MenuRow = worded<MenuRow>("ctx.copyLink", {
  id: "copy-link",
  icon: "link",
  does: Object.freeze({ command: "app.selection.copy_link", input: Object.freeze({}) }),
});

/**
 * The row that opens the Link to field on the selection (#226, ADR-0119), after Arrange as
 * the reference whiteboard's Link to is; it has no key, since the reference whiteboard's Ctrl+Alt+K
 * would take AltGr's characters.
 */
const LINK_TO_ROW: MenuRow = worded<MenuRow>("bar.linkTo", {
  id: "link-to",
  icon: "link",
  does: Object.freeze({ command: "app.selection.link_to", input: Object.freeze({}) }),
});

/**
 * The row that pastes a copy of blocks where it was copied (#129), as Ctrl+Shift+V does, on the
 * selection's menu and the board's.
 */
export const PASTE_IN_PLACE_ROW: MenuRow = worded<MenuRow>("ctx.pasteInPlace", {
  id: "paste-in-place",
  kbd: "Ctrl Shift V",
  does: Object.freeze({ command: "app.board.paste_in_place", input: Object.freeze({}) }),
});

/**
 * The row that keeps the first selected block's style for Paste style (#127), as Ctrl+Alt+C does.
 */
export const COPY_STYLE_ROW: MenuRow = worded<MenuRow>("ctx.copyStyle", {
  id: "copy-style",
  icon: "palette",
  kbd: "Ctrl Alt C",
  does: Object.freeze({ command: "app.selection.copy_style", input: Object.freeze({}) }),
});

/**
 * The row that sets the style Copy style kept on the selection (#127), as Ctrl+Alt+V does; dimmed
 * with the reason before a style is copied.
 */
export const PASTE_STYLE_ROW: MenuRow = worded<MenuRow>("ctx.pasteStyle", {
  id: "paste-style",
  kbd: "Ctrl Alt V",
  does: Object.freeze({ command: "app.selection.paste_style", input: Object.freeze({}) }),
});

/**
 * The row that empties the text of the selection's blocks and keeps them (ADR-0417), as
 * Ctrl+Backspace does: the reference whiteboard's Clear content.
 */
export const CLEAR_CONTENT_ROW: MenuRow = worded<MenuRow>("ctx.clearContent", {
  id: "clear-content",
  icon: "eraser",
  kbd: "Ctrl Backspace",
  does: Object.freeze({ command: "app.selection.clear_content", input: Object.freeze({}) }),
});

/**
 * The row that forgets the last style of the selected kinds on this board (#200), so their next
 * block takes the kind's own style again.
 */
export const RESET_STYLE_ROW: MenuRow = worded<MenuRow>("ctx.resetDefaultStyle", {
  id: "reset-default-style",
  icon: "rotate-ccw",
  does: Object.freeze({ command: "app.style.reset_default", input: Object.freeze({}) }),
});

/**
 * The row that makes the one selected line's style the one new lines take (#200).
 */
export const SET_LINE_DEFAULT_ROW: MenuRow = worded<MenuRow>("ctx.setAsDefault", {
  id: "set-line-default",
  icon: "pin",
  does: Object.freeze({ command: "app.connector.set_default", input: Object.freeze({}) }),
});

/**
 * Why Paste style is dimmed before a style is copied.
 */
export function noStyleCopied(): string {
  return translate("ctx.noStyleCopied");
}

/**
 * The id of the note's Fit height to content row, which a selection of folded blocks leaves out.
 */
const FIT_HEIGHT_ROW_ID = "fit-height";

/**
 * The rows that leave the selection as it is, which someone else's lock leaves as they are.
 */
const READING_ROWS: ReadonlySet<string> = new Set([
  // A comment changes nothing about the blocks it is pinned to, as the bar's button says (#1834).
  COMMENT_ROW_ID,
  FILTER_ID,
  DETAILS_ID,
  COPY_ROW.id,
  COPY_LINK_ROW.id,
  COPY_IMAGE_ROW.id,
  EXPORT_IMAGE_ROW.id,
  SAVE_TEMPLATE_ROW.id,
  PASTE_IN_PLACE_ROW.id,
  COPY_STYLE_ROW.id,
  RESET_STYLE_ROW.id,
  SAVE_PRESET_ROW.id,
  DUPLICATE_ROW.id,
  // A reaction answers a block without changing it (ADR-0184), so a hold leaves it as it is.
  REACT_ROW_ID,
  // A comment, an export and following a link read the block (rule L3 of ADR-0417).
  "comment",
  "export",
  "paste",
  "open-board",
  "open-link",
  "play-video",
]);

/**
 * The row that locks the selection in place (#136), as Ctrl+Shift+L does: the rest of it, when
 * some of it is locked.
 */
const LOCK_ROW: MenuRow = worded<MenuRow>("bar.lock", {
  id: "lock",
  icon: "lock",
  kbd: "Ctrl Shift L",
  does: Object.freeze({ command: "app.selection.lock", input: Object.freeze({}) }),
});

/**
 * The row that frames the selection in a new frame (#74), as F with a selection does.
 */
const FRAME_ROW: MenuRow = worded<MenuRow>("ctx.createFrame", {
  id: "frame",
  icon: "frame",
  kbd: "F",
  does: Object.freeze({ command: "app.selection.frame", input: Object.freeze({}) }),
});

/**
 * The row that groups the selection (#188), as Ctrl+G does.
 */
const GROUP_ROW: MenuRow = worded<MenuRow>("bar.group", {
  id: "group",
  icon: "square-dashed-mouse-pointer",
  kbd: "Ctrl G",
  does: Object.freeze({ command: "app.selection.group", input: Object.freeze({}) }),
});

/**
 * The row that takes the selected groups apart (#188), as Ctrl+Shift+G does.
 */
const UNGROUP_ROW: MenuRow = worded<MenuRow>("bar.ungroup", {
  id: "ungroup",
  icon: "ungroup",
  kbd: "Ctrl Shift G",
  does: Object.freeze({ command: "app.selection.ungroup", input: Object.freeze({}) }),
});

/**
 * The Group and Ungroup rows `blocks` offer: Group for two or more, dimmed with the reason the
 * board would refuse them, and Ungroup when one of them is a group.
 */
function groupRows(blocks: readonly SceneBlock[]): MenuRow[] {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const refusal = groupRefusal(blocks.map((block) => block.id), (id) => byId.get(id));
  const group = blocks.length < 2
    ? []
    : [refusal === null ? GROUP_ROW : dimmed(GROUP_ROW, refusal)];
  // A selection of groups alone has Ungroup among its kind rows, first in the menu (#1822).
  const ungroup = blocks.some((block) => isGroupKind(block.kind)) &&
      !blocks.every((block) => isGroupKind(block.kind))
    ? [UNGROUP_ROW]
    : [];
  return [...group, ...ungroup];
}

/**
 * The row that unlocks a selection locked in place whole, first in its menu.
 */
const UNLOCK_ROW: MenuRow = worded<MenuRow>("bar.unlock", {
  id: "unlock",
  icon: "lock",
  kbd: "Ctrl Shift L",
  does: LOCK_ROW.does,
});

/**
 * The row that removes the selected blocks, as one change: the unlocked ones, saying so when it
 * leaves locked ones (`app.selection.remove`).
 */
const DELETE_ROW: MenuRow = worded<MenuRow>("ctx.delete", {
  id: "delete",
  icon: "trash",
  kbd: "Delete",
  danger: true,
  does: Object.freeze({ command: "app.selection.remove", input: Object.freeze({}) }),
});

/**
 * The first holder of a selected block someone else holds, or undefined.
 */
function holderOf(
  blocks: readonly SceneBlock[],
  lockedBy: (id: string) => string | undefined,
): string | undefined {
  for (const block of blocks) {
    const holder = lockedBy(block.id);
    if (holder !== undefined) return holder;
  }
  return undefined;
}

/**
 * A row dimmed with a reason, unless it is dimmed already.
 */
function dimmed(row: MenuRow, reason: string): MenuRow {
  return row.disabled === undefined ? { ...row, disabled: reason } : row;
}

/**
 * The ids of the kind rows every kind in `blocks` declares in its interaction row (rule N1,
 * group 1), in the first kind's order: a mixed selection shows only the rows all its kinds share.
 */
function declaredKindRows(blocks: readonly SceneBlock[]): readonly string[] {
  const kinds = [...new Set(blocks.map((block) => block.kind))];
  const lists = kinds.map((kind) => blockDefinition(kind)?.interaction.kindRows ?? []);
  const [first = [], ...rest] = lists;
  return first.filter((id) => rest.every((list) => list.includes(id)));
}

/**
 * The rows the shared menu makes for a kind row id, beside the ones the kinds' instances offer:
 * Collapse or expand for kinds that fold, Scale to original size while a block is not that size,
 * and the flips for a kind that flips, each alone and together as the Flip submenu. A row that
 * cannot apply is left out (rule N2).
 */
function sharedKindRows(free: readonly SceneBlock[]): Map<string, MenuRow> {
  const rows = new Map<string, MenuRow>();
  if (free.length > 0 && free.every((block) => blockDefinition(block.kind)?.fields.collapsible)) {
    rows.set("collapse", collapseRow(free));
  }
  const original = originalSizeRow(free);
  if (original !== null && original.disabled === undefined) rows.set(original.id, original);
  const flips = flipRows(free);
  for (const row of flips) rows.set(row.id, row);
  if (flips.length > 0) rows.set("flip", flipRow(flips));
  return rows;
}

/**
 * The menu's first group (rule N1): the kind's own rows, at most four, in the order its
 * interaction row declares them. A row that opens an edit opens it on one block, so it shows only
 * for one; a kind's export rows go to the Export submenu instead.
 */
function kindGroup(
  kindRows: readonly MenuRow[],
  blocks: readonly SceneBlock[],
  free: readonly SceneBlock[],
  options: SelectionMenuOptions,
): MenuRow[] {
  const candidates = sharedKindRows(free);
  const offered = !options.covers
    ? []
    : blocks.length === 1
    ? kindRows
    : kindRows.filter((row) => !("edit" in row.does));
  for (const row of offered) candidates.set(row.id, row);
  // A folded note shows its title row alone, so there is no content to fit it to (rule N2).
  if (blocks.every((block) => block.collapsed)) candidates.delete(FIT_HEIGHT_ROW_ID);
  return declaredKindRows(blocks)
    .flatMap((id) => candidates.get(id) ?? [])
    .slice(0, KIND_ROWS_MOST);
}

/**
 * The menu's style group: Copy style, Paste style once a style is kept, Clear content while a
 * block that may change holds content, then Save style as preset and Apply preset (rule N1,
 * group 4).
 */
function styleGroup(free: readonly SceneBlock[], options: SelectionMenuOptions): MenuRow[] {
  return [
    COPY_STYLE_ROW,
    ...(options.styleCopied === true ? [PASTE_STYLE_ROW] : []),
    ...(free.some(hasClearableContent) ? [CLEAR_CONTENT_ROW] : []),
    ...presetRows(options.presets),
  ];
}

/**
 * The Export submenu (rule N1): the selection as an image, as Markdown and, for a selection that
 * holds a table, as CSV (#2612), then the kind's own exports (a diagram's SVG, picture and source)
 * for one block.
 */
function exportRow(kindRows: readonly MenuRow[], blocks: readonly SceneBlock[]): MenuRow {
  const own = kindRows.filter((row) => row.id.includes(".export."));
  const csv = blocks.some(writesCsvFile) ? [EXPORT_CSV_ROW] : [];
  return {
    id: "export",
    label: translate("ctx.export"),
    icon: "download",
    does: { items: [EXPORT_IMAGE_ROW, EXPORT_MARKDOWN_ROW, ...csv, ...own] },
  };
}

/**
 * The menu's together group: Link to, Lock or Unlock, Group or Ungroup, Create frame.
 */
function togetherGroup(blocks: readonly SceneBlock[], free: readonly SceneBlock[]): MenuRow[] {
  // Framing changes every selected block's frame, so a locked one dims it; a selection locked
  // whole has every changing row dimmed "Locked" alike.
  const some = free.length > 0 && free.length < blocks.length;
  const frame = some ? dimmed(FRAME_ROW, LOCKED_FRAME) : FRAME_ROW;
  const lock = free.length === 0 ? UNLOCK_ROW : LOCK_ROW;
  return [LINK_TO_ROW, lock, ...groupRows(blocks), frame];
}

/**
 * The menu for `blocks`, the selection, with the rows its kinds offer, in the one order every
 * kind and every line shares (rule N1 of the interaction model, ADR-0417): the kind's rows, then
 * Copy, Copy link, Copy as image, Duplicate, Delete | Add comment | Copy style, Paste style, Clear
 * content, Save style as preset, Apply preset | Collapse flow, Expand flow | Arrange | Link to, Lock, Group, Create frame | Save as template, Export | Info. A row
 * that cannot apply is left out; a selection locked whole keeps the same rows, Lock reading
 * Unlock and every row that would change it dimmed "Locked" (rule L3).
 */
export function selectionMenu(
  kindRows: readonly MenuRow[],
  blocks: readonly SceneBlock[],
  options: SelectionMenuOptions,
): SelectionMenu {
  if (blocks.length === 0) return EMPTY;
  // A block whose plugin is off is a read-only placeholder (#1561): it is locked, unlocked or
  // deleted as a whole, and nothing else in the menu reaches it. A later version's (#1570) is too,
  // but never deleted: this build cannot read it whole, so an undo could not bring it back. A
  // block of a plugin below the vault's floor (ADR-0408 §2) is kept as it is for the same reason,
  // and the board's gate refuses its deletion.
  if (blocks.some((block) => isForeignBlock(block) || kindNeedsUpdate(block.kind))) {
    return placeholderMenu(blocks, false);
  }
  if (blocks.some((block) => !kindIsShown(block.kind))) return placeholderMenu(blocks, true);
  const free = blocks.filter((block) => !block.locked);
  const details = detailsMenuRow(blocks);
  // A comment is pinned to one card (#208), as the reference whiteboard's Add comment is: for
  // several blocks the first card in paint order (#1834); a frame takes none.
  const pinned = firstInPaintOrder(
    blocks.filter((block) => blockDefinition(block.kind)?.layer === "card"),
  );
  const comment = options.covers && pinned !== undefined ? [commentRow(pinned.id)] : [];
  const sections = [
    kindGroup(kindRows, blocks, free.length === 0 ? blocks : free, options),
    [COPY_ROW, CUT_ROW, PASTE_ROW, COPY_LINK_ROW, COPY_IMAGE_ROW, DUPLICATE_ROW, DELETE_ROW],
    comment,
    styleGroup(free.length === 0 ? blocks : free, options),
    foldRows(free, options.leadsOn),
    [arrangeRow(options)],
    togetherGroup(blocks, free),
    [SAVE_TEMPLATE_ROW, exportRow(blocks.length === 1 ? kindRows : [], blocks)],
    details === null ? [] : [details],
  ].filter((rows) => rows.length > 0);
  const locked = free.length === 0 ? lockedRows(sections) : sections;
  return held(locked, holderOf(blocks, options.lockedBy));
}

/**
 * A selection locked in place whole (rule L3): the same rows, every one that would change it
 * dimmed "Locked", so the person learns why it does not run; Unlock and the rows that only read
 * it stay.
 */
function lockedRows(sections: MenuSections): MenuSections {
  const reason = translate("ctx.locked");
  return sections.map((rows) =>
    rows.map((row) =>
      READING_ROWS.has(row.id) || row.id === UNLOCK_ROW.id ? row : dimmed(row, reason)
    )
  );
}

/**
 * The menu of a selection holding a placeholder: Lock, or Unlock for a selection locked whole, and
 * Delete while a block of it is free and `deletes` says the placeholders may be deleted.
 */
function placeholderMenu(blocks: readonly SceneBlock[], deletes: boolean): SelectionMenu {
  const whole = blocks.every((block) => block.locked);
  if (whole) return { notice: null, sections: [[UNLOCK_ROW]] };
  return { notice: null, sections: deletes ? [[LOCK_ROW], [DELETE_ROW]] : [[LOCK_ROW]] };
}

/**
 * The menu of `sections`, under a dimmed first line naming who else holds part of the selection,
 * when someone does.
 */
function held(
  all: MenuSections,
  holder: string | undefined,
): SelectionMenu {
  // A row of a plugin that is off, or one making a hidden kind, is not offered (#1560).
  const sections = shownMenuSections(all);
  if (holder === undefined) return { notice: null, sections };
  // Every row that changes or edits the selection waits for the lock to end; a copy does not.
  const reason = translate("bar.heldBy", { holder });
  return {
    notice: reason,
    sections: sections.map((rows) =>
      rows.map((row) => READING_ROWS.has(row.id) ? row : dimmed(row, reason))
    ),
  };
}
