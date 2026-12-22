/**
 * @module
 * The board's own menu, for a right-click on the empty board or Shift F10 with nothing selected
 * (#77): Paste here, at the point clicked (#126), and Paste in place (#129) | Select all | Add,
 * a submenu with each kind "here" at the point clicked, from the kinds' views, then New sub
 * board and Link a board | Zoom to fit, Zoom to 100% | Import, Export board | Keyboard shortcuts
 * (#185) | Unlock all, while any block is locked in place (#136). The view group ends with Set
 * start view, and Clear start view while the board has one (#158). Snap to grid lives in the title bar's board menu, under
 * View, Grid and under Preferences (#148). Selecting, the view and the import and export dialogs
 * run their view commands (ADR-0051); adding runs `board.block.add`.
 */
import type { Point, Rect } from "@notorious/canvas";
import type { BlockKindView, MenuRow } from "./shared/contract.ts";
import { translate, worded } from "./shared/worded.ts";
import { type MenuSections, PASTE_IN_PLACE_ROW } from "./selectionMenu.ts";
import { kindNoun } from "./shared/kindNoun.ts";
import { shownMenuSections } from "./pluginRows.ts";

/**
 * What the board's menu depends on: where it was opened on the board and how many blocks the
 * board holds.
 */
export interface BoardMenuState {
  readonly at: Point;
  readonly blocks: number;
  /**
   * How many blocks are locked in place; Unlock all shows while any is.
   */
  readonly locked: number;
  /**
   * The board rectangle on screen as the menu opened, which Set start view saves; null before
   * the board is drawn, when the row is not offered.
   */
  readonly view?: Rect | null;
  /**
   * Whether the board has a start view; Clear start view shows while it does (ADR-0088).
   */
  readonly startView?: boolean;
}

/**
 * The Add submenu: each kind, added with its center at the point, keyed by its tool's key, then
 * the ways to make a kind with no tool of its own (a board link's New sub board and Link a
 * board), each running its command at the point.
 */
function addRows(views: readonly BlockKindView[], at: Point): MenuRow[] {
  const makes = views.flatMap((view) => view.makes).map((row): MenuRow => ({
    id: `make.${row.id}`,
    label: row.label,
    icon: row.icon,
    does: { command: row.command, input: { at } },
  }));
  return [...kindRows(views, at), ...makes];
}

/**
 * Each kind with an add tool, added with its center at the point.
 */
function kindRows(views: readonly BlockKindView[], at: Point): MenuRow[] {
  // A kind with no add tool of its own (a board link) is made through its own rows, and a kind
  // drawn from points (a drawing, #167) only by its tool's line: neither is added at a point. A
  // Mermaid diagram is added here like the others (#1433): the submenu then passes the ten rows
  // the kit's menu shows whole and scrolls, and its tab stop gives the keyboard its scroll.
  return views.flatMap((view): MenuRow[] => {
    const tool = view.tool;
    if (tool === null || view.definition.fields.points === true) return [];
    const noun = kindNoun(view.kind, "title");
    return [{
      id: `add.${view.kind}`,
      label: translate("ctx.addHere", {
        noun,
      }),
      icon: tool.icon,
      // A menu names a chord with spaces ("Shift M"), a tool's key with plus signs ("Shift+M").
      kbd: tool.key.replaceAll("+", " "),
      does: { view: "add", kind: view.kind, at },
    }];
  });
}

/**
 * The board's Import, Templates and Export board rows, which open their dialogs.
 */
const FILE_ROWS: readonly MenuRow[] = Object.freeze([
  worded<MenuRow>("ctx.import", {
    id: "import",
    icon: "upload",
    does: Object.freeze({ command: "app.import.open", input: Object.freeze({}) }),
  }),
  worded<MenuRow>("ctx.templates", {
    id: "templates",
    icon: "layout-dashboard",
    does: Object.freeze({ command: "app.templates.open", input: Object.freeze({}) }),
  }),
  worded<MenuRow>("ctx.exportBoard", {
    id: "export",
    icon: "download",
    kbd: "Ctrl Shift E",
    does: Object.freeze({ command: "app.export.open", input: Object.freeze({}) }),
  }),
]);

/**
 * The row that opens the keyboard shortcuts sheet (#185).
 */
const SHORTCUTS_ROW: MenuRow = worded<MenuRow>("ctx.keyboardShortcuts", {
  id: "shortcuts",
  icon: "keyboard",
  kbd: "F1",
  does: Object.freeze({ command: "app.help.shortcuts", input: Object.freeze({}) }),
});

/**
 * The row that unlocks every block locked in place on the board, as one change (#136).
 */
const UNLOCK_ALL_ROW: MenuRow = worded<MenuRow>("ctx.unlockAll", {
  id: "unlock-all",
  icon: "lock",
  does: Object.freeze({ command: "board.block.unlock_all", input: Object.freeze({}) }),
});

/**
 * Set start view, saving the rectangle on screen, and Clear start view while the board has one
 * (#158, ADR-0088).
 */
function startViewRows(state: BoardMenuState): MenuRow[] {
  const rows: MenuRow[] = [];
  const view = state.view ?? null;
  if (view !== null) {
    rows.push({
      id: "start-view-set",
      label: translate("ctx.setStartView"),
      icon: "home",
      does: { command: "board.startview.set", input: { rect: view } },
    });
  }
  if (state.startView === true) {
    rows.push({
      id: "start-view-clear",
      label: translate("ctx.clearStartView"),
      does: { command: "board.startview.clear", input: {} },
    });
  }
  return rows;
}

/**
 * The board's menu, in groups.
 */
export function boardMenu(views: readonly BlockKindView[], state: BoardMenuState): MenuSections {
  // Each group's rows, in the research's order for the empty board's menu.
  const empty = !(state.blocks > 0);
  const selectAll: MenuRow = {
    id: "select-all",
    label: translate("ctx.selectAll"),
    kbd: "Ctrl A",
    ...(empty ? { disabled: translate("ctx.boardEmpty") } : {}),
    does: { command: "board.selection.all", input: {} },
  };
  const add: MenuRow = {
    id: "add",
    label: translate("ctx.add"),
    icon: "plus",
    does: { items: addRows(views, state.at) },
  };
  const view: MenuRow[] = [
    {
      id: "fit",
      label: translate("ctx.zoomToFit"),
      icon: "maximize",
      kbd: "Shift 1",
      does: { command: "app.view.fit", input: {} },
    },
    {
      id: "zoom-100",
      label: translate("ctx.zoomTo100"),
      kbd: "Ctrl 0",
      does: { command: "app.view.zoom_to", input: { zoom: 1 } },
    },
  ];
  const paste: MenuRow = {
    id: "paste",
    label: translate("ctx.pasteHere"),
    kbd: "Ctrl V",
    does: { command: "app.board.paste", input: { at: state.at } },
  };
  // A comment pinned where the board was right-clicked (#208).
  const comment: MenuRow = {
    id: "comment",
    label: translate("ctx.addComment"),
    icon: "message-square",
    does: { command: "app.comment.add", input: { at: state.at } },
  };
  const sections = [
    [paste, PASTE_IN_PLACE_ROW],
    [selectAll],
    [add, comment],
    [...view, ...startViewRows(state)],
    FILE_ROWS,
    [SHORTCUTS_ROW],
  ];
  // A row of a plugin that is off, or adding a hidden kind, is not offered (#1560).
  return shownMenuSections(state.locked > 0 ? [...sections, [UNLOCK_ALL_ROW]] : sections);
}
