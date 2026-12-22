/**
 * @module
 * Toolbar sections more than one kind may offer, each declared once so every kind that offers it
 * offers the same shape (block-modules.md, The context toolbar). A section here is only a
 * declaration: a kind's view lists the ones it offers, and the toolbar shows a shared section once
 * for a selection whose every kind offers it.
 */
import { translate } from "../../language.ts";
import type {
  ControlChoice,
  ControlEnabled,
  ControlState,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "./contract.ts";
import { LAYOUT_CHOICES } from "./layoutMenu.ts";
import { worded } from "./worded.ts";

/**
 * Where the sections sit on the bar, left to right, in the reference whiteboard's order (ADR-0076):
 * Filter for a selection of several kinds (#56), a table's selected cell's column and row, then how
 * the table is shown and adding to it (#1410), what the block is (a shape's type, a frame's name
 * and format), its font and size, its text's style, bold to strikethrough, the alignment, lists and
 * Link to, its look (text color, border, fill), then what it holds (a frame's Hide contents and
 * Fit to contents), then folding it, what it says (Show author, Add tag) and the reaction button
 * (#232), Group or Ungroup (#188), Add comment for one block (#208), Lock or Unlock (#136) and
 * Ask an agent (#107), last before More: the one order of every kind's bar, from the reference
 * whiteboard's sticky bar (parity/rail/sticky.md, ADR-0461 addendum). Kept in one place, and a test
 * holds every kind to it, so two kinds never collide by accident and none places a section ad hoc.
 * While a block is edited (#203) its text sections sit in the same text order, then the text's
 * color and highlight (#211), which join in the appearance group at `textColor` and `highlight`. A
 * line's bar sits in the same order (ADR-0459): its kind's controls (caps, reverse, line type, Add
 * object at the end), its text, its color dot and Line style, Comment, then Lock.
 */
export const SECTION_ORDER = Object.freeze({
  filter: 5,
  tableCell: 6,
  tableView: 7,
  tableAdd: 7.5,
  picture: 8,
  shapeType: 9,
  switchType: 10,
  name: 10,
  format: 11,
  link: 12,
  lineCaps: 13,
  lineInsert: 13.5,
  lineStyle: 14,
  lineText: 20,
  lineColor: 40,
  lineStroke: 41,
  font: 20,
  fontSize: 21,
  textStyle: 22,
  marks: 25,
  italic: 26,
  underline: 27,
  strike: 28,
  textWidth: 29,
  align: 30,
  lists: 31,
  textLink: 32,
  linkTo: 33,
  textColor: 40,
  highlight: 43,
  border: 41,
  corners: 41.5,
  fill: 42,
  author: 43,
  content: 50,
  clip: 51,
  fit: 52,
  selectContents: 54,
  collapse: 55,
  tags: 56,
  react: 57,
  layout: 80,
  group: 88,
  comment: 93,
  lock: 94,
  solveHelp: 94.5,
  ask: 95,
});

/**
 * The groups the bar draws between full-height rules, in the owner's settled order: shape, font,
 * text style, appearance, what a frame holds, then each of the rest on its own; bold to
 * strikethrough are a group of their own (#203).
 */
export const SECTION_GROUP = Object.freeze({
  shape: "shape",
  font: "font",
  text: "text",
  appearance: "appearance",
  // Bold to strikethrough, the alignment, the lists and Link to are one group, as the reference
  // whiteboard's Bold, Align and Insert link are (parity/rail/sticky.md, ADR-0461 addendum).
  marks: "text",
  // What a block says about itself and its people: Show author, Add tag and the reaction button.
  content: "content",
  contents: "contents",
  line: "line",
  table: "table",
  tableCell: "tableCell",
});

/**
 * On when every block is folded, off when none is, and mixed in between.
 */
export function collapsedState(selection: SelectionView): ControlState {
  const blocks = selection.blocks;
  if (blocks.length === 0) return undefined;
  let folded = 0;
  for (const block of blocks) if (block.collapsed) folded++;
  if (folded === 0) return false;
  return folded === blocks.length ? true : "mixed";
}

/**
 * The input that folds the selected blocks not folded yet, as one change: none when every one is
 * folded already. A mixed selection folds, as the reference whiteboard's toggle sets every block to
 * the same value.
 */
export function collapseInputs(
  selection: SelectionView,
): readonly { readonly ids: readonly string[] }[] {
  const ids: string[] = [];
  for (const block of selection.blocks) if (!block.collapsed) ids.push(block.id);
  return ids.length === 0 ? [] : [{ ids }];
}

/**
 * The input that unfolds every selected block, as one change; what the toggle runs once every
 * block is folded.
 */
export function expandInputs(
  selection: SelectionView,
): readonly { readonly ids: readonly string[] }[] {
  const ids = selection.blocks.map((block) => block.id);
  return ids.length === 0 ? [] : [{ ids }];
}

/**
 * Folding the selected cards down to their title row, or unfolding them: a toggle, mixed when
 * some are folded.
 */
export const COLLAPSE_SECTION: ToolbarSection = Object.freeze({
  id: "collapse",
  order: SECTION_ORDER.collapse,
  priority: 20,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.collapseOrExpand", {
      id: "collapse",
      kind: "toggle",
      icon: "chevrons-down-up",
      shortcut: "Alt C",
      action: Object.freeze({
        command: "board.block.collapse",
        inputs: collapseInputs,
        whenOn: Object.freeze({ command: "board.block.expand", inputs: expandInputs }),
      }),
      state: collapsedState,
      enabled: () => true,
    }),
  ]),
});

