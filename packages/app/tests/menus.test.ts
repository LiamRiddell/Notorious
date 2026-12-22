/**
 * @module
 * Tests for the right-click and More menus (#77): the selection's menu in the reference
 * whiteboard's order for each kind, a mixed selection, a block someone else holds, a kind this
 * build does not know and an empty selection; the board's menu with its Add submenu and its
 * checkbox; the kit's rows with submenus past the kit's depth and row limits; every row naming a
 * registered edit or view command, or adding a block; every shortcut shown being the one the
 * dispatcher runs; right-click, More and Shift F10 building the same rows; and a menu over 10,000
 * blocks built in under 8 ms.
 */
import "#every-plugin-model";
import "./groupsStandIns.ts";
import "#sticky-page";
import { connectorRows, endsFloat, oneLineToLabel } from "#connectors-page";
import { type ArrangeTarget, NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { createRegistry } from "@notorious/commands";
import { CONNECTORS_REGISTRY } from "#connectors-registry";
import { pluginOfCommand } from "@notorious/plugins";
import { boardMenu } from "../src/blocks/boardMenu.ts";
import "./frameStandIns.ts";
import { type InstanceHost, KindInstances } from "../src/blocks/kindInstances.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import {
  atOriginalSize,
  connectorMenu,
  lockedLayer,
  type MenuSections,
  originalSizeRow,
  type SelectionMenu,
  selectionMenu,
} from "../src/blocks/selectionMenu.ts";
import type { ActionTarget, MenuRow } from "../src/blocks/shared/contract.ts";
import { runBoardAction } from "../src/boardActions.ts";
import { translate } from "../src/language.ts";
import { SIMILAR_ID, similarRow } from "../src/blocks/similarRows.ts";
import { menuEntries, rowEntries } from "../src/menuEntries.ts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MENU_DEPTH,
  MENU_ROWS,
  type MenuEntry,
  menuEntryAt,
  menuRows,
  PopupMenu,
} from "../src/overlays.tsx";
import type { KeyPress } from "../src/keyboard/keyPress.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { type KeyBoard, keyBoard } from "./keyboardHelpers.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The selection's menu for `blocks`, composed through the kinds' real instances, as the board
 * controller composes it, with `holders` holding blocks.
 */
function menuFor(
  blocks: readonly SceneBlock[],
  holders: ReadonlyMap<string, string> = new Map(),
  arrangeMoves?: (to: ArrangeTarget) => boolean,
): SelectionMenu {
  const byId = new Map(blocks.map((entry) => [entry.id, entry]));
  const host: InstanceHost = {
    selection: () => blocks.map((entry) => entry.id),
    block: (id) => byId.get(id),
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: (id) => holders.get(id),
    say: () => {},
    later: () => () => {},
  };
  const instances = new KindInstances(host);
  instances.selectionChanged();
  instances.flush();
  return selectionMenu(instances.menuRows(), blocks, {
    lockedBy: (id) => holders.get(id),
    covers: instances.covers(),
    ...(arrangeMoves === undefined ? {} : { arrangeMoves }),
  });
}

/**
 * The labels of a menu's groups.
 */
function labels(sections: MenuSections): string[][] {
  return sections.map((rows) => rows.map((row) => row.label));
}

Deno.test("selection menu: each kind in the one order, its own rows first (ADR-0417 N1)", () => {
  // Each kind: its own rows, the clipboard's seven (Cut and Paste as the reference whiteboard's, pass 8), Add comment, the style, Arrange, Link to, Lock
  // and Create frame, Save as template and Export, then Info.
  assertEquals(labels(menuFor([block("n1", "note")]).sections), [
    // The note's own Copy as Markdown first (#1840), then Fit height to content (#3281).
    ["Copy as Markdown", "Fit height to content", "Collapse or expand"],
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
    ],
    ["Add comment"],
    ["Copy style"],
    ["Arrange"],
    ["Link to", "Lock", "Create frame"],
    ["Save as template", "Export"],
    ["Info"],
  ]);
  // A sticky does not fold (ADR-0189, #1507); its own rows come first, Edit, Color, Shape and
  // Size (#1891, sticky.md §7), and with text, Clear content shows beside Copy style.
  assertEquals(labels(menuFor([block("s1", "sticky", { text: "Plan" })]).sections), [
    ["Edit", "Color", "Shape", "Size"],
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
    ],
    ["Add comment"],
    ["Copy style", "Clear content"],
    ["Arrange"],
    ["Link to", "Lock", "Create frame"],
    ["Save as template", "Export"],
    ["Info"],
  ]);
  // A frame takes no comment, as in the reference whiteboard; its own rows are the frames plugin's
  // view's, stood in for here with none.
  assertEquals(labels(menuFor([block("f1", "frame")]).sections), [
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
    ],
    ["Copy style"],
    ["Arrange"],
    ["Link to", "Lock", "Create frame"],
    ["Save as template", "Export"],
    ["Info"],
  ]);
  // The clipboard's rows run the selection's view commands, Delete the one that skips locks.
  const [, clipboard] = menuFor([block("n1", "note")]).sections;
  assertEquals(clipboard?.map((row) => row.kbd), [
    "Ctrl C",
    "Ctrl X",
    "Ctrl V",
    undefined,
    "Ctrl Shift C",
    "Ctrl D",
    "Delete",
  ]);
  assertEquals(clipboard?.map((row) => row.does), [
    { command: "app.selection.copy", input: {} },
    { command: "app.selection.cut", input: {} },
    { command: "app.board.paste", input: {} },
    { command: "app.selection.copy_link", input: {} },
    { command: "app.selection.copy_image", input: {} },
    { command: "app.selection.duplicate", input: {} },
    { command: "app.selection.remove", input: {} },
  ]);
  // Export opens the export dialog on a picture of the selection.
  const exported = menuFor([block("n1", "note")]).sections.flat().find((row) =>
    row.id === "export"
  );
  const items = exported !== undefined && "items" in exported.does ? exported.does.items : [];
  assertEquals(items[0]?.does, { command: "app.export.open", input: { format: "png" } });
  // The text files of the selection are offered too (#2612), a CSV table only with a table in it.
  assertEquals(items.map((item) => item.id), ["export-image", "export-markdown"]);
  assertEquals(items[1]?.does, { command: "app.export.open", input: { format: "markdown" } });
  const withTable = menuFor([block("n1", "note"), block("t1", "table")]).sections.flat().find((
    row,
  ) => row.id === "export");
  const tableItems = withTable !== undefined && "items" in withTable.does
    ? withTable.does.items
    : [];
  assertEquals(tableItems.map((item) => item.id), [
    "export-image",
    "export-markdown",
    "export-csv",
  ]);
});

