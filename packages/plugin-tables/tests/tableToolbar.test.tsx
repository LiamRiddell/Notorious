/**
 * @module
 * A table's toolbar (#1410, ADR-0331): the sections shown over one table selected alone (and its
 * cell's while one is held), the menus of Sort, Group, a column and a row, the Filter popover's
 * reading of values, and the popovers drawn. Every row's command takes its input through its own
 * schema. The paths people take: a column removed or retyped by someone else
 * while a popover is open, an agent sorting meanwhile, a filter value of the wrong type, a table
 * at its limits, a locked table, two tables selected; and hostile names throughout (prototype
 * names, script-shaped text, look-alike letters, broken characters).
 */
import "#plugin-words";
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_FILTERS,
  MAX_TABLE_ROWS,
  NO_STYLE,
  type TableData,
} from "@notorious/model/blocks";
import { createRegistry } from "@notorious/commands";
import { TABLES_COMMANDS } from "../commands.ts";
import { InputError } from "@notorious/protocol";
import type { ActionTarget, MenuRow, SelectionView } from "@notorious/app/plugin";
import {
  chosenAction,
  columnMenu,
  foldedMenu,
  freshColumnName,
  groupMenu,
  heldIn,
  liveSort,
  menuRowNamed,
  rowMenu,
  sortMenu,
  tableIn,
  type TableMenu,
} from "../src/tableMenus.ts";
import {
  filtersCall,
  filtersSaid,
  filterValue,
  liveFilters,
  newFilter,
  onColumn,
  roomForFilter,
  takesValue,
  testsFor,
  withFilter,
} from "../src/tableFilters.ts";
import { ColumnPanel, FilterPanel, menuItems, MenuPanel } from "../src/tablePanels.tsx";
import { composePage } from "@notorious/app/page";
import { TABLES_PAGE } from "../module.ts";

// The menus read whether a block holds a table from its kind's definition, which the plugin
// hands in here (ADR-0368).
composePage([TABLES_PAGE]);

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

/**
 * The selection of the kit table alone, with cell `row`, `column` held when given.
 */
function selected(
  table: TableData = kitTable(),
  cell?: { readonly row: string; readonly column: string },
): SelectionView {
  return {
    blocks: [tableBlock(table)],
    ...(cell === undefined ? {} : { cell: { table: "kit", ...cell } }),
  };
}

/**
 * The registry the commands are read from, made once.
 */
// The tables plugin's own commands, which its rows run (ADR-0389).
const REGISTRY = createRegistry([TABLES_COMMANDS]);

/**
 * Reads what a row runs through its registered command's own input schema, as the board reads
 * it: true when the command takes it, its InputError thrown when it does not. Planning it on a
 * board is the commands' and the server's tests' part (tableCommand.test.ts).
 */
function taken(does: ActionTarget): boolean {
  assert("command" in does && "input" in does, "a command with one input");
  const command = REGISTRY.edit(does.command);
  assert(command !== undefined, `${does.command} is registered`);
  command.input.read(does.input, "input");
  return true;
}

/**
 * Every row of a menu, submenus' rows too.
 */
function everyRow(menu: TableMenu): MenuRow[] {
  const walk = (rows: readonly MenuRow[]): MenuRow[] =>
    rows.flatMap((row) => "items" in row.does ? [row, ...walk(row.does.items)] : [row]);
  return menu.flatMap((group) => walk(group.rows));
}

/**
 * The input of a row that runs one command.
 */
function inputOf(row: MenuRow | undefined): unknown {
  assert(row !== undefined && "input" in row.does, "a row running one command");
  return row.does.input;
}

