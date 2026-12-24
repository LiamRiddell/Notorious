/**
 * @module
 * The board menu behind the title bar's More button (ADR-0046, #148), in the reference whiteboard's
 * order: Board, Edit, View, Preferences and Help, each a submenu. The rows are the app's own, built
 * here from the board menu's view, so every row is a registered command or something the title bar
 * does to the board shown; a row that cannot run now is drawn dimmed with the reason under it. Cut,
 * Copy and Paste run the clipboard's view commands, as the block menu's rows do (ADR-0069).
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["BoardMenuView: the board store and the preferences"] --> ITEMS["boardMenuItems: the kit Menu's rows"]
 *   ROW["A row chosen"] --> READ["boardMenuChoice: the row's value, read"]
 *   READ --> ACTION{"boardMenuAction"}
 *   ACTION -->|"page"| PAGE["The board's page runner: a view or history command"]
 *   ACTION -->|"core"| CORE["The core: app.preference.set"]
 *   ACTION -->|"board"| BOARD["Rename, Duplicate, Board details, Show in File Explorer, Delete board"]
 *   ACTION -->|"null"| NOTHING["A dimmed row, or anything else: nothing"]
 * ```
 */
import type { HistoryDepth } from "@notorious/protocol";
import { stepControl } from "./historyDepth.ts";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { boolean, check, ownField, text } from "@notorious/validation";
import { APP_KEY_MAP } from "./keyboard/appKeys.ts";
import type { PageCall } from "./toolSlots.ts";
import type { BoardBackgroundName } from "@notorious/protocol";
import { backgroundCalls, backgroundRows } from "./boardBackgroundMenu.ts";
import { translate } from "./language.ts";
import { commandIsShown, featureChoiceIsOn } from "./blocks/pluginRows.ts";
import { pluginMenuCall, pluginViewMenuItems } from "./plugins/pageComposition.ts";

/**
 * What the board menu shows about the board on screen and the person's settings.
 */
export interface BoardMenuView {
  /**
   * How the grid is drawn: dots, lines, or none (G switches it, #149).
   */
  readonly grid: "dots" | "lines" | "none";
  /**
   * Whether moved blocks snap to the grid.
   */
  readonly snap: boolean;
  /**
   * The board's background (#222): the name of one of eleven, or null for the theme's own ground;
   * Default when absent. Board, Background color checks it.
   */
  readonly background?: BoardBackgroundName | null;
  /**
   * Whether the minimap shows (M).
   */
  readonly minimap: boolean;
  /**
   * Whether the Layers panel is open (#140); closed when absent.
   */
  readonly layers?: boolean;
  /**
   * Whether the comment pins are drawn (#209); shown when absent.
   */
  readonly comments?: boolean;
  /**
   * Whether the Comments panel is open (#209); closed when absent.
   */
  readonly commentsPanel?: boolean;
  /**
   * Whether the Frames panel is open (#104); closed when absent.
   */
  readonly frames?: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /**
   * What the next undo and redo would take, when the core names them (#1738): Undo and Redo then
   * read "Undo Move blocks"; left out, they read plain.
   */
  readonly undoLabel?: string | undefined;
  readonly redoLabel?: string | undefined;
  /**
   * How many blocks are selected.
   */
  readonly selected: number;
  /**
   * The theme the person chose.
   */
  readonly theme: "light" | "dark" | "system";
  /**
   * How the wheel is read (Mouse or trackpad); "auto" when absent.
   */
  readonly navigation?: "auto" | "mouse" | "trackpad";
  /**
   * Whether collaborators' cursors show; shown when absent.
   */
  readonly cursors?: boolean;
  /**
   * Whether moved blocks line up with the others (Align objects); on when absent.
   */
  readonly alignment?: boolean;
  /**
   * Whether being brought to another person's view moves this one (#184); on when absent.
   */
  readonly bringing?: boolean;
  /**
   * Whether the selection toolbar shows on every selection (#101); on when absent, off when it
   * shows only from the keyboard.
   */
  readonly toolbarOnSelect?: boolean;
  /**
   * Whether misspelled words are underlined in the text being edited (Check spelling, #212);
   * on when absent.
   */
  readonly spelling?: boolean;
  /**
   * Whether releasing a dragged block joins it to the block nearest it (Connect blocks brought
   * close, #508); off when absent.
   */
  readonly proximityConnect?: boolean;
  /**
   * Whether a pen stroke that is clearly a shape, a line or a scribble becomes that (Smart
   * drawing, #168); off when absent.
   */
  readonly smartDrawing?: boolean;
  /**
   * Whether File Explorer can be opened here; Show in File Explorer is dimmed otherwise.
   */
  readonly explorer?: boolean;
}