Deno.test("selection menu: a sticky's menu holds Reset default style and Paste in place out", async () => {
  // Rows beyond the reference whiteboard's core leave the menu (ADR-0417 N1); their commands keep
  // their keys.
  const stickies = [
    block("s1", "sticky"),
    block("s2", "sticky", { style: { ...NO_STYLE, fill: "pink" } }),
  ];
  for (const sticky of [...stickies, ...stickies.slice(0, 2)]) {
    const ids = menuFor([sticky]).sections.flat().map((row) => row.id);
    for (const gone of ["reset-default-style", "paste-in-place", "select-similar"]) {
      assertEquals(ids.includes(gone), false, `${sticky.id} ${gone}`);
    }
  }
  // A prototype name as a sticky's id or text is only text, and the menu is still built.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const rows = menuFor([block(word, "sticky", { text: word })]).sections.flat();
      assert(rows.some((row) => row.id === "copy"), word);
    }
  });
});

Deno.test("selection menu: a mixed selection shows only what every block can do", () => {
  const menu = menuFor([block("n1", "note"), block("f1", "frame", { collapsed: true })]);
  // A note and a frame declare no kind row in common; the comment is pinned to the note, the first
  // card in paint order (#1834).
  assertEquals(labels(menu.sections), [
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
    ],
    ["Add comment"],
    ["Copy style"],
    ["Arrange"],
    ["Link to", "Lock", "Group", "Create frame"],
    ["Save as template", "Export"],
    ["Info"],
  ]);
  // A frame can't be grouped, so Group stays in its place, dimmed with the reason (#188).
  assertEquals(menu.sections[4]?.[2]?.disabled, "Frames can't be grouped");
  assertEquals(menu.sections[0]?.[6]?.does, { command: "app.selection.remove", input: {} });
  // Two notes share Copy as Markdown, which copies both, and Collapse or expand, which folds both.
  const notes = menuFor([block("n1", "note"), block("n2", "note")]);
  assertEquals(notes.sections[0]?.[0]?.does, { command: "app.note.copy_markdown", input: {} });
  assertEquals(notes.sections[0]?.[1]?.does, { command: "app.note.fit_height", input: {} });
  assertEquals(notes.sections[0]?.[2]?.does, {
    command: "board.block.collapse",
    each: [{ ids: ["n1", "n2"] }],
  });
});

Deno.test("selection menu: a block someone else holds names them and dims every row but copies", () => {
  const menu = menuFor([block("n1", "note"), block("n2", "note")], new Map([["n2", "Sam"]]));
  assertEquals(menu.notice, "Held by Sam");
  // Copying, pasting beside it, duplicating, saving a template and exporting leave what someone
  // else holds.
  const reads = [
    "comment",
    "copy",
    "paste",
    "copy-link",
    "copy-image",
    "copy-style",
    "duplicate",
    "save-template",
  ];
  for (const row of menu.sections.flat()) {
    const expected = [...reads, "export", "info"].includes(row.id) ? undefined : "Held by Sam";
    assertEquals(row.disabled, expected, row.id);
  }
  const entries = rowEntries(menu.sections, () => {}, menu.notice);
  assertEquals(entries[0]?.label, "Held by Sam");
  assertEquals(entries[0]?.type, "label");
  const rows = entries.filter((entry) => entry.separator !== true);
  const enabled = rows.filter((entry) => entry.disabled !== true).map((entry) => entry.label);
  assertEquals(enabled, [
    "Copy",
    "Paste",
    "Copy link",
    "Copy as image",
    "Duplicate",
    "Add comment",
    "Copy style",
    "Save as template",
    "Export",
    "Info",
  ]);
});

Deno.test("selection menu: a kind this build does not know keeps the kinds' rows off", () => {
  // Beside a known kind, an unknown one leaves the shared rows, Arrange, Lock and Group (#188).
  for (const kind of [...PROTOTYPE_WORDS, "hologram", "nоte"]) {
    const menu = menuFor([block("n1", "note"), block("x1", kind)]);
    assertEquals(labels(menu.sections), [
      [
        "Copy",
        "Cut",
        "Paste",
        "Copy link",
        "Copy as image",
        "Duplicate",
        "Delete",
      ],
      ["Copy style"],
      ["Arrange"],
      ["Link to", "Lock", "Group", "Create frame"],
      ["Save as template", "Export"],
      ["Info"],
    ], kind);
  }
  assertEquals(labels(menuFor([block("x1", "hologram")]).sections), [
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
    ],
    ["Copy style"],
    ["Arrange"],
    ["Link to", "Lock", "Create frame"],
    ["Save as template", "Export"],
    ["Info"],
  ]);
});

Deno.test("selection menu: an empty selection has no rows", () => {
  assertEquals(menuFor([]), { notice: null, sections: [] });
  assertEquals(rowEntries([], () => {}), []);
});

Deno.test("selection menu: 10,000 selected blocks build the menu in under 8 ms", () => {
  const blocks = Array.from({ length: 10_000 }, (_, index) => block(`n${index}`, "note"));
  const rows: MenuRow[] = [{ id: "edit", label: "Edit", does: { edit: { entry: "end" } } }];
  const options = { lockedBy: () => undefined, covers: true };
  selectionMenu(rows, blocks, options);
  const started = performance.now();
  const rounds = 10;
  for (let round = 0; round < rounds; round++) selectionMenu(rows, blocks, options);
  const each = (performance.now() - started) / rounds;
  assertFasterThan(each, 8, `building the menu took ${each} ms`);
});

/**
 * The board's menu at a point, on a board of `blocks` blocks.
 */
function boardRows(blocks: number): MenuSections {
  return boardMenu(viewsInOrder(), { at: { x: 120, y: -40 }, blocks, locked: 0 });
}

Deno.test("board menu: Paste here, then Paste in place, which runs its view command (#129)", () => {
  const [paste] = boardRows(3);
  assertEquals(paste?.map((row) => [row.label, row.kbd]), [
    ["Paste here", "Ctrl V"],
    ["Paste in place", "Ctrl Shift V"],
  ]);
  assertEquals(paste?.[1]?.does, { command: "app.board.paste_in_place", input: {} });
  // The row runs the port's paste in place, which reads the clipboard.
  const board = keyBoard({ selection: [] });
  ranBy(paste?.[1]?.does ?? { command: "app.view.fit", input: {} }, board);
  assertEquals(board.log, ["paste in place"]);
});