Deno.test("table toolbar: Sort's menu sorts by a column, each way, for everyone", () => {
  const found = tableIn(selected());
  assert(found !== null);
  const menu = sortMenu(found);
  assertEquals(menu.map((group) => group.radio), [true, true]);
  assertEquals(menuRowNamed(menu, "sort.none")?.checked, true);
  // The directions wait for a column.
  assert(menuRowNamed(menu, "sort.ascending")?.disabled !== undefined);
  const byWeight = chosenAction(menu, "sort.column.kg");
  assert(byWeight !== null);
  assert(taken(byWeight));
  // Sorted, its column is checked, Table order runs, choosing the checked row runs nothing.
  const sorted = kitTable({ view: { sort: { column: "kg", direction: "descending" } } });
  const again = sortMenu({ id: "kit", table: sorted });
  assertEquals(chosenAction(again, "sort.column.kg"), null);
  assertEquals(menuRowNamed(again, "sort.descending")?.checked, true);
  assertEquals(inputOf(menuRowNamed(again, "sort.ascending")), {
    id: "kit",
    column: "kg",
    direction: "ascending",
  });
  assertEquals(inputOf(menuRowNamed(again, "sort.none")), { id: "kit", column: null });
  // A row not there, a dimmed one and a submenu run nothing.
  assertEquals(chosenAction(again, "__proto__"), null);
  assertEquals(chosenAction(menu, "sort.ascending"), null);
});

Deno.test("table toolbar: an agent's sort and a removed column change the menus open over them", () => {
  const before = sortMenu({ id: "kit", table: kitTable() });
  const agent = kitTable({ view: { sort: { column: "item", direction: "ascending" } } });
  const after = sortMenu({ id: "kit", table: agent });
  // A different menu, so the open popover draws the agent's sort at once.
  assertNotEquals(JSON.stringify(before), JSON.stringify(after));
  assertEquals(menuRowNamed(after, "sort.column.item")?.checked, true);
  // A sort or group whose column someone removed reads as none.
  const gone = kitTable({
    columns: kitTable().columns.filter((column) => column.id !== "item"),
    view: { sort: { column: "item", direction: "ascending" }, group: "item" },
  });
  assertEquals(liveSort(gone), undefined);
  assertEquals(menuRowNamed(sortMenu({ id: "kit", table: gone }), "sort.none")?.checked, true);
  assertEquals(menuRowNamed(groupMenu({ id: "kit", table: gone }), "group.none")?.checked, true);
  assertEquals(menuRowNamed(sortMenu({ id: "kit", table: gone }), "sort.column.item"), undefined);
});

Deno.test("table toolbar: Group's menu groups by a column or none, each a change", () => {
  const menu = groupMenu({ id: "kit", table: kitTable() });
  const byStatus = chosenAction(menu, "group.column.status");
  assert(byStatus !== null);
  assert(taken(byStatus));
  const grouped = groupMenu({ id: "kit", table: kitTable({ view: { group: "status" } }) });
  assertEquals(chosenAction(grouped, "group.column.status"), null);
  const none = chosenAction(grouped, "group.none");
  assert(none !== null);
  assert(taken(none));
});

Deno.test("table toolbar: the Column menu types, sorts, inserts, moves and removes its column", () => {
  const held = heldIn(selected(kitTable(), { row: "r2", column: "kg" }));
  assert(held !== null);
  const menu = columnMenu(held);
  const rows = everyRow(menu);
  assertEquals(menuRowNamed(menu, "column.type.number")?.checked, true);
  // Every row plans one change on a real board.
  for (const row of rows) {
    if ("items" in row.does || row.disabled !== undefined) continue;
    assert(taken(row.does), row.id);
  }
  assertEquals(inputOf(menuRowNamed(menu, "column.insertLeft")), {
    id: "kit",
    column: { name: "Column 4" },
    before: "kg",
  });
  assertEquals(inputOf(menuRowNamed(menu, "column.insertRight")), {
    id: "kit",
    column: { name: "Column 4" },
    before: "status",
  });
  assertEquals(inputOf(menuRowNamed(menu, "column.moveLeft")), {
    id: "kit",
    column: "kg",
    before: "item",
  });
  assertEquals(inputOf(menuRowNamed(menu, "column.moveRight")), { id: "kit", column: "kg" });
  assertEquals(menuRowNamed(menu, "column.remove")?.danger, true);
});