/**
 * What a row of the board menu does.
 */
export type BoardMenuAction =
  /**
   * A command the board's page runner runs: a view command, or undo and redo.
   */
  | { readonly kind: "page"; readonly call: PageCall }
  /**
   * A command the core runs for the whole app: a preference.
   */
  | { readonly kind: "core"; readonly call: PageCall }
  /**
   * Something the title bar does to the board shown: rename it in place, copy it beside itself,
   * show its details or its folder in File Explorer, or delete it (to Recently deleted), each
   * through the vault's and the core's commands.
   */
  | {
    readonly kind: "board";
    readonly does: "rename" | "duplicate" | "details" | "reveal" | "delete";
  };

/**
 * A row chosen in the board menu: its value, and the new state of a switch or radio row.
 */
export interface BoardMenuChoice {
  readonly value: string;
  readonly checked?: boolean;
}

/**
 * A page command for a row.
 */
function page(command: string, input: unknown = {}): BoardMenuAction {
  return { kind: "page", call: { command, input } };
}

/**
 * A row that sets one of this device's preferences through the core.
 */
function preference(name: string, value: string): BoardMenuAction {
  return { kind: "core", call: { command: "app.preference.set", input: { name, value } } };
}

/**
 * What one row does, given the board menu's view and a switch or radio row's new state; null for a
 * row that is drawn dimmed and runs nothing now.
 */
type RowAction = (view: BoardMenuView, checked: boolean | undefined) => BoardMenuAction | null;

/**
 * A switch row's new state: the state reported, else the opposite of the state shown.
 */
function flipped(checked: boolean | undefined, shown: boolean): boolean {
  return checked ?? !shown;
}

/**
 * The menu zooms about the middle of the view: the pointer is on the menu, not the board.
 */
const MIDDLE = Object.freeze({ anchor: "center" });

/**
 * Every row the menu draws, by its value, with what it does given the board menu's view and the
 * switch row's new state. A `Map`, so `__proto__` names nothing.
 */