Deno.test("board menu: Paste here, Select all, Add with each kind here, the view, Import, Templates, Export", () => {
  // Paste here first, at the point the menu opened; the rest as before.
  const sections = boardRows(3).slice(1);
  assertEquals(boardRows(3)[0]?.[0]?.does, {
    command: "app.board.paste",
    input: { at: { x: 120, y: -40 } },
  });
  assertEquals(labels(sections), [
    ["Select all"],
    ["Add", "Add comment"],
    ["Zoom to fit", "Zoom to 100%"],
    ["Import", "Templates", "Export board"],
    ["Keyboard shortcuts"],
  ]);
  // Snap to grid lives in the title bar's board menu now (#148).
  assertEquals(
    sections.flat().some((row) =>
      row.does !== undefined &&
      "command" in row.does && row.does.command === "app.view.snap_to_grid"
    ),
    false,
  );
  assertEquals(sections[3]?.[0]?.does, { command: "app.import.open", input: {} });
  const add = sections[1]?.[0]?.does;
  assert(add !== undefined && "items" in add);
  assertEquals(add.items.map((row) => row.label), [
    "Note here",
    "Sticky here",
    "Frame here",
    "Text block here",
    "New sub board",
    "Link a board",
  ]);
  assertEquals(add.items[1]?.does, { view: "add", kind: "sticky", at: { x: 120, y: -40 } });
  assertEquals(add.items[3]?.does, { view: "add", kind: "textBlock", at: { x: 120, y: -40 } });
  // A shape's row, a stamp's, a table's and a Mermaid diagram's are the shapes, stamps, tables and
  // diagrams plugins', on a page composed with them (#1310, #1250, #1433, ADR-0364, ADR-0391).
  // A board link has no tool: its card is made where the menu opened, by its own commands.
  assertEquals(add.items[4]?.does, {
    command: "app.board.new_sub_board",
    input: { at: { x: 120, y: -40 } },
  });
  assertEquals(add.items[5]?.does, {
    command: "app.board.link_board",
    input: { at: { x: 120, y: -40 } },
  });
  assertEquals(sections[0]?.[0]?.disabled, undefined);
  assertEquals(boardRows(0)[1]?.[0]?.disabled, "The board is empty");
});

/**
 * Whether `command` is one a plugin package declares, which a page composed with it registers:
 * a plugin owns it, and the shared packages do not declare it. Its package's tests run it.
 */
function inPluginPackage(command: string): boolean {
  return pluginOfCommand(command) !== undefined && createRegistry().get(command) === undefined;
}

Deno.test("menus: every row runs a registered edit, view or selection command, or adds a block", () => {
  const registry = createRegistry();
  const rows: MenuRow[] = [
    ...boardRows(2).flat(),
    ...menuFor([block("n1", "note")]).sections.flat(),
    ...menuFor([block("f1", "frame")]).sections.flat(),
  ];
  const walk = (row: MenuRow): void => {
    const does = row.does;
    if ("items" in does) return does.items.forEach(walk);
    if ("view" in does) return void assertEquals(does.view, "add", row.id);
    if ("edit" in does) return;
    // Copy as image and Add comment are the export extras' and the comments plugins', declared by
    // their packages (ADR-0364).
    if (inPluginPackage(does.command)) return;
    const kind = registry.get(does.command)?.kind;
    assert(
      kind === "edit" || kind === "view" || kind === "selection",
      `${row.id} runs ${does.command}`,
    );
    // A view row carries its input; an edit row fills its inputs from the selection.
    if (kind === "view" || kind === "selection") {
      registry.get(does.command)?.input.read("input" in does ? does.input : {}, "input");
    }
  };
  rows.forEach(walk);
  // Adding a block runs board.block.add.
  assert(registry.edit("board.block.add") !== undefined);
});

/**
 * A key press from a row's shortcut as the kit writes it ("Ctrl Shift E", "Shift 1", "N").
 */
function pressOf(shortcut: string): [string, Partial<KeyPress>] {
  const parts = shortcut.split(" ");
  const key = parts.at(-1) ?? "";
  const digit = /^[0-9]$/.test(key) ? { code: `Digit${key}` } : {};
  const letter = /^[A-Z]$/.test(key) ? { code: `Key${key}` } : {};
  return [key.length === 1 ? key.toLowerCase() : key, {
    ...digit,
    ...letter,
    ctrlKey: parts.includes("Ctrl"),
    shiftKey: parts.includes("Shift"),
    altKey: parts.includes("Alt"),
  }];
}

/**
 * What running a row does on a recording board, through the page's command runner.
 */
function ranBy(target: ActionTarget, board: KeyBoard): void {
  const commands = new PageCommands(board.port);
  runBoardAction(target, "n1", {
    selection: board.port.selection,
    run: (calls) => void board.log.push(calls.map((call) => call.command).join(",")),
    edit: (id) => void board.log.push(`edit ${id}`),
    command: (name, input) => commands.run(name, input),
    add: (kind) => void board.log.push(`tool ${kind}`),
  });
}

Deno.test("menus: every shortcut shown is the key the dispatcher runs for that row", () => {
  // What each row's own key does, beside what the row runs; Delete and adding differ in how
  // they run (a command, a tool) but the key and the row reach the same place. The board's menu
  // opens with nothing selected, the selection's with the note selected.
  const expected: Readonly<Record<string, string | readonly string[]>> = {
    "select-all": ["select 3", "select connectors 2"],
    "fit": "fit all",
    "zoom-100": "zoom 1",
    "export": "export",
    "shortcuts": "shortcuts",
    "add.note": "tool note",
    "add.sticky": "tool sticky",
    "add.frame": "tool frame",
    "add.textBlock": "tool textBlock",
    "delete": "remove",
    "lock": "lock",
    "collapse": "collapse toggle",
    "duplicate": "duplicate free",
    // The clipboard's keys are the browser's: the dispatcher leaves them to its clipboard event.
    "copy": "",
    "cut": "",
    "paste": "",
    "paste-in-place": "",
    "copy-style": "copy style",
  };
  const boardRowsShown = boardRows(2).flat().flatMap((row) =>
    "items" in row.does ? row.does.items : [row]
  );
  const selectionRows = menuFor([block("n1", "note")]).sections.flat();
  // Copy as image's key is bound on a page composed with the export extras plugin (ADR-0364).
  const shown = [...boardRowsShown, ...selectionRows].filter((row) =>
    row.kbd !== undefined && !("command" in row.does && inPluginPackage(row.does.command))
  );
  // Paste in place is on both menus.
  assertEquals([...new Set(shown.map((row) => row.id))].sort(), Object.keys(expected).sort());
  for (const row of shown) {
    const board = keyBoard({ selection: selectionRows.includes(row) ? ["n1"] : [] });
    const [key, modifiers] = pressOf(row.kbd ?? "");
    if (expected[row.id] === "") {
      assertEquals(board.press(key, modifiers), "ignored", `${row.kbd} is the browser's`);
      continue;
    }
    assertEquals(board.press(key, modifiers), "handled", `${row.kbd} runs nothing`);
    assertEquals(
      board.log.filter((line) => line !== "cancel"),
      [expected[row.id] ?? []].flat(),
      row.id,
    );
  }
  // Rows whose key runs what the row runs say so by running it too.
  for (const id of ["select-all", "fit", "zoom-100", "export"]) {
    const row = shown.find((entry) => entry.id === id);
    const board = keyBoard({ selection: [] });
    ranBy(row?.does ?? { command: "app.view.fit", input: {} }, board);
    assertEquals(board.log, [expected[id] ?? []].flat(), id);
  }
});

