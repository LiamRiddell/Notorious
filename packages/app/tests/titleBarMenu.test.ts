/**
 * @module
 * Tests for the title bar on a board (ADR-0046, #148): the board menu behind the path's More
 * (../src/titleBarMenu.ts), whose rows run registered commands and whose other rows are dimmed
 * with the reason; the wiring that does what a row asks (../src/boardMenuWiring.ts); and what
 * each report of the kit's TitleBar asks for (../src/titleBar.tsx), read from details that may
 * be hostile.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { createRegistry } from "@notorious/commands";
import { pluginOf, pluginOfCommand } from "@notorious/plugins";
import { type BoardMenuDoers, runBoardMenuAction } from "../src/boardMenuWiring.ts";
import {
  BOARD_MENU_VALUES,
  type BoardMenuAction,
  boardMenuAction,
  boardMenuChoice,
  boardMenuItems,
  type BoardMenuView,
} from "../src/titleBarMenu.ts";
import { titleBarRequest } from "../src/titleBar.tsx";

/**
 * A board with the grid on, nothing to redo, two blocks selected and the system theme.
 */
const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: false,
  selected: 2,
  theme: "system",
};

/**
 * A row of the menu, not a separator.
 */
type Row = Exclude<NuiMenuItem, string>;

/**
 * The rows of the board menu drawn from a view, submenus included, by value.
 */
function rowsOf(view: BoardMenuView): Map<string, Row> {
  const rows = new Map<string, Row>();
  const walk = (items: readonly NuiMenuItem[]) => {
    for (const item of items) {
      if (typeof item === "string") continue;
      if (typeof item.value === "string") rows.set(item.value, item);
      if (Array.isArray(item.items)) walk(item.items);
    }
  };
  walk(boardMenuItems(view));
  return rows;
}

/**
 * The labels of a submenu's rows, a separator as "-".
 */
function labelsIn(view: BoardMenuView, submenu: string): string[] {
  const items = rowsOf(view).get(submenu)?.items;
  assert(Array.isArray(items), submenu);
  return items.map((item) => typeof item === "string" ? item : String(item.label));
}

Deno.test("board menu: Board, Edit, View, Preferences and Help, in the reference whiteboard's order", () => {
  // The submenus, then each submenu's rows with "-" for a separator.
  assertEquals(
    boardMenuItems(VIEW).map((item) => typeof item === "string" ? item : item.label),
    ["Board", "Edit", "View", "Preferences", "Help"],
  );
  assertEquals(labelsIn(VIEW, "board"), [
    "Rename",
    "Duplicate board",
    "Background color",
    "Export as",
    "History",
    "Board details",
    "Show in File Explorer",
    "-",
    "Delete board",
  ]);
  assertEquals(labelsIn(VIEW, "edit"), [
    "Undo",
    "Redo",
    "-",
    "Cut",
    "Copy",
    "Paste",
    "Duplicate",
    "-",
    "Select all",
    "Select inverse",
  ]);
  assertEquals(labelsIn(VIEW, "view"), [
    "Grid",
    "Minimap",
    "Layers",
    "Comments",
    "Comments panel",
    "Frames",
    "Collaborators’ cursors",
    "-",
    "Present",
    "Zoom",
  ]);
  assertEquals(labelsIn(VIEW, "view.zoom"), [
    "Zoom in",
    "Zoom out",
    "-",
    "Zoom to fit",
    "Zoom to selection",
    "Zoom to 100%",
  ]);
  assertEquals(labelsIn(VIEW, "preferences"), [
    "Theme",
    "Mouse or trackpad",
    "-",
    "Align objects",
    "Snap to grid",
    "Let others bring me to them",
    "Show the toolbar on select",
    "Check spelling",
    "Connect blocks brought close",
    "Smart drawing",
  ]);
  assertEquals(labelsIn(VIEW, "preferences.theme"), ["Light", "Dark", "System"]);
  assertEquals(labelsIn(VIEW, "preferences.navigation"), [
    "Detect automatically",
    "Mouse",
    "Trackpad",
  ]);
  assertEquals(labelsIn(VIEW, "help"), ["Keyboard shortcuts"]);
});

Deno.test("board menu: every lit row runs something, and every dimmed row says why", () => {
  for (const view of [VIEW, { ...VIEW, canUndo: false, selected: 0, explorer: false }]) {
    for (const [value, row] of rowsOf(view)) {
      if (Array.isArray(row.items)) continue;
      if (row.disabled === true) {
        assert(typeof row.description === "string" && row.description !== "", value);
        continue;
      }
      assert(boardMenuAction({ value }, view) !== null, `${value} is lit, so it runs something`);
    }
  }
  // Every value the menu runs something for is drawn, so nothing runs from a row not shown.
  const drawn = rowsOf(VIEW);
  for (const value of BOARD_MENU_VALUES) assert(drawn.has(value), value);
});