const ROWS: ReadonlyMap<string, RowAction> = new Map<string, RowAction>([
  ["board.rename", () => ({ kind: "board", does: "rename" })],
  ["board.duplicate", () => ({ kind: "board", does: "duplicate" })],
  // Each Background color row sets that background, or Default clears it (#222).
  ...[...backgroundCalls()].map(([value, call]): [string, RowAction] => [
    value,
    () => ({ kind: "page", call }),
  ]),
  // Each Export as row opens the dialog on its own format (#3855); the dialog still lets it change.
  ["board.export.markdown", () => page("app.export.open", { format: "markdown" })],
  ["board.export.json-canvas", () => page("app.export.open", { format: "canvas" })],
  // History opens the panel, and is dimmed while the plugin is off (`historyPanelRow`, #3999).
  [
    "board.history",
    () =>
      commandIsShown("app.history.toggle") ? page("app.history.toggle", { visible: true }) : null,
  ],
  ["board.details", () => ({ kind: "board", does: "details" })],
  ["board.reveal", () => ({ kind: "board", does: "reveal" })],
  ["board.delete", () => ({ kind: "board", does: "delete" })],
  ["edit.undo", () => page("board.history.undo")],
  ["edit.redo", () => page("board.history.redo")],
  // The clipboard's rows make the browser's own events, as the block menu's do (ADR-0069).
  ["edit.cut", () => page("app.selection.cut")],
  ["edit.copy", () => page("app.selection.copy")],
  ["edit.paste", () => page("app.board.paste")],
  ["edit.duplicate", () => page("app.selection.duplicate")],
  ["edit.select-all", () => page("board.selection.all")],
  ["edit.select-inverse", () => page("board.selection.invert")],
  ["view.grid.none", () => page("app.view.grid", { style: "none" })],
  ["view.grid.lines", () => page("app.view.grid", { style: "lines" })],
  ["view.grid.dots", () => page("app.view.grid", { style: "dots" })],
  [
    "view.snap",
    (view, checked) => page("app.view.snap_to_grid", { on: flipped(checked, view.snap) }),
  ],
  [
    "view.minimap",
    (view, checked) => page("app.view.minimap", { visible: flipped(checked, view.minimap) }),
  ],
  [
    "view.layers",
    (view, checked) =>
      page("app.layers.toggle", { visible: flipped(checked, view.layers === true) }),
  ],
  [
    "view.comments",
    (view, checked) =>
      page("app.comments.toggle", {
        visible: flipped(checked, view.comments !== false),
      }),
  ],
  [
    "view.commentsPanel",
    (view, checked) =>
      page("app.comments.panel", {
        visible: flipped(checked, view.commentsPanel === true),
      }),
  ],
  [
    "view.frames",
    (view, checked) =>
      page("app.frames.toggle", { visible: flipped(checked, view.frames === true) }),
  ],
  [
    "view.cursors",
    (view, checked) =>
      preference("cursors", flipped(checked, view.cursors !== false) ? "shown" : "hidden"),
  ],
  ["view.present", () => page("app.view.present")],
  ["view.zoom.in", () => page("app.view.zoom_in", MIDDLE)],
  ["view.zoom.out", () => page("app.view.zoom_out", MIDDLE)],
  ["view.zoom.fit", () => page("app.view.fit")],
  ["view.zoom.selection", () => page("app.view.fit_selection")],
  ["view.zoom.100", () => page("app.view.zoom_to", { zoom: 1 })],
  ["preferences.theme.light", () => preference("theme", "light")],
  ["preferences.theme.dark", () => preference("theme", "dark")],
  ["preferences.theme.system", () => preference("theme", "system")],
  ["preferences.navigation.auto", () => preference("navigation", "auto")],
  ["preferences.navigation.mouse", () => preference("navigation", "mouse")],
  ["preferences.navigation.trackpad", () => preference("navigation", "trackpad")],
  [
    "preferences.alignment",
    (view, checked) =>
      preference("alignment", flipped(checked, view.alignment !== false) ? "on" : "off"),
  ],
  [
    "preferences.bringing",
    (view, checked) =>
      preference("bringing", flipped(checked, view.bringing !== false) ? "follow" : "ignore"),
  ],
  [
    "preferences.toolbar",
    (view, checked) =>
      preference(
        "toolbar",
        flipped(checked, view.toolbarOnSelect !== false) ? "always" : "keyboard",
      ),
  ],
  [
    "preferences.spelling",
    (view, checked) =>
      preference("spelling", flipped(checked, view.spelling !== false) ? "on" : "off"),
  ],
  [
    "preferences.smartDrawing",
    (view, checked) =>
      preference("smartDrawing", flipped(checked, view.smartDrawing === true) ? "on" : "off"),
  ],
  [
    "preferences.proximity",
    (view, checked) =>
      preference("proximity", flipped(checked, view.proximityConnect === true) ? "on" : "off"),
  ],
  [
    "preferences.snap",
    (view, checked) => page("app.view.snap_to_grid", { on: flipped(checked, view.snap) }),
  ],
  ["help.shortcuts", () => page("app.help.shortcuts")],
]);

/**
 * Every value a row of the board menu runs something for, for the tests and the documentation.
 */
export const BOARD_MENU_VALUES: readonly string[] = Object.freeze([...ROWS.keys()]);

/**
 * The key a command's row shows, as the keys run it, or nothing.
 */
function keyOf(command: string, input?: unknown): { readonly kbd?: string } {
  const kbd = APP_KEY_MAP.label(command, input);
  return kbd === undefined ? {} : { kbd };
}

/**
 * A row drawn dimmed with the reason under it, or lit.
 */
function refused(
  reason: string | null,
): { readonly disabled?: true; readonly description?: string } {
  return reason === null ? {} : { disabled: true, description: reason };
}

/**
 * The History row, which opens the History panel. It is the one row of a plugin that stays while its
 * plugin is off, dimmed with where to turn it on: a person who lost a block looks for it here.
 */
function historyPanelRow(): NuiMenuItem {
  const off = !commandIsShown("app.history.toggle");
  return {
    label: translate("boardMenu.board.history"),
    value: "board.history",
    icon: "history",
    ...refused(off ? translate("boardMenu.board.historyOff") : null),
  };
}

