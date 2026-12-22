/**
 * @module
 * The menus of a table's toolbar (#1410, ADR-0331), worked out from the table as it is now: Sort
 * (Table order or a column, ascending or descending), Group (No grouping or a column), a column's
 * menu (its type, sorting by it, a column inserted on either side, moving it, removing it) and a
 * row's menu (a row inserted above or below, moving it, removing it). Every row runs one
 * registered command (`board.table.*`), one change and one undo step, so an agent does the same
 * through MCP. A row that cannot run says why. Each menu is plain data, so the popover that draws
 * it, the More menu that folds it and the tests read the same rows.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["The selected table and its held cell"] --> MENUS["sortMenu, groupMenu, columnMenu, rowMenu"]
 *   MENUS --> POPOVER["The toolbar's popover: the kit's Menu"]
 *   MENUS --> MORE["More: the rows folded"]
 *   POPOVER -->|"a row chosen"| RUN["board.table.*: one change"]
 * ```
 */
import {
  blockDefinition,
  columnName,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  shownRows,
  TABLE_COLUMN_TYPES,
  TABLE_SORT_DIRECTIONS,
  type TableColumn,
  type TableData,
  tableOf,
  type TableRow,
  type TableSortDirection,
} from "@notorious/model/blocks";
import {
  type ActionTarget,
  type CommandName,
  type MenuRow,
  type SelectionView,
} from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { DIRECTION_WORDS, SORT_WORDS, TYPE_WORDS } from "./tableWords.ts";

/**
 * The one selected table: its block's id and its data.
 */
export interface SelectedTable {
  readonly id: string;
  readonly table: TableData;
}

/**
 * The selected table with its held cell's column (and where it stands) and row.
 */
export interface HeldTable extends SelectedTable {
  readonly column: TableColumn;
  readonly at: number;
  readonly row: TableRow;
}

/**
 * Rows a menu draws together: a radio group, one of which is checked, under its label, or plain
 * actions. Groups are drawn with a separator between them.
 */
export interface MenuGroup {
  readonly label?: string;
  readonly radio?: boolean;
  readonly rows: readonly MenuRow[];
}

/**
 * A menu: its groups, in order.
 */
export type TableMenu = readonly MenuGroup[];

/**
 * The selected table, when the selection is one table alone and it is open; null for anything
 * else. A collapsed table (#1507) shows none of its rows, so its toolbar offers no sort, filter,
 * group, layout, row or column: Expand opens it first.
 */
export function tableIn(selection: SelectionView): SelectedTable | null {
  const [block, second] = selection.blocks;
  if (block === undefined || second !== undefined || block.collapsed) return null;
  if (blockDefinition(block.kind)?.fields.table !== true) return null;
  return { id: block.id, table: tableOf(block) };
}

/**
 * The selected table and its held cell, when one of its cells is held and the cell's row and
 * column are still there; null otherwise.
 */
export function heldIn(selection: SelectionView): HeldTable | null {
  const found = tableIn(selection);
  const cell = selection.cell;
  if (found === null || cell === undefined || cell === null || cell.table !== found.id) return null;
  const at = found.table.columns.findIndex((column) => column.id === cell.column);
  const column = found.table.columns[at];
  const row = found.table.rows.find((each) => each.id === cell.row);
  if (column === undefined || row === undefined) return null;
  return { ...found, column, at, row };
}

/**
 * The sort the table is shown in, when it names a column the table has; undefined otherwise.
 */
export function liveSort(
  table: TableData,
): { readonly column: string; readonly direction: TableSortDirection } | undefined {
  const sort = table.view?.sort;
  if (sort === undefined) return undefined;
  return table.columns.some((column) => column.id === sort.column) ? sort : undefined;
}

/**
 * The column the table's rows are grouped by, when it names one the table has.
 */
export function liveGroup(table: TableData): string | undefined {
  const group = table.view?.group;
  return table.columns.some((column) => column.id === group) ? group : undefined;
}

/**
 * The name a new column takes: "Column 4", the first such number no column is named, so a
 * command naming it by name finds one column.
 */
export function freshColumnName(table: TableData): string {
  const names = new Set(table.columns.map((column) => column.name.trim().toLowerCase()));
  for (let number = table.columns.length + 1;; number++) {
    const name = translate("table.newColumn", { number });
    if (!names.has(name.trim().toLowerCase())) return name;
  }
}

/**
 * The table's commands.
 */
export type TableCommand = Extract<CommandName, `board.table.${string}`>;

/**
 * A command and its input, as a menu row runs it.
 */
export function call(
  command: TableCommand,
  input: Readonly<Record<string, unknown>>,
): ActionTarget {
  return { command, input };
}

/**
 * Sort's menu: Table order or each column, then ascending or descending.
 */