Deno.test("menus: Shift F10 and the menu key open the menu from the keyboard", () => {
  const board = keyBoard({ selection: ["n1"] });
  board.press(...pressOf("Shift F10"));
  board.press("ContextMenu");
  assertEquals(board.log, ["menu", "menu"]);
  // F10 alone, Ctrl Shift F10 and a drag under way open nothing.
  assertEquals(board.press(...pressOf("F10")), "ignored");
  assertEquals(board.press(...pressOf("Ctrl Shift F10")), "ignored");
  const dragging = keyBoard({ selection: ["n1"], busy: true });
  assertEquals(dragging.press(...pressOf("Shift F10")), "ignored");
});

Deno.test("menus: right-click, More and Shift F10 build the same rows; More adds its folded ones", () => {
  const selection = menuFor([block("n1", "note")]);
  const controller = {
    menuForBoard: () => boardRows(2),
    menuForSelection: () => selection,
    runAction: () => {},
  };
  const rightClick = menuEntries(controller, { at: { x: 1, y: 2 }, block: "n1" });
  const keyboard = menuEntries(controller, { at: { x: 400, y: 300 }, block: "n1" });
  const more = menuEntries(controller, { at: { x: 9, y: 9 }, block: "n1", extra: [] });
  const strip = (entries: MenuEntry[]) =>
    entries.map((entry) => [entry.label, entry.separator === true]);
  assertEquals(strip(rightClick), strip(keyboard));
  assertEquals(strip(rightClick), strip(more));
  const folded: MenuRow = {
    id: "collapse.collapse",
    label: "Collapse or expand",
    checked: true,
    does: { command: "board.block.collapse", each: [] },
  };
  const withFolded = menuEntries(controller, { at: { x: 9, y: 9 }, block: "n1", extra: [folded] });
  assertEquals(withFolded[0]?.label, "Collapse or expand");
  assertEquals(withFolded[0]?.type, "checkbox");
  assertEquals(withFolded[1]?.separator, true);
  // The board's own menu when the menu is for no block.
  assertEquals(
    menuEntries(controller, { at: { x: 0, y: 0 }, block: undefined })[0]?.label,
    "Paste here",
  );
});

Deno.test("menus: rows become the kit's rows, a submenu's under its row, chosen by path", () => {
  // A submenu row, an empty group and a dimmed row, each running what it does into `ran`.
  const ran: string[] = [];
  const opens = { edit: { entry: "end" } } as const;
  const inner: MenuRow = { id: "inner", label: "Inner", does: opens };
  const nested: MenuRow = { id: "add", label: "Add", does: { items: [inner] } };
  const disabled: MenuRow = {
    id: "locked",
    label: "Locked",
    disabled: "Sam is editing this",
    does: { edit: { entry: "end" } },
  };
  const entries = rowEntries([[nested], [], [disabled]], (row) => ran.push(row.id));
  assertEquals(entries.map((entry) => entry.separator === true ? "|" : entry.label), [
    "Add",
    "|",
    "Locked",
  ]);
  assertEquals(entries[0]?.items?.map((entry) => entry.label), ["Inner"]);
  assertEquals(entries[2]?.description, "Sam is editing this");
  assertEquals(entries[2]?.hint, undefined, "never beside the label (#682)");
  const rows = menuRows(entries);
  assertEquals(rows[0], {
    label: "Add",
    value: "0",
    icon: false,
    danger: false,
    disabled: false,
    type: "submenu",
    items: [{ label: "Inner", value: "0.0", icon: false, danger: false, disabled: false }],
  });
  menuEntryAt(entries, "0.0")?.run?.();
  assertEquals(ran, ["inner"]);
  for (const path of ["", "x", "0.", "-1", "0.0.0.0.0.0", "__proto__", "constructor", "9.9"]) {
    menuEntryAt(entries, path)?.run?.();
  }
  assertEquals(ran, ["inner"], "a path naming no row runs nothing");
});

/**
 * How many rows a menu holds, its submenus' rows included.
 */
function rowCount(items: readonly unknown[]): number {
  let total = 0;
  for (const item of items) {
    total++;
    const nested: unknown = typeof item === "object" && item !== null
      ? Reflect.get(item, "items")
      : undefined;
    if (Array.isArray(nested)) total += rowCount(nested);
  }
  return total;
}

Deno.test("menus: submenus past the kit's depth are dimmed, and rows past its limits left out", async () => {
  let deepest: MenuEntry = { label: "Bottom", run: () => {} };
  for (let level = 6; level >= 1; level--) deepest = { label: `Level ${level}`, items: [deepest] };
  const rows = menuRows([deepest]);
  // Walk down: the kit draws MENU_DEPTH levels of submenu; the row at that depth is dimmed.
  let row = rows[0];
  let depth = 0;
  while (row !== undefined && typeof row === "object" && Array.isArray(row.items)) {
    row = row.items[0];
    depth++;
  }
  assertEquals(depth, MENU_DEPTH);
  assert(typeof row === "object" && row.disabled === true && row.description === "Too many levels");
  const many = Array.from({ length: 500 }, (_, index): MenuEntry => ({ label: `Row ${index}` }));
  assertEquals(menuRows(many).length, MENU_ROWS.perMenu);
  const wide = Array.from({ length: 50 }, (_, index): MenuEntry => ({
    label: `Group ${index}`,
    items: Array.from({ length: 20 }, (_, inner): MenuEntry => ({ label: `Row ${inner}` })),
  }));
  // Rows past the limit for a menu and its submenus together are left out.
  const total = rowCount(menuRows(wide));
  assert(total <= MENU_ROWS.total, `${total} rows`);
  await expectPrototypeUntouched(() => {
    menuRows(PROTOTYPE_WORDS.map((word) => ({ label: word, items: [{ label: word }] })));
  });
});