/**
 * The reason a row that needs a selection cannot run, or null.
 */
function needsSelection(view: BoardMenuView): string | null {
  return view.selected > 0 ? null : translate("boardMenu.edit.nothingSelected");
}

/**
 * The Board submenu: Rename, Duplicate board, Export as, History, Board details and Show in
 * File Explorer, then Delete board.
 */
function boardRows(view: BoardMenuView): NuiMenuItem[] {
  // The submenu is as wide as its longest line, so a dimmed row's reason is a few words: a sentence
  // pushed it under the side panel in a window 1280 wide (#3999).
  return [
    {
      label: translate("boardMenu.board.rename"),
      value: "board.rename",
      icon: "pencil",
      kbd: "F2",
    },
    { label: translate("boardMenu.board.duplicate"), value: "board.duplicate", icon: "files" },
    {
      label: translate("boardMenu.board.backgroundColor"),
      value: "board.background",
      icon: "palette",
      width: 240,
      items: backgroundRows(view.background),
    },
    {
      label: translate("boardMenu.board.exportAs"),
      value: "board.export",
      icon: "upload",
      items: [
        {
          label: translate("boardMenu.board.markdown"),
          value: "board.export.markdown",
          icon: "file-text",
          ...keyOf("app.export.open"),
        },
        {
          label: translate("boardMenu.board.jsonCanvas"),
          value: "board.export.json-canvas",
          icon: "braces",
        },
      ],
    },
    historyPanelRow(),
    { label: translate("boardMenu.board.details"), value: "board.details", icon: "info" },
    {
      label: translate("boardMenu.board.showInExplorer"),
      value: "board.reveal",
      icon: "folder",
      ...refused(view.explorer === false ? translate("boardMenu.board.explorerUnavailable") : null),
    },
    "-",
    {
      label: translate("boardMenu.board.delete"),
      value: "board.delete",
      icon: "trash-2",
      danger: true,
    },
  ];
}

/**
 * The Edit submenu: Undo and Redo, the clipboard and Duplicate, then Select all.
 */
function editRows(view: BoardMenuView): NuiMenuItem[] {
  return [
    ...historyRows(view),
    "-",
    ...clipboardRows(view),
    "-",
    {
      label: translate("boardMenu.edit.selectAll"),
      value: "edit.select-all",
      icon: "square-dashed-mouse-pointer",
      ...keyOf("board.selection.all"),
    },
    {
      label: translate("boardMenu.edit.selectInverse"),
      value: "edit.select-inverse",
      ...keyOf("board.selection.invert"),
    },
  ];
}

/**
 * The depth the menu's view gives, for the step words (historyDepth.ts).
 */
function depthOf(view: BoardMenuView): HistoryDepth {
  return {
    undo: view.canUndo ? 1 : 0,
    redo: view.canRedo ? 1 : 0,
    ...(view.undoLabel === undefined ? {} : { undoLabel: view.undoLabel }),
    ...(view.redoLabel === undefined ? {} : { redoLabel: view.redoLabel }),
  };
}

/**
 * Undo and Redo, each dimmed with its reason when there is nothing to do, and naming the step it
 * would take when the core says (#1738).
 */
function historyRows(view: BoardMenuView): NuiMenuItem[] {
  return [
    {
      label: stepControl("undo", depthOf(view)).label,
      value: "edit.undo",
      icon: "undo-2",
      ...keyOf("board.history.undo"),
      ...refused(view.canUndo ? null : translate("boardMenu.edit.nothingToUndo")),
    },
    {
      label: stepControl("redo", depthOf(view)).label,
      value: "edit.redo",
      icon: "redo-2",
      ...keyOf("board.history.redo"),
      ...refused(view.canRedo ? null : translate("boardMenu.edit.nothingToRedo")),
    },
  ];
}

/**
 * Cut, Copy, Paste and Duplicate.
 */