Deno.test("table toolbar: the Column menu at the table's edges and limit says why a row waits", () => {
  const first = heldIn(selected(kitTable(), { row: "r1", column: "item" }));
  const last = heldIn(selected(kitTable(), { row: "r1", column: "status" }));
  assert(first !== null && last !== null);
  assert(menuRowNamed(columnMenu(first), "column.moveLeft")?.disabled !== undefined);
  assert(menuRowNamed(columnMenu(last), "column.moveRight")?.disabled !== undefined);
  assertEquals(inputOf(menuRowNamed(columnMenu(last), "column.insertRight")), {
    id: "kit",
    column: { name: "Column 4" },
  });
  const full = kitTable({
    columns: Array.from({ length: MAX_TABLE_COLUMNS }, (_, at) => ({
      id: `c${at}`,
      name: `Column ${at + 1}`,
      type: "text" as const,
      order: `V${String(at).padStart(3, "0")}`,
    })),
  });
  const atLimit = heldIn(selected(full, { row: "r1", column: "c0" }));
  assert(atLimit !== null);
  assertStringIncludes(
    menuRowNamed(columnMenu(atLimit), "column.insertLeft")?.disabled ?? "",
    "50",
  );
  assertEquals(chosenAction(columnMenu(atLimit), "column.insertLeft"), null);
});

Deno.test("table toolbar: a new column's name is one no column has, whatever the names", () => {
  assertEquals(freshColumnName(kitTable()), "Column 4");
  const taken = kitTable({
    columns: [
      ...kitTable().columns,
      { id: "c4", name: " column 4 ", type: "text", order: "V4" },
      { id: "c5", name: "COLUMN 5", type: "text", order: "V5" },
    ],
  });
  assertEquals(freshColumnName(taken), "Column 6");
  assertEquals(freshColumnName(kitTable({ columns: [] })), "Column 1");
  for (const word of PROTOTYPE_WORDS) {
    const named = kitTable({ columns: [{ id: "x", name: word, type: "text", order: "V1" }] });
    assertEquals(freshColumnName(named), "Column 2", word);
  }
});

Deno.test("table toolbar: the Row menu inserts, moves within its group and removes its row", () => {
  const held = heldIn(selected(kitTable(), { row: "r2", column: "item" }));
  assert(held !== null);
  const menu = rowMenu(held);
  for (const row of everyRow(menu)) {
    if (row.disabled !== undefined) continue;
    assert(taken(row.does), row.id);
  }
  assertEquals(inputOf(menuRowNamed(menu, "row.insertAbove")), { id: "kit", before: "r2" });
  assertEquals(inputOf(menuRowNamed(menu, "row.insertBelow")), { id: "kit", before: "r3" });
  assertEquals(inputOf(menuRowNamed(menu, "row.moveUp")), { id: "kit", row: "r2", before: "r1" });
  assertEquals(inputOf(menuRowNamed(menu, "row.moveDown")), { id: "kit", row: "r2", before: "r4" });
  assertEquals(inputOf(menuRowNamed(menu, "row.remove")), { id: "kit", rows: ["r2"] });
  // Grouped by status, Tent and Map are a group: Map moves up past Tent, not past Stove.
  const grouped = kitTable({ view: { group: "status" } });
  const map = heldIn(selected(grouped, { row: "r3", column: "item" }));
  assert(map !== null);
  assertEquals(inputOf(menuRowNamed(rowMenu(map), "row.moveUp")), {
    id: "kit",
    row: "r3",
    before: "r1",
  });
  assert(menuRowNamed(rowMenu(map), "row.moveDown")?.disabled !== undefined, "last of its group");
});

Deno.test("table toolbar: a sorted table's rows do not move, and a full one takes no row", () => {
  const sorted = kitTable({ view: { sort: { column: "kg", direction: "ascending" } } });
  const held = heldIn(selected(sorted, { row: "r2", column: "item" }));
  assert(held !== null);
  const menu = rowMenu(held);
  assertStringIncludes(menuRowNamed(menu, "row.moveUp")?.disabled ?? "", "Table order");
  assertEquals(chosenAction(menu, "row.moveDown"), null);
  const full = kitTable({
    rows: Array.from({ length: MAX_TABLE_ROWS }, (_, at) => ({
      id: `r${at + 1}`,
      order: `V${String(at).padStart(4, "0")}`,
      cells: {},
    })),
  });
  const last = heldIn(selected(full, { row: "r1", column: "item" }));
  assert(last !== null);
  assertStringIncludes(menuRowNamed(rowMenu(last), "row.insertBelow")?.disabled ?? "", "1,000");
  // A row filtered out of view has no neighbors to move past.
  const hidden = kitTable({ view: { filters: [{ column: "item", test: "is", value: "Tent" }] } });
  const stove = heldIn(selected(hidden, { row: "r2", column: "item" }));
  assert(stove !== null);
  assert(menuRowNamed(rowMenu(stove), "row.moveUp")?.disabled !== undefined);
});