Deno.test("menus: a menu that has lost every row is not drawn", () => {
  // The selection's menu after someone else removed every selected block: no rows at all.
  const menu = (entries: readonly MenuEntry[]) =>
    renderToStaticMarkup(
      createElement(PopupMenu, {
        at: { x: 10, y: 10 },
        entries,
        label: "Selection",
        onClose: () => {},
      }),
    );
  assertEquals(menu([]), "", "an empty menu draws nothing");
  // Only separators, or rows past every limit, are as empty.
  assertEquals(menu([{ label: "", separator: true }]) === "", false, "a separator is still a row");
  assert(menu([{ label: "Delete", run: () => {} }]).includes("Delete"), "a menu with a row");
  const removed = menuEntries({
    menuForBoard: () => [],
    menuForSelection: () => ({ notice: null, sections: [] }),
    runAction: () => {},
  }, { at: { x: 0, y: 0 }, block: "gone" });
  assertEquals(removed, [], "the selection's menu with nothing selected has no rows");
  assertEquals(menu(removed), "");
});

/**
 * The rows of the Arrange submenu of a menu.
 */
function arrangeRows(menu: SelectionMenu): readonly MenuRow[] {
  const row = menu.sections.flat().find((entry) => entry.id === "arrange");
  return row !== undefined && "items" in row.does ? row.does.items : [];
}

Deno.test("selection menu: Arrange holds the four ways in the reference whiteboard's order with the reference whiteboard's keys", () => {
  const rows = arrangeRows(menuFor([block("s1", "sticky")]));
  assertEquals(rows.map((row) => [row.label, row.kbd]), [
    ["Bring forward", "Shift PgUp"],
    ["Bring to front", "PgUp"],
    ["Send backward", "Shift PgDn"],
    ["Send to back", "PgDn"],
  ]);
  assertEquals(rows.map((row) => row.does), [
    { command: "app.selection.arrange", input: { to: "forward" } },
    { command: "app.selection.arrange", input: { to: "front" } },
    { command: "app.selection.arrange", input: { to: "backward" } },
    { command: "app.selection.arrange", input: { to: "back" } },
  ]);
  assert(rows.every((row) => row.disabled === undefined), "every way offered without a reader");
});

Deno.test("selection menu: an Arrange row that would move nothing is dimmed with the reason", () => {
  const asked: string[] = [];
  const moves = (to: ArrangeTarget) => {
    asked.push(to);
    return to === "back" || to === "backward";
  };
  const rows = arrangeRows(menuFor([block("s1", "sticky")], new Map(), moves));
  assertEquals(rows.map((row) => row.disabled), [
    "Nothing above overlaps the selection",
    "Already at the front",
    undefined,
    undefined,
  ]);
  assertEquals(asked.toSorted(), ["back", "backward", "forward", "front"]);
  // A block someone else holds dims the whole submenu with who holds it.
  const held = menuFor([block("s1", "sticky")], new Map([["s1", "Sam"]]), () => true);
  const arrange = held.sections.flat().find((row) => row.id === "arrange");
  assertEquals(arrange?.disabled, "Held by Sam");
});

Deno.test("selection menu: a selection locked in place whole keeps its rows, Unlock, the rest dimmed (L3)", () => {
  const menu = menuFor([
    block("s1", "sticky", { locked: true }),
    block("f1", "frame", { locked: true }),
  ]);
  assertEquals(labels(menu.sections), [
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
    ],
    ["Add comment"],
    ["Copy style"],
    ["Arrange"],
    ["Link to", "Unlock", "Group", "Create frame"],
    ["Save as template", "Export"],
    ["Info"],
  ]);
  const rows = menu.sections.flat();
  const unlock = rows.find((row) => row.id === "unlock");
  assertEquals(unlock?.does, { command: "app.selection.lock", input: {} });
  assertEquals(unlock?.kbd, "Ctrl Shift L");
  assertEquals(unlock?.disabled, undefined);
  // What only reads the blocks stays; what would change them says they are locked.
  for (const id of ["copy", "copy-link", "copy-image", "duplicate", "copy-style", "info"]) {
    assertEquals(rows.find((row) => row.id === id)?.disabled, undefined, id);
  }
  for (const id of ["delete", "arrange", "link-to", "frame"]) {
    assertEquals(rows.find((row) => row.id === id)?.disabled, translate("ctx.locked"), id);
  }
});

Deno.test("selection menu: some of the selection locked keeps Cut, and folds only the unlocked blocks", () => {
  const menu = menuFor([
    block("n1", "note"),
    block("n2", "note", { locked: true }),
  ]);
  const rows = menu.sections.flat();
  // Cut is back, as the reference whiteboard's (pass 8): it copies the whole selection and removes
  // the free blocks.
  const cut = rows.find((row) => row.id === "cut");
  assertEquals(cut?.disabled, undefined, "Cut stays for a selection locked in part");
  assertEquals(cut?.does, { command: "app.selection.cut", input: {} });
  assertEquals(
    rows.find((row) => row.id === "delete")?.disabled,
    undefined,
    "Delete skips them",
  );
  assertEquals(rows.find((row) => row.id === "collapse")?.does, {
    command: "board.block.collapse",
    each: [{ ids: ["n1"] }],
  });
  assertEquals(rows.find((row) => row.id === "lock")?.label, "Lock");
});

Deno.test("selection menu: a locked block someone else holds still names them, and Unlock waits", () => {
  const menu = menuFor(
    [block("s1", "sticky", { locked: true })],
    new Map([["s1", "Sam"]]),
  );
  assertEquals(menu.notice, "Held by Sam");
  const unlock = menu.sections.flat().find((row) => row.id === "unlock");
  assertEquals(unlock?.disabled, "Held by Sam");
});

Deno.test("board menu: Unlock all shows while any block is locked, and runs board.block.unlock_all", () => {
  const ids = (locked: number) =>
    boardMenu(viewsInOrder(), {
      at: { x: 0, y: 0 },
      blocks: 3,
      locked,
    })
      .flat().map((row) => row.id);
  assertEquals(ids(0).includes("unlock-all"), false);
  const sections = boardMenu(viewsInOrder(), {
    at: { x: 0, y: 0 },
    blocks: 3,
    locked: 2,
  });
  assertEquals(sections.at(-1)?.map((row) => [row.id, row.label, row.does]), [[
    "unlock-all",
    "Unlock all",
    { command: "board.block.unlock_all", input: {} },
  ]]);
});

Deno.test("menus: with no connector given, the connector menu is Delete alone (#44)", () => {
  const menu = connectorMenu();
  assertEquals(menu.notice, null);
  assertEquals(menu.sections.map((rows) => rows.map((row) => row.id)), [["delete"]]);
  assertEquals(menu.sections[0]?.[0]?.does, { command: "app.selection.remove", input: {} });
});

/**
 * A connector between two blocks with `style`.
 */