function clipboardRows(view: BoardMenuView): NuiMenuItem[] {
  // Cut, Copy and Duplicate need a selection; Paste is always offered, and says itself when the
  // clipboard holds no blocks.
  const selection = needsSelection(view);
  return [
    {
      label: translate("boardMenu.edit.cut"),
      value: "edit.cut",
      icon: "scissors",
      kbd: "Ctrl X",
      ...refused(selection),
    },
    {
      label: translate("boardMenu.edit.copy"),
      value: "edit.copy",
      icon: "copy",
      kbd: "Ctrl C",
      ...refused(selection),
    },
    {
      label: translate("boardMenu.edit.paste"),
      value: "edit.paste",
      icon: "clipboard-paste",
      kbd: "Ctrl V",
    },
    {
      label: translate("boardMenu.edit.duplicate"),
      value: "edit.duplicate",
      icon: "files",
      ...keyOf("app.selection.duplicate"),
      ...refused(selection),
    },
  ];
}

/**
 * The Snap to grid switch, under View, Grid and under Preferences.
 */
function snapRow(value: string, view: BoardMenuView): NuiMenuItem {
  return {
    label: translate("boardMenu.edit.snapToGrid"),
    value,
    icon: "layout-grid",
    type: "switch",
    checked: view.snap,
  };
}

/**
 * The Grid submenu: None, Line grid or Dot grid (#149), then Snap to grid.
 */
function gridRows(view: BoardMenuView): NuiMenuItem[] {
  const style = (value: BoardMenuView["grid"], label: string, icon: string): NuiMenuItem => ({
    label,
    value: `view.grid.${value}`,
    icon,
    type: "radio",
    checked: view.grid === value,
  });
  return [
    style("none", translate("boardMenu.view.gridNone"), "square"),
    style("lines", translate("boardMenu.view.gridLines"), "grid-3x3"),
    style("dots", translate("boardMenu.view.gridDots"), "circle-dot"),
    "-",
    snapRow("view.snap", view),
  ];
}

/**
 * The Zoom submenu: Zoom in and out about the middle, then to fit, to the selection and to 100%.
 */
function zoomRows(view: BoardMenuView): NuiMenuItem[] {
  // Zoom to selection is dimmed with its reason until something is selected.
  return [
    {
      label: translate("boardMenu.view.zoomIn"),
      value: "view.zoom.in",
      icon: "zoom-in",
      ...keyOf("app.view.zoom_in"),
    },
    {
      label: translate("boardMenu.view.zoomOut"),
      value: "view.zoom.out",
      icon: "zoom-out",
      ...keyOf("app.view.zoom_out"),
    },
    "-",
    {
      label: translate("boardMenu.view.zoomToFit"),
      value: "view.zoom.fit",
      icon: "maximize",
      ...keyOf("app.view.fit"),
    },
    {
      label: translate("boardMenu.view.zoomToSelection"),
      value: "view.zoom.selection",
      ...keyOf("app.view.fit_selection"),
      ...refused(needsSelection(view)),
    },
    {
      label: translate("boardMenu.view.zoomTo100"),
      value: "view.zoom.100",
      ...keyOf("app.view.zoom_to", { zoom: 1 }),
    },
  ];
}

/**
 * The View submenu: Grid, the minimap, the Layers and Frames panels and collaborators' cursors,
 * then Present, the rows the composed plugins add (the timers plugin's Timer, ADR-0364) and Zoom.
 */
function viewRows(view: BoardMenuView): NuiMenuItem[] {
  return [
    {
      label: translate("boardMenu.view.grid"),
      value: "view.grid",
      icon: "grid-3x3",
      items: gridRows(view),
    },
    ...panelRows(view),
    "-",
    // The frames as slides, full screen (#235).
    {
      label: translate("boardMenu.view.present"),
      value: "view.present",
      icon: "play",
      ...keyOf("app.view.present"),
    },
    ...pluginViewMenuItems(),
    {
      label: translate("boardMenu.view.zoom"),
      value: "view.zoom",
      icon: "zoom-in",
      items: zoomRows(view),
    },
  ];
}

/**
 * The View switches: the minimap, the comments and their panel, the Layers and Frames panels and
 * collaborators' cursors.
 */