export function sortMenu(found: SelectedTable): TableMenu {
  const { id, table } = found;
  const sort = liveSort(table);
  const direction = sort?.direction ?? "ascending";
  // A column chosen keeps the way the table is sorted now; Table order takes the sort away.
  const by = (column: string | null, way: TableSortDirection) =>
    call("board.table.sort", column === null ? { id, column } : { id, column, direction: way });
  const columns: MenuRow[] = [
    {
      id: "sort.none",
      label: translate("table.tableOrder"),
      checked: sort === undefined,
      does: by(null, direction),
    },
    ...table.columns.map((column, at): MenuRow => ({
      id: `sort.column.${column.id}`,
      label: columnName(column, at),
      checked: sort?.column === column.id,
      does: by(column.id, direction),
    })),
  ];
  // The ways wait for a column: with none, there is nothing to sort either way.
  const ways = TABLE_SORT_DIRECTIONS.map((way): MenuRow => ({
    id: `sort.${way}`,
    label: translate(DIRECTION_WORDS[way]),
    checked: sort !== undefined && direction === way,
    ...(sort === undefined ? { disabled: translate("table.sortFirst") } : {}),
    does: by(sort?.column ?? null, way),
  }));
  return [
    { label: translate("table.sortBy"), radio: true, rows: columns },
    { label: translate("table.order"), radio: true, rows: ways },
  ];
}

/**
 * Group's menu: No grouping or each column.
 */
export function groupMenu(found: SelectedTable): TableMenu {
  const { id, table } = found;
  const group = liveGroup(table);
  const rows: MenuRow[] = [
    {
      id: "group.none",
      label: translate("table.noGrouping"),
      checked: group === undefined,
      does: call("board.table.group", { id, column: null }),
    },
    ...table.columns.map((column, at): MenuRow => ({
      id: `group.column.${column.id}`,
      label: columnName(column, at),
      checked: group === column.id,
      does: call("board.table.group", { id, column: column.id }),
    })),
  ];
  return [{ label: translate("table.groupBy"), radio: true, rows }];
}

/**
 * The type submenu of a column's menu: each type, the column's checked.
 */
function typeRow(held: HeldTable): MenuRow {
  const items = TABLE_COLUMN_TYPES.map((type): MenuRow => ({
    id: `column.type.${type}`,
    label: translate(TYPE_WORDS[type]),
    checked: held.column.type === type,
    does: call("board.table.column.update", { id: held.id, column: held.column.id, type }),
  }));
  return { id: "column.type", label: translate("table.columnType"), icon: "type", does: { items } };
}

/**
 * Inserting a column on either side of the held one, and moving it, each refused by name at the
 * table's limit or its edges.
 */
function columnPlaceRows(held: HeldTable): MenuRow[] {
  const { id, table, column, at } = held;
  // A column goes before the one named: the held one (left), the one after it (right), or the
  // end; a move right goes before the column after the next one.
  const next = table.columns[at + 1]?.id;
  const past = table.columns[at + 2]?.id;
  const previous = table.columns[at - 1]?.id;
  const full = table.columns.length >= MAX_TABLE_COLUMNS
    ? { disabled: translate("table.columnLimit", { max: MAX_TABLE_COLUMNS }) }
    : {};
  const name = { name: freshColumnName(table) };
  // Each row is dimmed with its reason at the table's limit or its edges.
  return [
    {
      id: "column.insertLeft",
      label: translate("table.insertLeft"),
      icon: "arrow-left",
      ...full,
      does: call("board.table.column.add", { id, column: name, before: column.id }),
    },
    {
      id: "column.insertRight",
      label: translate("table.insertRight"),
      icon: "arrow-right",
      ...full,
      does: call("board.table.column.add", {
        id,
        column: name,
        ...(next === undefined ? {} : { before: next }),
      }),
    },
    {
      id: "column.moveLeft",
      label: translate("table.moveLeft"),
      icon: "chevron-left",
      ...(previous === undefined ? { disabled: translate("table.firstColumn") } : {}),
      does: call("board.table.column.move", {
        id,
        column: column.id,
        before: previous ?? column.id,
      }),
    },
    {
      id: "column.moveRight",
      label: translate("table.moveRight"),
      icon: "chevron-right",
      ...(next === undefined ? { disabled: translate("table.lastColumn") } : {}),
      does: call("board.table.column.move", {
        id,
        column: column.id,
        ...(past === undefined ? {} : { before: past }),
      }),
    },
  ];
}

/**
 * The held cell's column's menu: its type, sorting by it, a column on either side, moving it and
 * removing it. Renaming it is the popover's own field, which no menu row can hold.
 */
export function columnMenu(held: HeldTable): TableMenu {
  const { id, column } = held;
  const sort = liveSort(held.table);
  const sorted = (way: TableSortDirection): MenuRow => ({
    id: `column.sort.${way}`,
    label: translate(SORT_WORDS[way]),
    icon: way === "ascending" ? "arrow-up" : "arrow-down",
    checked: sort?.column === column.id && sort.direction === way,
    does: call("board.table.sort", { id, column: column.id, direction: way }),
  });
  return [
    { rows: [typeRow(held)] },
    { rows: [sorted("ascending"), sorted("descending")] },
    { rows: columnPlaceRows(held) },
    {
      rows: [{
        id: "column.remove",
        label: translate("table.removeColumn"),
        icon: "trash",
        danger: true,
        does: call("board.table.column.remove", { id, column: column.id }),
      }],
    },
  ];
}

