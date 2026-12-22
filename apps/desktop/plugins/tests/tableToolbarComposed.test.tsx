/**
 * @module
 * The tables plugin's toolbar and right-click menu as the app composes them (#1410, #1507,
 * ADR-0331): one table selected shows Sort, Filter, Group, Layout and Add, and a held cell its
 * Column, Row and Files menus first; two tables, a cell of another table and a locked table show
 * none of it, and someone else holding the table dims it; the Column menu's popup is the one a
 * press on a column's name opens; an open table offers Collapse or expand and a folded one offers
 * it and not its row tools; and the right-click menu offers Collapse, or Expand once folded. The
 * sections are the ones the plugin hands the page (`TABLE_KIND`), composed by the app's bar.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertNotEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE, type TableData } from "@notorious/model/blocks";
import {
  APP_KEY_MAP,
  COLUMN_MENU_POPUP,
  composeToolbar,
  popoverPopupId,
  RAIL_SLOTS,
  selectionMenu,
} from "@notorious/app";
import { composePage } from "@notorious/app/page";
import { TABLE_CELL_SECTION_ID } from "@notorious/app/plugin";
import { TABLE_KIND } from "@notorious/plugin-tables";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

// The bar and the menu read the table's view through the page's composition.
composePage(PAGE_PLUGIN_PACKAGES);

/**
 * The table's view, as the plugin hands it to the page.
 */
const TABLE_VIEW = TABLE_KIND.view;

/**
 * The section of a table's selected cell.
 */
const TABLE_CELL_SECTION = TABLE_VIEW.toolbar.find((section) =>
  section.id === TABLE_CELL_SECTION_ID
);

/**
 * The kit table: an item, its weight named after the prototype, and a status, four rows.
 */
function kitTable(fields: Partial<TableData> = {}): TableData {
  return {
    columns: [
      { id: "item", name: "Item", type: "text", order: "V1" },
      { id: "kg", name: "__proto__", type: "number", order: "V2" },
      {
        id: "status",
        name: "Status",
        type: "choice",
        order: "V3",
        choices: [{ id: "packed", name: "Packed", color: "green" }, { id: "buy", name: "To buy" }],
      },
    ],
    rows: [
      { id: "r1", order: "V1", cells: { item: "Tent", kg: "2.4", status: "packed" } },
      { id: "r2", order: "V2", cells: { item: "Stove", kg: "1.1", status: "buy" } },
      { id: "r3", order: "V3", cells: { item: "Map", kg: "0.1", status: "packed" } },
      { id: "r4", order: "V4", cells: {} },
    ],
    ...fields,
  };
}

/**
 * A table block holding `table`.
 */
function tableBlock(table: TableData, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "kit",
    kind: "table",
    x: 0,
    y: 0,
    w: 480,
    h: 260,
    title: "Kit",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    table,
    ...fields,
  };
}

const KIT: TableData = {
  columns: [
    { id: "name", name: "Name", type: "text", order: "V1" },
    { id: "kg", name: "Weight", type: "number", order: "V2" },
  ],
  rows: [
    { id: "r1", order: "V1", cells: { name: "<script>alert(1)</script>", kg: "2.4" } },
    { id: "r2", order: "V2", cells: { name: "Stove", kg: "1.1" } },
    { id: "r3", order: "V3", cells: {} },
  ],
};

Deno.test("table toolbar: one table selected shows Sort, Filter, Group, Layout and Add", () => {
  const offers = [{
    kind: "table",
    sections: TABLE_VIEW.toolbar,
    blocks: [tableBlock(kitTable())],
  }];
  const bar = composeToolbar(offers, { editing: false, covers: true, lockedBy: () => undefined });
  const controls = bar.flatMap((section) =>
    section.controls.map((entry) => `${section.id}.${entry.control.id}`)
  );
  for (
    const id of ["table.view.sort", "table.view.filter", "table.view.group", "table.view.layout"]
  ) {
    assert(controls.includes(id), id);
  }
  assert(controls.includes("table.add.add"));
  assertFalse(controls.includes("table.cell.column"), "no cell held, no Column menu");
  // A cell held adds its Column and Row menus and its row's Files (#1411), first on the bar.
  const held = composeToolbar(offers, {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
    cell: { table: "kit", row: "r2", column: "kg" },
  });
  assertEquals(held[0]?.id, "table.cell");
  assertEquals(held[0]?.controls.map((entry) => entry.control.id), ["column", "row", "files"]);
  // The popover cells carry their popovers, the Layout cell its two choices.
  const view = held.find((section) => section.id === "table.view");
  assert(
    view?.controls.every((entry) => entry.popover !== undefined || entry.control.id === "layout"),
  );
  assertEquals(view?.controls.find((entry) => entry.control.id === "layout")?.state, "grid");
});