function line(id: string, style: SceneConnector["style"] = undefined): SceneConnector {
  return {
    id,
    from: "a",
    to: "b",
    label: "",
    z: "",
    fromAnchor: "auto",
    toAnchor: "auto",
    ...(style === undefined ? {} : { style }),
  };
}

/**
 * The commands a row's submenu runs, by row id, and which row is checked.
 */
function lineSubmenu(
  row: MenuRow | undefined,
): { readonly checked: string[]; readonly ids: string[] } {
  const items = row !== undefined && "items" in row.does ? row.does.items : [];
  return {
    checked: items.filter((item) => item.checked === true).map((item) => item.id),
    ids: items.map((item) => item.id),
  };
}

Deno.test("menus: a line's menu: add label, line type, line ends, reverse, comment, style, Delete, Lock (#31, #1901)", () => {
  const menu = connectorMenu([line("c1", { shape: "elbowed", endCap: "arrow" })]);
  // The one order every kind shares (ADR-0417 N1): the line's own rows, the comment and the
  // style rows, Delete, then Lock; Paste style waits for a copied style.
  assertEquals(menu.sections.map((rows) => rows.map((row) => row.label)), [
    ["Add label", "Line type", "Line ends", "Reverse direction"],
    ["Add comment", "Copy style"],
    ["Delete"],
    ["Lock"],
  ]);
  const copied = connectorMenu([line("c1")], { styleCopied: true });
  assertEquals(copied.sections[1]?.map((row) => row.label), [
    "Add comment",
    "Copy style",
    "Paste style",
  ]);
  assertEquals(copied.sections[1]?.[0]?.does, {
    command: "app.comment.add",
    input: { connector: "c1" },
  });
  assertEquals(copied.sections[1]?.[1]?.does, { command: "app.selection.copy_style", input: {} });
  // Several lines have no Add comment, as a comment pins to one place.
  const several = connectorMenu([line("c1"), line("c2")], { styleCopied: true });
  assertEquals(several.sections[1]?.map((row) => row.label), ["Copy style", "Paste style"]);
  const [label, type, ends, reverse] = menu.sections[0] ?? [];
  const [start, end] = ends !== undefined && "items" in ends.does ? ends.does.items : [];
  // Add label opens a new label on the line for typing, as the toolbar's Add text does (#67).
  assertEquals(label?.does, { command: "app.line.label", input: { add: true } });
  assertEquals(label?.disabled, undefined);
  assertEquals(lineSubmenu(type), {
    checked: ["shape.elbowed"],
    ids: ["shape.straight", "shape.elbowed", "shape.curved"],
  });
  assertEquals(lineSubmenu(start).checked, ["startCap.none"]);
  assertEquals(lineSubmenu(end).checked, ["endCap.arrow"]);
  assertEquals(lineSubmenu(end).ids.length, 16);
  const straight = type !== undefined && "items" in type.does ? type.does.items[0] : undefined;
  assertEquals(straight?.does, {
    command: "board.connector.style",
    input: { ids: ["c1"], patch: { shape: "straight" } },
  });
  assertEquals(reverse?.does, { command: "board.connector.reverse", input: { ids: ["c1"] } });
  // Float ends and Set as default leave the menu.
  const ids = menu.sections.flat().map((row) => row.id);
  assertEquals(ids.includes("line-float") || ids.includes("set-line-default"), false);
});

Deno.test("menus: several connectors share a check only where they agree, as one change each", () => {
  const menu = connectorMenu([
    line("c1", { endCap: "arrow" }),
    line("c2"),
    line("c3", { shape: "straight" }),
  ]);
  const [label, type, ends] = menu.sections[0] ?? [];
  const [start, end] = ends !== undefined && "items" in ends.does ? ends.does.items : [];
  // A label is typed on one line at a time, so Add label is dimmed for three.
  assertEquals(label?.disabled, oneLineToLabel());
  assertEquals(lineSubmenu(type).checked, ["shape.straight"], "straight is every line's default");
  assertEquals(lineSubmenu(start).checked, ["startCap.none"]);
  assertEquals(lineSubmenu(end).checked, [], "the ends differ, so none is checked");
  const triangle = end !== undefined && "items" in end.does
    ? end.does.items.find((item) => item.id === "endCap.triangle")
    : undefined;
  assertEquals(triangle?.does, {
    command: "board.connector.style",
    input: { ids: ["c1", "c2", "c3"], patch: { endCap: "triangle" } },
  });
  // Every row's command takes the input the menu gives it, the connectors plugin's among them.
  const registry = CONNECTORS_REGISTRY;
  for (const row of [...(menu.sections[0] ?? []), ...lineSubmenu(end).ids.map(() => triangle)]) {
    const does = row === undefined ? undefined : "items" in row.does ? undefined : row.does;
    if (does === undefined || !("command" in does) || !("input" in does)) continue;
    assert(registry.get(does.command) !== undefined, does.command);
  }
});

Deno.test("menus: hostile: connector ids named like prototype words stay plain ids", async () => {
  await expectPrototypeUntouched(() => {
    const menu = connectorMenu(PROTOTYPE_WORDS.map((word) => line(word)));
    const reverse = menu.sections[0]?.[3];
    assertEquals(reverse?.does, {
      command: "board.connector.reverse",
      input: { ids: [...PROTOTYPE_WORDS] },
    });
  });
});

Deno.test("selection menu: Scale to original size scales what has one, and shows where it is declared", () => {
  const row = originalSizeRow([block("s1", "sticky", { w: 440, h: 400 }), block("f1", "frame")]);
  assertEquals(row?.does, { command: "board.block.original_size", input: { ids: ["s1"] } });
  assertEquals(row?.disabled, undefined);
  // A sticky already its S size dims the row; a frame alone or a text block alone has none.
  assertEquals(
    originalSizeRow([block("s1", "sticky", { w: 200, h: 200 })])?.disabled,
    atOriginalSize(),
  );
  for (const kind of ["frame", "textBlock"]) {
    assertEquals(originalSizeRow([block("x1", kind)]), null, kind);
  }
  // A sticky's interaction row declares no such row, so its menu leaves it out (ADR-0417 N1).
  const big = menuFor([block("s1", "sticky", { w: 440, h: 400 })]);
  assertEquals(big.sections.flat().some((item) => item.id === "original-size"), false);
});