/**
 * The rows of the held row's group, in the order the table shows them.
 */
function groupOf(held: HeldTable): readonly TableRow[] {
  const groups = shownRows(held.table).groups;
  return groups.find((group) => group.rows.some((row) => row.id === held.row.id))?.rows ?? [];
}

/**
 * Why the held row cannot move `way` in its group, or undefined when it can: a sorted table shows
 * its rows in the sort's order, and a row at its group's edge goes no further.
 */
function moveRefusal(
  held: HeldTable,
  index: number,
  count: number,
  way: "up" | "down",
): string | undefined {
  if (liveSort(held.table) !== undefined) return translate("table.sortedRows");
  if (index < 0) return translate("table.rowHidden");
  if (way === "up" && index === 0) return translate("table.firstRow");
  if (way === "down" && index >= count - 1) return translate("table.lastRow");
  return undefined;
}

/**
 * Moving the held row up or down past the row next to it as the table shows it, in the table's
 * own order, which its exports keep.
 */
function rowMoveRows(held: HeldTable): MenuRow[] {
  const { id, table, row } = held;
  // Up goes before the row shown above; down goes before the row after the one shown below, in
  // the table's own order, so it lands just past it.
  const shown = groupOf(held);
  const index = shown.findIndex((each) => each.id === row.id);
  const above = shown[index - 1]?.id;
  const below = shown[index + 1];
  const pastBelow = below === undefined
    ? undefined
    : table.rows[table.rows.findIndex((each) => each.id === below.id) + 1]?.id;
  // Each way says why it waits: a sorted table, its group's edge, a row hidden by a filter.
  const up = moveRefusal(held, index, shown.length, "up");
  const down = moveRefusal(held, index, shown.length, "down");
  return [
    {
      id: "row.moveUp",
      label: translate("table.moveUp"),
      icon: "chevron-up",
      ...(up === undefined ? {} : { disabled: up }),
      does: call("board.table.row.move", { id, row: row.id, before: above ?? row.id }),
    },
    {
      id: "row.moveDown",
      label: translate("table.moveDown"),
      icon: "chevron-down",
      ...(down === undefined ? {} : { disabled: down }),
      does: call("board.table.row.move", {
        id,
        row: row.id,
        ...(pastBelow === undefined ? {} : { before: pastBelow }),
      }),
    },
  ];
}

/**
 * The held cell's row's menu: a row inserted above or below it, moving it, and removing it.
 */
export function rowMenu(held: HeldTable): TableMenu {
  const { id, table, row } = held;
  // Inserted below, a row goes before the one after it in the table's own order, or at the end.
  const after = table.rows[table.rows.findIndex((each) => each.id === row.id) + 1]?.id;
  const full = table.rows.length >= MAX_TABLE_ROWS
    ? { disabled: translate("table.rowLimit", { max: MAX_TABLE_ROWS }) }
    : {};
  // Inserting, then moving, then removing, each a group of its own.
  return [
    {
      rows: [
        {
          id: "row.insertAbove",
          label: translate("table.insertAbove"),
          icon: "arrow-up",
          ...full,
          does: call("board.table.row.add", { id, before: row.id }),
        },
        {
          id: "row.insertBelow",
          label: translate("table.insertBelow"),
          icon: "arrow-down",
          ...full,
          does: call("board.table.row.add", after === undefined ? { id } : { id, before: after }),
        },
      ],
    },
    { rows: rowMoveRows(held) },
    {
      rows: [{
        id: "row.remove",
        label: translate("table.removeRow"),
        icon: "trash",
        danger: true,
        does: call("board.table.row.remove", { id, rows: [row.id] }),
      }],
    },
  ];
}

/**
 * A menu's rows, each group's in order, for More: a radio group's rows show their check.
 */
export function foldedMenu(menu: TableMenu): readonly MenuRow[] {
  return menu.flatMap((group) => group.rows);
}

/**
 * The row of `menu`, or of a submenu in it, whose id is `id`.
 */
export function menuRowNamed(menu: TableMenu, id: string): MenuRow | undefined {
  const find = (rows: readonly MenuRow[]): MenuRow | undefined => {
    for (const row of rows) {
      if (row.id === id) return row;
      const inner = "items" in row.does ? find(row.does.items) : undefined;
      if (inner !== undefined) return inner;
    }
    return undefined;
  };
  for (const group of menu) {
    const found = find(group.rows);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * What choosing row `id` of `menu` runs: nothing for a row that is not there, is dimmed, opens a
 * submenu, or is the checked one of a choice (choosing what is chosen changes nothing).
 */
export function chosenAction(menu: TableMenu, id: string): ActionTarget | null {
  const row = menuRowNamed(menu, id);
  if (row === undefined || row.disabled !== undefined || "items" in row.does) return null;
  if (row.checked === true) return null;
  return row.does;
}