Deno.test("board menu: every page command a row runs is a registered view or edit command", () => {
  const registry = createRegistry();
  for (const value of BOARD_MENU_VALUES) {
    const action = boardMenuAction({ value }, VIEW);
    if (action === null || action.kind === "board") continue;
    // A plugin package's command is handed in by the app's composition and checked there
    // (apps/desktop/plugins/tests/composition.test.ts).
    const owner = pluginOfCommand(action.call.command);
    if (owner !== undefined && pluginOf(owner)?.codePackage !== null) continue;
    const command = registry.get(action.call.command);
    assert(command !== undefined, `${value} runs ${action.call.command}`);
    // Each row's input is one its command reads.
    command.input.read(action.call.input, "input");
  }
});

Deno.test("board menu: its rows show the board's grid, snapping, minimap, history and settings", () => {
  const rows = rowsOf(VIEW);
  assertEquals(rows.get("view.grid.dots")?.checked, true, "the dot grid shows");
  assertEquals(rows.get("view.grid.none")?.checked, false);
  assertEquals(rows.get("view.grid.lines")?.checked, false);
  assertEquals(rowsOf({ ...VIEW, grid: "lines" }).get("view.grid.lines")?.checked, true);
  assertEquals(labelsIn(VIEW, "view.grid"), ["None", "Line grid", "Dot grid", "-", "Snap to grid"]);
  assertEquals(rows.get("view.minimap")?.checked, true);
  assertEquals(rows.get("view.minimap")?.kbd, "M");
  // The Layers panel (#140) is closed until the board says it is open.
  assertEquals(rows.get("view.layers")?.checked, false);
  assertEquals(rowsOf({ ...VIEW, layers: true }).get("view.layers")?.checked, true);
  assertEquals(rows.get("view.snap")?.checked, false);
  assertEquals(rows.get("preferences.snap")?.checked, false);
  assertEquals(rows.get("edit.redo")?.disabled, true, "nothing to redo");
  assertEquals(rows.get("edit.redo")?.description, "Nothing to redo");
  assertEquals(rows.get("edit.undo")?.disabled, undefined, "something to undo");
  assertEquals(rows.get("preferences.theme.system")?.checked, true);
  assertEquals(rows.get("preferences.navigation.auto")?.checked, true);
  assertEquals(rows.get("view.cursors")?.checked, true, "cursors show by default");
  assertEquals(rows.get("preferences.alignment")?.checked, true, "blocks line up by default");
  assertEquals(rows.get("preferences.spelling")?.checked, true, "spelling checked by default");
  assertEquals(rows.get("preferences.proximity")?.checked, false, "no joining by default");
  assertEquals(rows.get("preferences.smartDrawing")?.checked, false, "smart drawing off");
  assertEquals(rows.get("help.shortcuts")?.kbd, "F1");
  assertEquals(rows.get("board.history")?.disabled, undefined, "History opens its panel");
  const off = rowsOf({
    ...VIEW,
    grid: "none",
    snap: true,
    selected: 0,
    navigation: "trackpad",
    cursors: false,
    alignment: false,
    spelling: false,
    proximityConnect: true,
    smartDrawing: true,
    explorer: false,
  });
  assertEquals(off.get("view.grid.none")?.checked, true, "no grid");
  assertEquals(off.get("view.snap")?.checked, true);
  assertEquals(off.get("preferences.snap")?.checked, true);
  assertEquals(off.get("preferences.navigation.trackpad")?.checked, true);
  assertEquals(off.get("preferences.navigation.auto")?.checked, false);
  assertEquals(off.get("view.cursors")?.checked, false);
  assertEquals(off.get("preferences.alignment")?.checked, false);
  assertEquals(off.get("preferences.spelling")?.checked, false, "Check spelling off");
  assertEquals(off.get("preferences.proximity")?.checked, true, "Connect blocks brought close on");
  assertEquals(off.get("preferences.smartDrawing")?.checked, true, "Smart drawing on");
  assertEquals(off.get("board.reveal")?.disabled, true, "no File Explorer here");
  assertEquals(off.get("view.zoom.selection")?.description, "Nothing is selected");
  assertEquals(off.get("edit.duplicate")?.disabled, true, "nothing selected to duplicate");
  // Cut and Copy need a selection; Paste is always offered and says when there is nothing.
  assertEquals(off.get("edit.copy")?.disabled, true, "nothing selected to copy");
  assertEquals(off.get("edit.cut")?.disabled, true, "nothing selected to cut");
  assert(off.get("edit.paste")?.disabled !== true, "paste is lit");
  assert(rows.get("edit.copy")?.disabled !== true, "a selection to copy");
});