Deno.test("table toolbar: a held cell whose row or column is gone has no menus", () => {
  const gone = kitTable({ columns: kitTable().columns.filter((column) => column.id !== "kg") });
  assertEquals(heldIn(selected(gone, { row: "r1", column: "kg" })), null);
  assertEquals(heldIn(selected(kitTable(), { row: "nope", column: "kg" })), null);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(heldIn(selected(kitTable(), { row: word, column: word })), null, word);
  }
  // A selection of something that is no table, or of nothing, has no table.
  assertEquals(tableIn({ blocks: [] }), null);
  assertEquals(tableIn({ blocks: [tableBlock(kitTable(), { kind: "note" })] }), null);
});

Deno.test("table toolbar: filter tests follow the column's type", () => {
  assertEquals(testsFor("text"), ["contains", "is", "isNot", "empty", "notEmpty"]);
  assert(testsFor("number").includes("above") && testsFor("date").includes("below"));
  assertFalse(testsFor("choice").includes("contains"));
  assertFalse(takesValue("empty"));
  assert(takesValue("above"));
  // A column made a number keeps a test it offers, and takes its first otherwise.
  const number = { id: "item", name: "Item", type: "number" as const, order: "V1" };
  assertEquals(onColumn({ column: "item", test: "contains", value: "Tent" }, number, 0), {
    column: "item",
    test: "is",
  });
  assertEquals(onColumn({ column: "item", test: "is", value: "1,200" }, number, 0), {
    column: "item",
    test: "is",
    value: "1200",
  });
});

Deno.test("table toolbar: a filter value of the wrong type is refused naming its column", () => {
  const [item, kg, status] = kitTable().columns;
  assert(item !== undefined && kg !== undefined && status !== undefined);
  const refused = filterValue(kg, 1, "above", "heavy");
  assert("problem" in refused);
  assertStringIncludes(refused.problem, "__proto__ takes a number");
  assertEquals(filterValue(kg, 1, "below", "1,200"), { value: "1200" });
  assertEquals(filterValue(status, 2, "is", "packed"), { value: "Packed" });
  assert("problem" in filterValue(status, 2, "is", "Lost"));
  // Any text may be contained, script-shaped too; it is compared, never drawn as markup.
  assertEquals(filterValue(item, 0, "contains", "<img src=x onerror=alert(1)>"), {
    value: "<img src=x onerror=alert(1)>",
  });
  // Empty and not empty take no value; too long or broken text is refused.
  assertEquals(filterValue(item, 0, "empty", "anything"), { value: "" });
  assert("problem" in filterValue(item, 0, "contains", "x".repeat(1_001)));
  assert("problem" in filterValue(item, 0, "contains", "broken \uD800"));
  // Look-alike digits are no number.
  assert("problem" in filterValue(kg, 1, "above", "１２"));
});

Deno.test("table toolbar: a removed column's filter leaves the popover and the next change", () => {
  const filters = [
    { column: "item", test: "contains" as const, value: "t" },
    { column: "gone", test: "empty" as const },
  ];
  const table = kitTable({ view: { filters } });
  const live = liveFilters(table);
  assertEquals(live.map((filter) => filter.column), ["item"]);
  const sent = filtersCall("kit", withFilter(live, 0, { column: "kg", test: "above", value: "1" }));
  assertEquals(sent, {
    command: "board.table.filter",
    input: { id: "kit", filters: [{ column: "kg", test: "above", value: "1" }] },
  });
  assert(taken(sent));
  // Out of range, the list stays as it is; null removes.
  assertEquals(withFilter(live, 5, null), live);
  assertEquals(withFilter(live, -1, null), live);
  assertEquals(withFilter(live, Number.NaN, null), live);
  assertEquals(withFilter(live, 0, null), []);
  assertEquals(filtersSaid([]), undefined);
  assertEquals(filtersSaid(live), "1 filter");
});