Deno.test("selection menu: Group for two or more, Ungroup when a group is selected (#188)", () => {
  // The together group: Link to, Lock, Group or Ungroup, Create frame (ADR-0417 N1).
  const rows = (blocks: readonly SceneBlock[]) =>
    (menuFor(blocks).sections.find((section) => section.some((row) => row.id === "lock")) ?? [])
      .filter((row) => row.id !== "link-to")
      .map((row) => [row.label, row.disabled ?? ""]);
  // One block has nothing to group with; two in one place group; a group selected ungroups.
  assertEquals(rows([block("n1", "note")]), [["Lock", ""], ["Create frame", ""]]);
  assertEquals(rows([block("n1", "note"), block("n2", "note")]), [
    ["Lock", ""],
    ["Group", ""],
    ["Create frame", ""],
  ]);
  const members = { parent: "g" };
  assertEquals(rows([block("g", "group"), block("n1", "note", members)]).map(([row]) => row), [
    "Lock",
    "Group",
    "Ungroup",
    "Create frame",
  ]);
  // What the board would refuse stays in its place, dimmed with the reason in the reference
  // whiteboard's words.
  const split = [block("n1", "note"), block("n2", "note", { parent: "f" })];
  assertEquals(rows(split)[1], ["Group", "Items in different frames can't be grouped"]);
  const locked = [block("n1", "note"), block("n2", "note", { locked: true })];
  const unlocked = menuFor(locked).sections.flat().find((row) => row.id === "group");
  assertEquals(unlocked?.disabled, "Unlock items before grouping");
  const group = menuFor([block("n1", "note"), block("n2", "note")]).sections.flat()
    .find((row) => row.id === "group");
  assertEquals(group?.does, { command: "app.selection.group", input: {} });
});

Deno.test("selection menu: a group's kind rows open its menu and Ungroup is not shown twice (#1822)", () => {
  const kindRow = (id: string, label: string): MenuRow => ({
    id,
    label,
    does: { command: "app.selection.contents", input: {} },
  });
  const kindRows = [
    kindRow("ungroup", "Ungroup"),
    kindRow("select-members", "Select members"),
    kindRow("enter-group", "Enter group"),
  ];
  const labels = (rows: readonly MenuRow[]) => rows.map((row) => row.label);
  const menu = selectionMenu(kindRows, [block("g", "group")], {
    covers: true,
    lockedBy: () => undefined,
  });
  assertEquals(labels(menu.sections[0] ?? []), ["Ungroup", "Select members", "Enter group"]);
  const all = menu.sections.flat().filter((row) => row.id === "ungroup");
  assertEquals(all.length, 1, "Ungroup once, in the kind rows");
  // Two groups share the kind rows, and still show Ungroup once.
  const two = selectionMenu(kindRows, [block("g", "group"), block("h", "group")], {
    covers: true,
    lockedBy: () => undefined,
  });
  assertEquals(labels(two.sections[0] ?? []), ["Ungroup", "Select members", "Enter group"]);
  assertEquals(two.sections.flat().filter((row) => row.id === "ungroup").length, 1);
  // A group beside a note has no shared kind rows, so the together group keeps Ungroup.
  const mixed = menuFor([block("g", "group"), block("n1", "note", { parent: "g" })]);
  assertEquals(mixed.sections.flat().filter((row) => row.id === "ungroup").length, 1);
});

Deno.test("group keys: Ctrl+G groups and Ctrl+Shift+G ungroups, by the G key on any layout", () => {
  const board = keyBoard({ selection: ["n1", "n2"] });
  assertEquals(board.press("g", { ctrlKey: true, code: "KeyG" }), "handled");
  assertEquals(board.press("G", { ctrlKey: true, shiftKey: true, code: "KeyG" }), "handled");
  // A Russian layout types П on the G key.
  assertEquals(board.press("п", { ctrlKey: true, code: "KeyG" }), "handled");
  assertEquals(board.log, ["group", "ungroup", "group"]);
  const mac = keyBoard({ selection: ["n1", "n2"] }, "macos");
  mac.press("g", { metaKey: true, code: "KeyG" });
  assertEquals(mac.log, ["group"]);
  // Ungroup waits for a selection; neither runs while editing.
  const empty = keyBoard({ selection: [] });
  empty.press("G", { ctrlKey: true, shiftKey: true, code: "KeyG" });
  const editing = keyBoard({ selection: ["n1", "n2"], editing: true });
  editing.press("g", { ctrlKey: true, code: "KeyG" });
  assertEquals([...empty.log, ...editing.log], []);
});

Deno.test("group keys: Ctrl+G groups what a marquee just selected, and waits only mid-gesture", () => {
  // Mid-marquee the key waits; once the release ends the gesture, the same key groups.
  const board = keyBoard({ selection: ["n1", "n2"], busy: true });
  board.press("g", { ctrlKey: true, code: "KeyG" });
  assertFalse(board.log.includes("group"), board.log.join());
  board.state.busy = false;
  assertEquals(board.press("g", { ctrlKey: true, code: "KeyG" }), "handled");
  assertEquals(board.log.filter((entry) => entry === "group"), ["group"]);
});

/**
 * The rows of the submenu `id` in `rows`, or none.
 */
function submenu(rows: readonly MenuRow[], id: string): readonly MenuRow[] {
  const row = rows.find((one) => one.id === id);
  return row !== undefined && "items" in row.does ? row.does.items : [];
}

Deno.test("selection menu: Arrange, Move to layer lists the layers from the top, then New layer", () => {
  const layers = [
    { id: "default", name: "Default", locked: false },
    { id: "review", name: "Review", locked: false },
    { id: "fixed", name: "Fixed", locked: true },
  ];
  const menu = selectionMenu([], [block("n1", "note")], {
    lockedBy: () => undefined,
    covers: true,
    layers,
    selectionLayer: "review",
  });
  const arrange = submenu(menu.sections.flat(), "arrange");
  const moves = submenu(arrange, "move-to-layer");
  assertEquals(moves.map((row) => row.label), ["Fixed", "Review", "Default", "New layer"]);
  assertEquals(moves.map((row) => row.checked === true), [false, true, false, false]);
  // A locked layer is dimmed with the reason; every row moves by the layer's name.
  assertEquals(moves[0]?.disabled, lockedLayer());
  assertEquals(moves[1]?.does, {
    command: "app.selection.move_to_layer",
    input: { layer: "Review" },
  });
  assertEquals(moves[3]?.does, {
    command: "app.selection.move_to_layer",
    input: { layer: "Layer 2" },
  });
  // Without layers given, Arrange has its four rows alone.
  const plain = selectionMenu([], [block("n1", "note")], {
    lockedBy: () => undefined,
    covers: true,
  });
  assertEquals(submenu(plain.sections.flat(), "arrange").length, 4);
});