Deno.test("board menu: each lit row names the registered command it runs", () => {
  const run = (value: string, checked?: boolean, view: BoardMenuView = VIEW) =>
    boardMenuAction(checked === undefined ? { value } : { value, checked }, view);
  const preference = (name: string, value: string): BoardMenuAction => ({
    kind: "core",
    call: { command: "app.preference.set", input: { name, value } },
  });
  const page = (command: string, input: unknown = {}): BoardMenuAction => ({
    kind: "page",
    call: { command, input },
  });
  assertEquals(run("edit.undo"), page("board.history.undo"));
  assertEquals(run("view.grid.none"), page("app.view.grid", { style: "none" }));
  assertEquals(run("view.grid.lines"), page("app.view.grid", { style: "lines" }));
  assertEquals(run("view.grid.dots"), page("app.view.grid", { style: "dots" }));
  assertEquals(run("view.snap", true), page("app.view.snap_to_grid", { on: true }));
  assertEquals(run("preferences.snap"), page("app.view.snap_to_grid", { on: true }));
  // A switch reported without its new state flips what the board shows.
  assertEquals(run("view.minimap"), page("app.view.minimap", { visible: false }));
  assertEquals(run("view.layers"), page("app.layers.toggle", { visible: true }));
  assertEquals(run("view.layers", false), page("app.layers.toggle", { visible: false }));
  // Comment pins show until hidden, the panel is closed until opened (#209).
  assertEquals(
    run("view.comments"),
    page("app.comments.toggle", { visible: false }),
  );
  assertEquals(
    run("view.comments", true),
    page("app.comments.toggle", { visible: true }),
  );
  assertEquals(
    run("view.commentsPanel"),
    page("app.comments.panel", { visible: true }),
  );
  // Present starts the frames as slides (#235).
  assertEquals(run("view.present"), page("app.view.present"));
  assertEquals(run("view.zoom.in"), page("app.view.zoom_in", { anchor: "center" }));
  // A plugin's row is no row until its plugin package is composed (pageComposition.test.ts).
  assertEquals(run("view.timer.5"), null);
  assertEquals(run("view.zoom.100"), page("app.view.zoom_to", { zoom: 1 }));
  assertEquals(run("help.shortcuts"), page("app.help.shortcuts"));
  assertEquals(run("preferences.theme.dark"), preference("theme", "dark"));
  assertEquals(run("preferences.navigation.mouse"), preference("navigation", "mouse"));
  assertEquals(run("view.cursors", false), preference("cursors", "hidden"));
  assertEquals(run("view.cursors"), preference("cursors", "hidden"));
  // Showing the toolbar on select flips between always and from the keyboard only (#101).
  assertEquals(run("preferences.toolbar", false), preference("toolbar", "keyboard"));
  assertEquals(
    run("preferences.toolbar", true, { ...VIEW, toolbarOnSelect: false }),
    preference("toolbar", "always"),
  );
  // Letting others bring the person to them flips between following and ignoring (#184).
  assertEquals(run("preferences.bringing", false), preference("bringing", "ignore"));
  assertEquals(
    run("preferences.bringing", true, { ...VIEW, bringing: false }),
    preference("bringing", "follow"),
  );
  assertEquals(
    run("view.cursors", undefined, { ...VIEW, cursors: false }),
    preference("cursors", "shown"),
  );
  assertEquals(run("preferences.alignment", false), preference("alignment", "off"));
  assertEquals(run("preferences.alignment", true), preference("alignment", "on"));
  assertEquals(run("preferences.spelling", false), preference("spelling", "off"));
  assertEquals(run("preferences.spelling", true), preference("spelling", "on"));
  assertEquals(run("preferences.spelling"), preference("spelling", "off"), "a switch flips");
  assertEquals(
    run("preferences.spelling", undefined, { ...VIEW, spelling: false }),
    preference("spelling", "on"),
  );
  assertEquals(run("preferences.proximity", true), preference("proximity", "on"));
  assertEquals(run("preferences.proximity", false), preference("proximity", "off"));
  assertEquals(run("preferences.proximity"), preference("proximity", "on"), "off flips on");
  assertEquals(
    run("preferences.proximity", undefined, { ...VIEW, proximityConnect: true }),
    preference("proximity", "off"),
  );
  assertEquals(run("preferences.smartDrawing", true), preference("smartDrawing", "on"));
  assertEquals(run("preferences.smartDrawing", false), preference("smartDrawing", "off"));
  assertEquals(run("preferences.smartDrawing"), preference("smartDrawing", "on"), "off flips on");
  assertEquals(
    run("preferences.smartDrawing", undefined, { ...VIEW, smartDrawing: true }),
    preference("smartDrawing", "off"),
  );
  // History opens the panel, never closes it: the row shows no state to say which it would do.
  assertEquals(run("board.history"), page("app.history.toggle", { visible: true }));
  assertEquals(run("board.duplicate"), { kind: "board", does: "duplicate" });
  assertEquals(run("board.details"), { kind: "board", does: "details" });
  assertEquals(run("board.reveal"), { kind: "board", does: "reveal" });
  // Cut, Copy and Paste run the clipboard's view commands, as the block menu's rows do.
  assertEquals(run("edit.cut"), page("app.selection.cut"));
  assertEquals(run("edit.paste"), page("app.board.paste"));
  // Submenus and anything else run nothing.
  const nothing = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "board", "edit", "board.export"];
  for (const value of [...nothing, "accessibility.shortcuts", "view.zoom"]) {
    assertEquals(run(value), null, JSON.stringify(value));
  }
});