Deno.test("table toolbar: at most eight filters, and none on a table with no columns", () => {
  const many = Array.from({ length: MAX_TABLE_FILTERS }, () => ({
    column: "item",
    test: "notEmpty" as const,
  }));
  assertFalse(roomForFilter(many));
  assert(roomForFilter(many.slice(1)));
  const call = filtersCall("kit", [...many, ...many]);
  assert("input" in call);
  assertEquals(JSON.stringify(call.input).match(/notEmpty/g)?.length, MAX_TABLE_FILTERS);
  assertEquals(newFilter({ columns: [] }), null);
  assertEquals(newFilter(kitTable()), { column: "item", test: "contains" });
});

Deno.test("table toolbar: rows name parts by id, and a hostile id is the schema's refusal", () => {
  // Every column named after the prototype: the rows still name columns and rows by their ids.
  const hostile = kitTable({
    columns: PROTOTYPE_WORDS.slice(0, 3).map((word, at) => ({
      id: `c${at}`,
      name: word,
      type: "text" as const,
      order: `V${at}`,
    })),
  });
  const held = heldIn(selected(hostile, { row: "r2", column: "c1" }));
  assert(held !== null);
  for (const row of [...everyRow(columnMenu(held)), ...everyRow(rowMenu(held))]) {
    if ("items" in row.does || row.disabled !== undefined) continue;
    assert(taken(row.does), row.id);
  }
  // A row id no table part can have is refused by the schema, never a crash.
  assertThrows(
    () => taken({ command: "board.table.row.remove", input: { id: "kit", rows: ["__proto__"] } }),
    InputError,
  );
});

Deno.test("table toolbar: the menus draw as the kit's Menu, every name as text", () => {
  const hostile = kitTable({
    columns: [
      { id: "item", name: "<script>alert(1)</script>", type: "text", order: "V1" },
      { id: "kg", name: "Wеight", type: "number", order: "V2" },
    ],
  });
  const items = menuItems(sortMenu({ id: "kit", table: hostile }));
  assertEquals(
    items.filter((item) => typeof item !== "string" && item.type === "separator").length,
    1,
  );
  const noop = () => {};
  const props = { label: "Sort", keyboard: false, run: noop, onClose: noop };
  const sort = renderToStaticMarkup(
    <MenuPanel {...props} menu={sortMenu({ id: "kit", table: hostile })} />,
  );
  assertFalse(sort.includes("<script>"));
  assertStringIncludes(sort, "&lt;script&gt;");
  const held = heldIn(selected(hostile, { row: "r1", column: "item" }));
  assert(held !== null);
  const column = renderToStaticMarkup(
    <ColumnPanel
      {...props}
      data={{
        id: "kit",
        column: "item",
        name: hostile.columns[0]?.name ?? "",
        menu: columnMenu(held),
      }}
    />,
  );
  assertStringIncludes(column, "Rename column");
  assertFalse(column.includes("<script>"));
  const filter = renderToStaticMarkup(
    <FilterPanel
      {...props}
      data={{
        id: "kit",
        columns: hostile.columns,
        filters: [{ column: "item", test: "contains", value: "<b>bold</b>" }],
      }}
    />,
  );
  assertFalse(filter.includes("<b>bold</b>"));
  assertStringIncludes(filter, "Add filter");
  // Add filter is on the right of Clear filters: the primary action last.
  assert(filter.indexOf("Clear filters") < filter.indexOf("Add filter"));
});

Deno.test("table toolbar: More folds each popover into rows a menu runs", () => {
  const held = heldIn(selected(kitTable(), { row: "r1", column: "item" }));
  assert(held !== null);
  const rows = foldedMenu(columnMenu(held));
  assert(rows.some((row) => row.id === "column.type"));
  assert(rows.every((row) => "items" in row.does || "command" in row.does));
});