/**
 * A note's or a sticky's text, with the caret at its end.
 */
const TEXT_AT_END = Object.freeze({ field: "text", entry: "end" } as const);

/**
 * Editing the one selected note or sticky where it sits, as Enter does (#54): its text opens with
 * the caret at its end. A selection of several shows it dimmed, asking for one block.
 */
export const EDIT_TEXT_SECTION: ToolbarSection = Object.freeze({
  id: "edit",
  order: SECTION_ORDER.name,
  priority: 12,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.edit", {
      id: "edit",
      kind: "button",
      icon: "pencil",
      shortcut: "Enter",
      action: Object.freeze({ edit: TEXT_AT_END }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * Every selected block's id, as one input naming them all.
 */
function idsOf(selection: SelectionView): string[] {
  return selection.blocks.map((block) => block.id);
}

/**
 * Distribute's rows below three blocks: dimmed, saying why.
 */
function threeOrMore(selection: SelectionView): ControlEnabled {
  return selection.blocks.length >= 3 ? true : { reason: translate("bar.selectThreeOrMore") };
}

/**
 * The key each align and distribute choice names (#1307), by its edge or axis: a key's name is
 * the same in every language, so it is kept out of the builders' arguments, which the i18n gate
 * reads as words.
 */
const LAYOUT_KEYS: Readonly<Record<string, string>> = Object.freeze({
  left: "Alt A",
  center: "Alt H",
  right: "Alt D",
  top: "Alt W",
  middle: "Alt V",
  bottom: "Alt S",
  horizontal: "Alt Shift H",
  vertical: "Alt Shift V",
});

/**
 * One align choice: a row naming the edge and its key (#1307), running `board.block.align` on
 * every selected block.
 */
function alignChoice(edge: string, icon: string): ControlChoice {
  const shortcut = LAYOUT_KEYS[edge];
  const shape: Omit<ControlChoice, "label"> = {
    id: `align.${edge}`,
    icon,
    ...(shortcut === undefined ? {} : { shortcut }),
    command: "board.block.align",
    inputs: (selection: SelectionView) => [{ ids: idsOf(selection), edge }],
  };
  return worded<ControlChoice>("bar.choice", shape, { word: edge });
}

/**
 * One distribute choice and its key (#1307), needing three blocks.
 */
function distributeChoice(axis: string, icon: string): ControlChoice {
  const shortcut = LAYOUT_KEYS[axis];
  const shape: Omit<ControlChoice, "label"> = {
    id: `distribute.${axis}`,
    icon,
    ...(shortcut === undefined ? {} : { shortcut }),
    command: "board.block.distribute",
    inputs: (selection: SelectionView) => [{ ids: idsOf(selection), axis }],
    enabled: threeOrMore,
  };
  return worded<ControlChoice>("bar.choice", shape, { word: axis });
}

/**
 * One Match size choice (#1737, design specification 4.21): every selected block after the first
 * takes the first's width, height or both, with `board.block.match_size`.
 */
function matchChoice(
  words: "bar.matchWidth" | "bar.matchHeight" | "bar.matchSize",
  dimension: string,
  icon: string,
): ControlChoice {
  return worded<ControlChoice>(words, {
    id: `match.${dimension}`,
    icon,
    listed: true,
    command: "board.block.match_size",
    inputs: (selection: SelectionView) => [{ ids: idsOf(selection), dimension }],
  });
}

/**
 * Lining up two or more selected blocks of any kinds (#89), as the reference whiteboard's Align and
 * a design tool's Tidy up: the six edges and middles, distributing across and down (each row
 * showing the reference whiteboard's Alt key that does the same, #1307), Tidy up, or moving apart
 * the blocks that overlap (#554); then Layout, laying them out by their connectors as a flow
 * (#551), a tree or a mind map, each in a submenu of its directions where it has some, or spreading
 * them out (#552) (#1264,
 * `layoutMenu.ts`). Each is one change. The Match size choices are held back for the MVP
 * (ADR-0421, `arranging.matchSize`): the page filter drops them while it is held.
 */
export const ALIGN_SECTION: ToolbarSection = Object.freeze({
  id: "layout.align",
  order: SECTION_ORDER.layout,
  priority: 19,
  mode: "block",
  minBlocks: 2,
  controls: Object.freeze([
    worded<ToolbarControl>("bar.align", {
      id: "align",
      kind: "menu",
      icon: "align-left",
      // The reference whiteboard's two rows of four (#1737, design specification 4.21): start,
      // center, end and distribute across, then top, middle, bottom and distribute down; under a
      // rule, Tidy up, Match size and Remove overlaps as labeled rows.
      action: Object.freeze({
        shows: "tiles",
        choices: Object.freeze([
          alignChoice("left", "align-left"),
          alignChoice("center", "text-align-center"),
          alignChoice("right", "text-align-end"),
          distributeChoice("horizontal", "columns-3"),
          alignChoice("top", "align-top"),
          alignChoice("middle", "align-middle"),
          alignChoice("bottom", "align-bottom"),
          distributeChoice("vertical", "rows-3"),
          worded<ControlChoice>("bar.tidyUp", {
            id: "tidy",
            icon: "layout-grid",
            listed: true,
            command: "board.block.tidy",
            inputs: (selection: SelectionView) => [{ ids: idsOf(selection) }],
          }),
          matchChoice("bar.matchWidth", "width", "arrows-left-right"),
          matchChoice("bar.matchHeight", "height", "arrows-down-up"),
          matchChoice("bar.matchSize", "both", "maximize-2"),
          worded<ControlChoice>("bar.removeOverlaps", {
            id: "layout.separate",
            icon: "move",
            listed: true,
            command: "board.block.separate",
            inputs: (selection: SelectionView) => [{ ids: idsOf(selection) }],
          }),
        ]),
      }),
      state: () => undefined,
      enabled: () => true,
    }),
    worded<ToolbarControl>("bar.layout", {
      id: "layout",
      kind: "menu",
      icon: "workflow",
      action: Object.freeze({ shows: "icon", choices: LAYOUT_CHOICES }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * The lock section's id, which a selection with an unlocked block shows at the end of the bar
 * (#136).
 */
export const LOCK_SECTION_ID = "lock";

/**
 * The unlock section's id, which a selection locked in place whole shows alone (#136).
 */
export const UNLOCK_SECTION_ID = "unlock";

/**
 * The input that locks the selection's unlocked blocks, as one change.
 */
function lockInputs(
  selection: SelectionView,
): readonly { readonly ids: readonly string[] }[] {
  const ids = [
    ...selection.blocks.flatMap((block) => block.locked ? [] : [block.id]),
    // A selected line locks with the blocks (#1099).
    ...(selection.connectors ?? []).flatMap((line) => line.locked === true ? [] : [line.id]),
  ];
  return ids.length === 0 ? [] : [{ ids }];
}

/**
 * The input that unlocks every selected block and line, as one change.
 */
function unlockInputs(
  selection: SelectionView,
): readonly { readonly ids: readonly string[] }[] {
  const ids = [
    ...selection.blocks.map((block) => block.id),
    ...(selection.connectors ?? []).map((line) => line.id),
  ];
  return ids.length === 0 ? [] : [{ ids }];
}

/**
 * Locking the selection in place (#136): Lock runs `board.block.lock` on its unlocked blocks, as
 * Ctrl+Shift+L does. Every kind offers it, at the end of the bar.
 */
export const LOCK_SECTION: ToolbarSection = Object.freeze({
  id: LOCK_SECTION_ID,
  order: SECTION_ORDER.lock,
  priority: 30,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.lock", {
      id: "lock",
      kind: "button",
      icon: "lock",
      shortcut: "Ctrl Shift L",
      action: Object.freeze({
        command: "board.block.lock",
        inputs: lockInputs,
      }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * Link to (#226, ADR-0119): the link button opens the Link to field above the selection, as the
 * menu's Link to does. Stickies and shapes offer it, as the reference whiteboard's do.
 */
export const LINK_SECTION: ToolbarSection = Object.freeze({
  id: "link-to",
  order: SECTION_ORDER.linkTo,
  priority: 22,
  group: SECTION_GROUP.text,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.linkTo", {
      id: "link-to",
      kind: "button",
      icon: "link",
      action: Object.freeze({ command: "app.selection.link_to", inputs: () => [{}] }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * Grouping the selection (#188, ADR-0126): one button, shown for two or more blocks of kinds
 * that can be grouped, runs `app.selection.group` as Ctrl+G does.
 */
export const GROUP_SECTION: ToolbarSection = Object.freeze({
  id: "group",
  order: SECTION_ORDER.group,
  priority: 24,
  mode: "block",
  minBlocks: 2,
  controls: Object.freeze([
    worded<ToolbarControl>("bar.group", {
      id: "group",
      kind: "button",
      icon: "square-dashed-mouse-pointer",
      shortcut: "Ctrl G",
      action: Object.freeze({ command: "app.selection.group", inputs: () => [{}] }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * Unlocking a selection locked in place whole (#136): the closed padlock, labeled Unlock, runs
 * `board.block.unlock` with one click, as Ctrl+Shift+L does. It is the whole bar then, before
 * More.
 */
export const UNLOCK_SECTION: ToolbarSection = Object.freeze({
  id: UNLOCK_SECTION_ID,
  order: SECTION_ORDER.lock,
  priority: 100,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.unlock", {
      id: "unlock",
      kind: "button",
      icon: "lock",
      shortcut: "Ctrl Shift L",
      action: Object.freeze({
        command: "board.block.unlock",
        inputs: unlockInputs,
      }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});