function panelRows(view: BoardMenuView): NuiMenuItem[] {
  // The switches show what the board shows now; a press flips it (`boardMenuAction`).
  return [
    {
      label: translate("boardMenu.view.minimap"),
      value: "view.minimap",
      icon: "scan",
      type: "switch",
      checked: view.minimap,
      ...keyOf("app.view.minimap"),
    },
    {
      label: translate("boardMenu.view.layers"),
      value: "view.layers",
      icon: "layers",
      type: "switch",
      checked: view.layers === true,
    },
    {
      label: translate("boardMenu.view.comments"),
      value: "view.comments",
      icon: "message-square",
      type: "switch",
      checked: view.comments !== false,
      ...keyOf("app.comments.toggle"),
    },
    {
      label: translate("boardMenu.view.commentsPanel"),
      value: "view.commentsPanel",
      icon: "list",
      type: "switch",
      checked: view.commentsPanel === true,
      ...keyOf("app.comments.panel"),
    },
    {
      label: translate("boardMenu.view.frames"),
      value: "view.frames",
      icon: "frame",
      type: "switch",
      checked: view.frames === true,
      ...keyOf("app.frames.toggle"),
    },
    // Collaborators' cursors are this device's preference, shown unless turned off.
    {
      label: translate("boardMenu.view.cursors"),
      value: "view.cursors",
      icon: "mouse-pointer-2",
      type: "switch",
      checked: view.cursors !== false,
    },
  ];
}

/**
 * One choice of a preference, as a radio row draws it.
 */
interface Choice {
  readonly value: string;
  readonly label: string;
  readonly icon: string;
}

/**
 * Radio rows for one preference's choices, the chosen one checked.
 */
function choiceRows(name: string, chosen: string, choices: readonly Choice[]): NuiMenuItem[] {
  return choices.map((choice) => ({
    label: choice.label,
    value: `preferences.${name}.${choice.value}`,
    icon: choice.icon,
    type: "radio",
    checked: choice.value === chosen,
  }));
}

/**
 * The Preferences submenu: Theme and Mouse or trackpad, each a submenu of radio rows, then Align
 * objects, Snap to grid and the other switches. Nine rows, so the panel stays under the kit's
 * menu height and never scrolls (ADR-0274).
 */
function preferenceRows(view: BoardMenuView): NuiMenuItem[] {
  // The choices are radio rows, each set in a submenu of its own so the panel stays short; the
  // settings that are on or off are switches, which keep the menu open.
  const theme = choiceRows("theme", view.theme, [
    { value: "light", label: translate("boardMenu.preferences.light"), icon: "sun" },
    { value: "dark", label: translate("boardMenu.preferences.dark"), icon: "moon" },
    { value: "system", label: translate("boardMenu.preferences.system"), icon: "monitor" },
  ]);
  const navigation = choiceRows("navigation", view.navigation ?? "auto", [
    { value: "auto", label: translate("boardMenu.preferences.detect"), icon: "sparkles" },
    { value: "mouse", label: translate("boardMenu.preferences.mouse"), icon: "mouse-pointer-2" },
    { value: "trackpad", label: translate("boardMenu.preferences.trackpad"), icon: "hand" },
  ]);
  return [
    {
      label: translate("boardMenu.preferences.theme"),
      value: "preferences.theme",
      icon: "palette",
      items: theme,
    },
    {
      label: translate("boardMenu.preferences.mouseOrTrackpad"),
      value: "preferences.navigation",
      icon: "mouse-pointer-2",
      items: navigation,
    },
    "-",
    {
      label: translate("boardMenu.preferences.alignObjects"),
      value: "preferences.alignment",
      icon: "ruler",
      type: "switch",
      checked: view.alignment !== false,
    },
    snapRow("preferences.snap", view),
    {
      label: translate("boardMenu.preferences.letOthersBringMe"),
      value: "preferences.bringing",
      icon: "users",
      type: "switch",
      checked: view.bringing !== false,
    },
    {
      label: translate("boardMenu.preferences.toolbarOnSelect"),
      value: "preferences.toolbar",
      icon: "sliders-horizontal",
      type: "switch",
      checked: view.toolbarOnSelect !== false,
    },
    ...editingSwitches(view),
  ];
}

/**
 * The Preferences switches about what the board does as you work: Check spelling, Connect blocks
 * brought close and Smart drawing.
 */
function editingSwitches(view: BoardMenuView): NuiMenuItem[] {
  return [
    {
      label: translate("boardMenu.preferences.checkSpelling"),
      value: "preferences.spelling",
      icon: "type",
      type: "switch",
      checked: view.spelling !== false,
    },
    {
      label: translate("boardMenu.preferences.connectNear"),
      value: "preferences.proximity",
      icon: "waypoints",
      type: "switch",
      checked: view.proximityConnect === true,
    },
    {
      label: translate("boardMenu.preferences.smartDrawing"),
      value: "preferences.smartDrawing",
      icon: "wand-sparkles",
      type: "switch",
      checked: view.smartDrawing === true,
    },
  ];
}