Deno.test("table toolbar: two tables, a held cell of another table and a locked table show none of it", () => {
  const two = [{
    kind: "table",
    sections: TABLE_VIEW.toolbar,
    blocks: [tableBlock(kitTable()), tableBlock(kitTable(), { id: "other" })],
  }];
  const options = { editing: false, covers: true, lockedBy: () => undefined };
  assertFalse(composeToolbar(two, options).some((section) => section.id.startsWith("table.")));
  const one = [{ kind: "table", sections: TABLE_VIEW.toolbar, blocks: [tableBlock(kitTable())] }];
  const elsewhere = composeToolbar(one, {
    ...options,
    cell: { table: "other", row: "r1", column: "item" },
  });
  assertFalse(elsewhere.some((section) => section.id === "table.cell"), "a cell of another table");
  const locked = [{
    kind: "table",
    sections: TABLE_VIEW.toolbar,
    blocks: [tableBlock(kitTable(), { locked: true })],
  }];
  const bar = composeToolbar(locked, options);
  assertFalse(bar.some((section) => section.id.startsWith("table.")), "a locked table");
  assert(bar.some((section) => section.id === "unlock"));
  // Someone else holding the table dims every control, naming them.
  const held = composeToolbar(one, { ...options, lockedBy: () => "Ada" });
  const sort = held.find((section) => section.id === "table.view")?.controls[0];
  assertNotEquals(sort?.enabled, true);
});

Deno.test("table toolbar: the Column menu's popup is the one a press on a column's name opens", () => {
  assert(TABLE_CELL_SECTION !== undefined, "the table's cell section");
  const section = { id: TABLE_CELL_SECTION.id, order: 0, priority: 0, group: "", controls: [] };
  const entry = TABLE_CELL_SECTION.controls[0];
  assert(entry !== undefined);
  const composed = {
    control: entry,
    state: undefined,
    enabled: true as const,
    does: { items: [] },
  };
  assertEquals(popoverPopupId(section, composed), COLUMN_MENU_POPUP);
});

/**
 * The controls the table's toolbar shows over `blocks`, as `section.control` ids.
 */
function controlsOver(
  blocks: readonly SceneBlock[],
  cell?: { readonly table: string; readonly row: string; readonly column: string },
): string[] {
  const bar = composeToolbar([{ kind: "table", sections: TABLE_VIEW.toolbar, blocks }], {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
    ...(cell === undefined ? {} : { cell }),
  });
  return bar.flatMap((section) =>
    section.controls.map((entry) => `${section.id}.${entry.control.id}`)
  );
}

Deno.test("table fold: an open table offers Collapse or expand, and a collapsed one offers it and not its row tools", () => {
  const open = controlsOver([tableBlock(KIT)]);
  assert(open.includes("collapse.collapse"));
  assert(open.includes("table.view.sort"));
  const held = { table: "kit", row: "r1", column: "name" };
  const closed = controlsOver([tableBlock(KIT, { collapsed: true })], held);
  assert(closed.includes("collapse.collapse"));
  assertFalse(closed.some((id) => id.startsWith("table.")), closed.join());
  // The toggle reads as folded, so it expands.
  const bar = composeToolbar(
    [{
      kind: "table",
      sections: TABLE_VIEW.toolbar,
      blocks: [tableBlock(KIT, { collapsed: true })],
    }],
    { editing: false, covers: true, lockedBy: () => undefined },
  );
  assertEquals(bar.find((section) => section.id === "collapse")?.controls[0]?.state, true);
});

Deno.test("table fold: the right-click menu offers Collapse or expand for a table, and Expand once folded", () => {
  const options = { covers: true, lockedBy: () => undefined };
  const rowOf = (block: SceneBlock) =>
    selectionMenu([], [block], options).sections.flat().find((row) => row.id === "collapse");
  const open = rowOf(tableBlock(KIT));
  assert(open !== undefined, "an open table's menu has the row");
  assert("command" in open.does);
  assertEquals(open.does.command, "board.block.collapse");
  const closed = rowOf(tableBlock(KIT, { collapsed: true }));
  assert(closed !== undefined && "command" in closed.does);
  assertEquals(closed.does.command, "board.block.expand");
});

Deno.test("table view: its slot is after the reference whiteboard's core tools on the rail, picked with Y, and its name opens selected", () => {
  const ids = RAIL_SLOTS.map((slot) => slot.id);
  // After the tools the reference whiteboard's rail has and the note (fiveStars 02).
  assert(ids.indexOf("table") > ids.indexOf("note"), "after the note");
  assert(ids.indexOf("table") > ids.indexOf("comment"), "after Comment");
  assertEquals(APP_KEY_MAP.label("app.tool.set", { tool: "table" }), "Y");
  const tool = TABLE_VIEW.tool;
  assert(tool !== null);
  assertEquals([tool.key, tool.railPlace, tool.icon, tool.label], ["Y", 11, "table", "Table"]);
  // Its name is edited in its title bar, all of it selected, after it is added and on a press.
  const named = { field: "title", entry: "select-all" } as const;
  assertEquals(TABLE_VIEW.editing?.onEnter, named);
  assertEquals(TABLE_VIEW.editing?.onPointer({ x: 12, y: 34 }), named);
  // Its row opens the name on create and never edits on typing (ADR-0417).
  const row = TABLE_VIEW.definition.interaction;
  assertEquals([row.onCreate, row.typing], ["edit", "none"]);
  assertEquals(TABLE_VIEW.card.offsetTop, 0);
  assert(TABLE_VIEW.card.measuresHeight);
});