Deno.test("selection menu: New layer is dimmed on a board holding 200 layers", () => {
  const layers = Array.from({ length: 200 }, (_, at) => ({
    id: `l${at}`,
    name: `Name ${at}`,
    locked: false,
  }));
  const menu = selectionMenu([], [block("n1", "note")], {
    lockedBy: () => undefined,
    covers: true,
    layers,
    selectionLayer: null,
  });
  const moves = submenu(submenu(menu.sections.flat(), "arrange"), "move-to-layer");
  assertEquals(moves.length, 201);
  assertEquals(moves.at(-1)?.disabled !== undefined, true);
  assertEquals(moves.some((row) => row.checked === true), false);
});

Deno.test("menus: Add comment pins a comment to the one block, or where the board was clicked (#208)", () => {
  const row = menuFor([block("n1", "note")]).sections.flat().find((each) => each.id === "comment");
  assertEquals(row?.does, { command: "app.comment.add", input: { block: "n1" } });
  // Two blocks: the comment is pinned to the first in paint order, a frame taking none (#1834).
  const two = menuFor([block("n2", "note"), block("n1", "note")]).sections.flat();
  assertEquals(two.find((each) => each.id === "comment")?.does, {
    command: "app.comment.add",
    input: { block: "n1" },
  });
  const frames = menuFor([block("f1", "frame"), block("f2", "frame")]).sections.flat();
  assertEquals(frames.some((each) => each.id === "comment"), false);
  const board = boardRows(3).flat().find((each) => each.id === "comment");
  assertEquals(board?.does, { command: "app.comment.add", input: { at: { x: 120, y: -40 } } });
});

Deno.test("menus: Reset path is offered for one bent line, and only then (#102)", () => {
  // The line's own rows give it; the line's menu keeps the reference whiteboard's four and leaves
  // it out (N1).
  const own = (connectors: SceneConnector[]) =>
    connectorRows(connectors, { id: "delete", label: "Delete", does: { edit: { entry: "end" } } })
      .flat();
  const rows = (connectors: SceneConnector[]) => own(connectors).map((row) => row.id);
  const bent = { ...line("c1"), waypoints: [{ x: 5, y: 5 }] };
  assert(rows([bent]).includes("line-reset-path"));
  const shown = connectorMenu([bent]).sections.flat();
  assertEquals(shown.some((row) => row.id === "line-reset-path"), false, "not on the menu");
  const reset = own([bent]).find((row) => row.id === "line-reset-path");
  assertEquals(reset?.does, {
    command: "board.connector.waypoints.set",
    input: { id: "c1", points: [] },
  });
  // Straight lines, lines with an empty list and several lines have no such row.
  assert(!rows([line("c1")]).includes("line-reset-path"));
  assert(!rows([{ ...line("c1"), waypoints: [] }]).includes("line-reset-path"));
  assert(!rows([bent, { ...bent, id: "c2" }]).includes("line-reset-path"));
  assert(!rows([]).includes("line-reset-path"));
  // An id named like an inherited property is an ordinary id.
  for (const word of PROTOTYPE_WORDS) {
    const row = own([{ ...bent, id: word }]).find((each) => each.id === "line-reset-path");
    assertEquals(row?.does, {
      command: "board.connector.waypoints.set",
      input: { id: word, points: [] },
    });
  }
});

Deno.test("menus: Float ends floats every pinned end, dimmed when every end floats (#523)", () => {
  // The line's own rows give it; the line's menu leaves it out (ADR-0417 N1).
  const remove: MenuRow = { id: "delete", label: "Delete", does: { edit: { entry: "end" } } };
  const floatOf = (connectors: SceneConnector[]) =>
    connectorRows(connectors, remove).flat().find((row) => row.id === "line-float");
  const floating = connectorMenu([line("c1"), line("c2")]);
  assertEquals(floating.sections.flat().some((row) => row.id === "line-float"), false);
  const dimmed = floatOf([line("c1"), line("c2")]);
  assertEquals(dimmed?.disabled, endsFloat());
  const pinned: SceneConnector = { ...line("c3"), fromAnchor: "top" };
  const free: SceneConnector = { ...line("c4"), to: { x: 10, y: 20 }, toAnchor: "left" };
  const row = floatOf([line("c1"), pinned, free]);
  assertEquals(row?.disabled, undefined);
  assertEquals(row?.does, {
    command: "board.connector.float",
    input: { ids: ["c1", "c3", "c4"] },
  });
  // A free end never counts as pinned, whatever anchor it holds.
  const onlyFree = floatOf([free]);
  assertEquals(onlyFree?.disabled, endsFloat());
});

Deno.test("selection menu: Select similar by kind, and by color for one shared board color", () => {
  const sticky = (id: string, fill?: string) => ({
    ...block(id, "sticky"),
    style: fill === undefined ? {} : { fill },
  });
  // The toolbar and the palette keep Select similar; the right-click menu leaves it out (N1).
  const rowsOf = (blocks: readonly SceneBlock[]) => {
    assertEquals(menuFor(blocks).sections.flat().some((entry) => entry.id === SIMILAR_ID), false);
    const row = similarRow(blocks);
    return row !== null && "items" in row.does ? row.does.items : [];
  };
  const yellow = rowsOf([sticky("a", "yellow"), sticky("b", "yellow")]);
  assertEquals(yellow.map((row) => row.label), ["All stickies", "All yellow stickies"]);
  assertEquals(yellow.map((row) => row.does), [
    { command: "board.selection.similar", input: { by: ["kind"] } },
    { command: "board.selection.similar", input: { by: ["kind", "color"] } },
  ]);
  // Two colors, or a color that is no board color, offer the kind alone.
  assertEquals(rowsOf([sticky("a", "yellow"), sticky("b", "pink")]).map((row) => row.label), [
    "All stickies",
  ]);
  assertEquals(rowsOf([sticky("a", "#123456")]).map((row) => row.label), ["All stickies"]);
  // A sticky with no fill set shows its kind's default color.
  assertEquals(rowsOf([sticky("a")]).length, 2);
  // Two kinds offer no Select similar.
  assertEquals(rowsOf([sticky("a"), block("n", "note")]), []);
  // A frame's fill is a board color too; a new frame is white (#1872).
  assertEquals(rowsOf([block("f", "frame")]).map((row) => row.label), [
    "All frames",
    "All white frames",
  ]);
});

Deno.test("selection menu: Fit height to content is left out of a folded note's menu, kept for an open one (rule N2)", () => {
  const folded = labels(menuFor([block("n1", "note", { collapsed: true })]).sections).flat();
  assertFalse(folded.includes("Fit height to content"));
  const open = labels(menuFor([block("n1", "note")]).sections).flat();
  assert(open.includes("Fit height to content"));
  // Folded with an open note beside it: the row stays, for the open one.
  const mixed = menuFor([block("n1", "note", { collapsed: true }), block("n2", "note")]);
  assert(labels(mixed.sections).flat().includes("Fit height to content"));
});