/**
 * What the row of `value` does: one of the menu's own, or a row a composed plugin added, which
 * makes its page call.
 */
function rowAction(value: string): RowAction | undefined {
  const own = ROWS.get(value);
  if (own !== undefined) return own;
  const call = pluginMenuCall(value);
  return call === undefined ? undefined : () => page(call.command, call.input);
}

/**
 * Whether a row may be offered: a row that runs a command of a plugin that is off is not (#1560).
 * A row with no action of its own (a submenu, a heading) is judged by its rows, and one that runs
 * nothing now (History while it is off) is drawn dimmed.
 */
function rowIsShown(item: NuiMenuItem, view: BoardMenuView): boolean {
  if (typeof item === "string") return true;
  const value = item.value;
  // A row a feature held back names by its value is not offered (ADR-0421).
  if (typeof value === "string" && !featureChoiceIsOn("row", value)) return false;
  const does = typeof value === "string" ? rowAction(value)?.(view, undefined) ?? null : null;
  return does === null || does.kind === "board" ||
    commandIsShown(does.call.command, does.call.input);
}

/**
 * The rows of `items` that are offered now, each submenu with its hidden rows taken out and
 * dropped when none is left.
 */
function shownItems(items: readonly NuiMenuItem[], view: BoardMenuView): NuiMenuItem[] {
  return items.flatMap((item): NuiMenuItem[] => {
    if (!rowIsShown(item, view)) return [];
    if (typeof item === "string" || !Array.isArray(item.items)) return [item];
    const kept = shownItems(item.items, view);
    return kept.length === 0 ? [] : [{ ...item, items: kept }];
  });
}

/**
 * The board menu's rows, from the board on screen and the person's settings, without the rows
 * of a plugin that is off.
 */
export function boardMenuItems(view: BoardMenuView): NuiMenuItem[] {
  return shownItems(allBoardMenuItems(view), view);
}

/**
 * Every row of the board menu, before the plugins are read.
 */
function allBoardMenuItems(view: BoardMenuView): NuiMenuItem[] {
  // Five submenus in the reference whiteboard's order; each builds its own rows from the view.
  return [
    { label: translate("boardMenu.board"), value: "board", icon: "board", items: boardRows(view) },
    {
      label: translate("boardMenu.edit"),
      value: "edit",
      icon: "square-pen",
      items: editRows(view),
    },
    {
      label: translate("boardMenu.view"),
      value: "view",
      icon: "layout-dashboard",
      items: viewRows(view),
    },
    {
      label: translate("boardMenu.preferences"),
      value: "preferences",
      icon: "sliders-horizontal",
      items: preferenceRows(view),
    },
    {
      label: translate("boardMenu.help"),
      value: "help",
      icon: "circle-help",
      items: [{
        label: translate("boardMenu.help.keyboardShortcuts"),
        value: "help.shortcuts",
        icon: "keyboard",
        ...keyOf("app.help.shortcuts"),
      }],
    },
  ];
}

/**
 * The schema of a row's value as the menu reports it.
 */
const ROW_VALUE = text({ max: 200 });

/**
 * The schema of a switch or radio row's new state.
 */
const ROW_CHECKED = boolean();

/**
 * Reads the detail the menu reports: the row's value and, for a switch or a radio row, its new
 * state; null for anything else. Only the detail's own fields are read.
 */
export function boardMenuChoice(detail: unknown): BoardMenuChoice | null {
  const value = check(ROW_VALUE, ownField(detail, "value"));
  if (!value.ok) return null;
  const checked = check(ROW_CHECKED, ownField(detail, "checked"));
  return checked.ok ? { value: value.value, checked: checked.value } : { value: value.value };
}

/**
 * What a chosen row does, or null for a dimmed row and anything that is not a row.
 */
export function boardMenuAction(
  choice: BoardMenuChoice,
  view: BoardMenuView,
): BoardMenuAction | null {
  const does = rowAction(choice.value);
  return does === undefined ? null : does(view, choice.checked);
}