Deno.test("board menu: a row's detail is read from its own fields only, hostile ones refused", async () => {
  assertEquals(boardMenuChoice({ value: "view.snap", checked: true }), {
    value: "view.snap",
    checked: true,
  });
  assertEquals(boardMenuChoice({ value: "edit.undo" }), { value: "edit.undo" });
  assertEquals(boardMenuChoice({ value: "edit.undo", checked: "yes" }), { value: "edit.undo" });
  assertEquals(boardMenuChoice(Object.create({ value: "edit.undo" })), null, "inherited");
  assertEquals(boardMenuChoice({ value: "x".repeat(201) }), null, "oversized");
  await expectPrototypeUntouched(() => {
    for (const [index, value] of VALUE_EDGES.entries()) {
      assertEquals(boardMenuChoice(value), null, `edge ${index}`);
      assertEquals(boardMenuChoice({ value }) === null, typeof value !== "string");
    }
    const hostile = JSON.parse('{"__proto__": {"value": "edit.undo"}, "value": "__proto__"}');
    const choice = boardMenuChoice(hostile);
    assertEquals(choice === null ? null : boardMenuAction(choice, VIEW), null);
  });
});

Deno.test("board menu: each action reaches the one doer that does it", () => {
  // Each kind of row, recorded by the doer it reached.
  const done: string[] = [];
  const doers: BoardMenuDoers = {
    page: (call) => done.push(`page ${call.command}`),
    core: (call) => done.push(`core ${call.command}`),
    rename: () => done.push("rename"),
    duplicate: () => done.push("duplicate"),
    details: () => done.push("details"),
    reveal: () => done.push("reveal"),
    remove: () => done.push("remove"),
  };
  const values = [
    "board.rename",
    "board.duplicate",
    "board.details",
    "board.reveal",
    "board.delete",
    "edit.undo",
    "preferences.theme.dark",
  ];
  for (const value of values) {
    const action = boardMenuAction({ value }, VIEW);
    if (action !== null) runBoardMenuAction(action, doers);
  }
  assertEquals(done, [
    "rename",
    "duplicate",
    "details",
    "reveal",
    "remove",
    "page board.history.undo",
    "core app.preference.set",
  ]);
});

Deno.test("title bar: the mark toggles the navigation, Search searches, the window's actions go to the shell, unknown names nowhere", () => {
  assertEquals(titleBarRequest("toggle-navigation", undefined), {
    kind: "toggle-navigation",
  });
  assertEquals(titleBarRequest("main-menu", undefined), { kind: "main-menu" });
  assertEquals(titleBarRequest("close", undefined), {
    kind: "window",
    action: "close",
  });
  assertEquals(titleBarRequest("begin-move", undefined), {
    kind: "window",
    action: "startDrag",
  });
  // Search is the Go to search's button (#493); the other tabs and buttons stay unknown.
  assertEquals(titleBarRequest("search", undefined), { kind: "search" });
  assertEquals(titleBarRequest("search", { reason: "x" }), { kind: "search" });
  // Nothing about a board is the bar's any more (ADR-0462): the island reports its own.
  for (
    const name of [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      "new-tab",
      "select-home",
      "switcher",
      "rename-board",
      "rename-commit",
      "board-menu",
      "command",
    ]
  ) {
    assertEquals(titleBarRequest(name, undefined), null, JSON.stringify(name));
  }
});
