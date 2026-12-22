/**
 * @module
 * A table's own toolbar sections (#1410, ADR-0331), shown over one table selected alone:
 *
 * - **How it is shown**: Sort (Table order or a column, ascending or descending), Filter (a line a
 *   filter: column, test, value), Group (No grouping or a column) and Layout (a grid or cards),
 *   each lit while it is set, the same view for everyone; and Add, a row or a column at the end.
 * - **Its selected cell**, while one of its cells is selected (#1409): Column, the cell's
 *   column's menu (rename it, change its type, sort by it, insert a column on either side, move
 *   it, remove it), Row, the cell's row's menu (insert a row above or below, move it, attach
 *   files to it, remove it), and Files, the row's files (#1411): each downloaded, made the cover,
 *   moved by drag or by keyboard, or taken away, and Attach files. A press on a column's name
 *   opens its Column menu.
 *
 * Each popover reads the table when the bar is composed, so a change someone else or an agent
 * makes while it is open shows in it; every choice is a registered `board.table.*` command, one
 * change and one undo step, and an agent's MCP tool too. A table locked in place shows Unlock
 * alone, as every kind does.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["One table, maybe a held cell"] --> VIEW["table.view: Sort, Filter, Group, Layout"]
 *   SELECTION --> ADD["table.add: a row, a column"]
 *   SELECTION -->|"a cell held"| CELL["table.cell: Column, Row"]
 *   VIEW & ADD & CELL --> RUN["board.table.*: one change each"]
 * ```
 */
import {
  columnName,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  type TableLayout,
  tableLayout,
} from "@notorious/model/blocks";
import {
  type ControlChoice,
  type ControlEnabled,
  type KindPopover,
  type PopoverView,
  SECTION_GROUP,
  SECTION_ORDER,
  type SelectionView,
  TABLE_CELL_SECTION_ID,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { translate, worded } from "./tablesWords.ts";
import { cellPlace } from "./cellReading.ts";
import {
  columnMenu,
  foldedMenu,
  freshColumnName,
  groupMenu,
  heldIn,
  liveGroup,
  liveSort,
  rowMenu,
  sortMenu,
  tableIn,
  type TableMenu,
} from "./tableMenus.ts";
import { filtersCall, filtersSaid, liveFilters } from "./tableFilters.ts";
import { ColumnPanel, FilterPanel, MenuPanel } from "./tablePanels.tsx";
import { attachRow, fileRows, filesData } from "./tableFileMenus.ts";
import { FilesPanel } from "./tableFilesPanel.tsx";
import { LAYOUT_WORDS, SORTED_WORDS } from "./tableWords.ts";

/**
 * A popover of a menu, read from the selection by `menuOf`: its key is the menu itself.
 */
function menuPopover(
  menuOf: (selection: SelectionView) => TableMenu | null,
  look: (selection: SelectionView) => { readonly active: boolean; readonly says?: string },
): KindPopover {
  return {
    popup: "menu",
    open: (selection) => {
      const menu = menuOf(selection);
      if (menu === null) return null;
      return {
        key: JSON.stringify(menu),
        ...look(selection),
        draw: (props) => <MenuPanel {...props} menu={menu} />,
      };
    },
    rows: (selection) => {
      const menu = menuOf(selection);
      return menu === null ? [] : foldedMenu(menu);
    },
  };
}

/**
 * Sort's popover: lit while the table is sorted, saying by what.
 */
const SORT_POPOVER = menuPopover(
  (selection) => {
    const found = tableIn(selection);
    return found === null ? null : sortMenu(found);
  },
  (selection) => {
    const found = tableIn(selection);
    const sort = found === null ? undefined : liveSort(found.table);
    const at = found?.table.columns.findIndex((column) => column.id === sort?.column) ?? -1;
    const column = found?.table.columns[at];
    if (sort === undefined || column === undefined) return { active: false };
    const named = columnName(column, at);
    return {
      active: true,
      says: translate(SORTED_WORDS[sort.direction], { column: named }),
    };
  },
);

/**
 * Group's popover: lit while the table is grouped, saying by what.
 */
const GROUP_POPOVER = menuPopover(
  (selection) => {
    const found = tableIn(selection);
    return found === null ? null : groupMenu(found);
  },
  (selection) => {
    const found = tableIn(selection);
    const group = found === null ? undefined : liveGroup(found.table);
    const at = found?.table.columns.findIndex((column) => column.id === group) ?? -1;
    const column = found?.table.columns[at];
    return column === undefined
      ? { active: false }
      : { active: true, says: columnName(column, at) };
  },
);

/**
 * The held row's menu with Attach files (#1411) before Remove row.
 */
function rowMenuWithFiles(held: NonNullable<ReturnType<typeof heldIn>>): TableMenu {
  const menu = rowMenu(held);
  return [...menu.slice(0, -1), { rows: [attachRow(held)] }, ...menu.slice(-1)];
}

/**
 * Row's popover: the held cell's row's menu, saying which row.
 */
const ROW_POPOVER = menuPopover(
  (selection) => {
    const held = heldIn(selection);
    return held === null ? null : rowMenuWithFiles(held);
  },
  (selection) => {
    const held = heldIn(selection);
    if (held === null) return { active: false };
    const place = cellPlace(held.table, { row: held.row.id, column: held.column.id });
    return { active: false, says: translate("table.rowSays", { row: place.row }) };
  },
);

/**
 * Column's popover: the held cell's column's menu, Rename column first.
 */
const COLUMN_POPOVER: KindPopover = {
  popup: "menu",
  open: (selection): PopoverView | null => {
    const held = heldIn(selection);
    if (held === null) return null;
    const data = {
      id: held.id,
      column: held.column.id,
      name: held.column.name,
      menu: columnMenu(held),
    };
    return {
      key: JSON.stringify(data),
      active: false,
      says: columnName(held.column, held.at),
      draw: (props) => <ColumnPanel {...props} data={data} />,
    };
  },
  rows: (selection) => {
    const held = heldIn(selection);
    return held === null ? [] : foldedMenu(columnMenu(held));
  },
};

/**
 * Files' popover (#1411): the held row's files, lit while it holds any, saying how many.
 */
const FILES_POPOVER: KindPopover = {
  popup: "dialog",
  open: (selection): PopoverView | null => {
    const held = heldIn(selection);
    if (held === null) return null;
    const data = filesData(held);
    return {
      key: JSON.stringify(data),
      active: data.files.length > 0,
      says: translate("table.fileCount", { count: data.files.length }),
      draw: (props) => <FilesPanel {...props} data={data} />,
    };
  },
  rows: (selection) => {
    const held = heldIn(selection);
    return held === null ? [] : fileRows(filesData(held));
  },
};

/**
 * Filter's popover: lit while a filter is set, saying how many.
 */
const FILTER_POPOVER: KindPopover = {
  popup: "dialog",
  open: (selection): PopoverView | null => {
    const found = tableIn(selection);
    if (found === null) return null;
    const data = { id: found.id, columns: found.table.columns, filters: liveFilters(found.table) };
    const says = filtersSaid(data.filters);
    return {
      key: JSON.stringify(data),
      active: data.filters.length > 0,
      ...(says === undefined ? {} : { says }),
      draw: (props) => <FilterPanel {...props} data={data} />,
    };
  },
  // Folded into More, the filters can be cleared; setting one needs the popover's fields.
  rows: (selection) => {
    const found = tableIn(selection);
    if (found === null) return [];
    const none = liveFilters(found.table).length === 0;
    return [{
      id: "filter.clear",
      label: translate("table.clearFilters"),
      icon: "x",
      ...(none ? { disabled: translate("table.noFiltersSet") } : {}),
      does: filtersCall(found.id, []),
    }];
  },
};

/**
 * Nothing to show or say.
 */
const NO_STATE = () => undefined;

/**
 * Always on: the sections show only over one table.
 */
const ALWAYS = (): ControlEnabled => true;

/**
 * Whether the selection is one table alone, which every table section needs.
 */
function oneTable(selection: SelectionView): boolean {
  return tableIn(selection) !== null;
}

/**
 * Layout's choice of `layout`, sending nothing when the table is shown so already.
 */
function layoutChoice(layout: TableLayout, icon: string): ControlChoice {
  return worded<ControlChoice>(LAYOUT_WORDS[layout], {
    id: layout,
    icon,
    command: "board.table.layout",
    inputs: (selection: SelectionView) => {
      const found = tableIn(selection);
      return found === null || tableLayout(found.table) === layout
        ? []
        : [{ id: found.id, layout }];
    },
  });
}

/**
 * Add's choices: a row at the end, or a column after the last, each refused by name at the
 * table's limit.
 */
const ADD_CHOICES: readonly ControlChoice[] = Object.freeze([
  worded<ControlChoice>("table.addRow", {
    id: "row",
    icon: "rows-3",
    command: "board.table.row.add",
    inputs: (selection: SelectionView) => {
      const found = tableIn(selection);
      return found === null ? [] : [{ id: found.id }];
    },
    enabled: (selection: SelectionView): ControlEnabled => {
      const found = tableIn(selection);
      return found !== null && found.table.rows.length >= MAX_TABLE_ROWS
        ? { reason: translate("table.rowLimit", { max: MAX_TABLE_ROWS }) }
        : true;
    },
  }),
  worded<ControlChoice>("table.addColumn", {
    id: "column",
    icon: "columns-3",
    command: "board.table.column.add",
    inputs: (selection: SelectionView) => {
      const found = tableIn(selection);
      return found === null
        ? []
        : [{ id: found.id, column: { name: freshColumnName(found.table) } }];
    },
    enabled: (selection: SelectionView): ControlEnabled => {
      const found = tableIn(selection);
      return found !== null && found.table.columns.length >= MAX_TABLE_COLUMNS
        ? { reason: translate("table.columnLimit", { max: MAX_TABLE_COLUMNS }) }
        : true;
    },
  }),
]);

/**
 * How the table is shown: Sort, Filter, Group and Layout.
 */
export const TABLE_VIEW_SECTION: ToolbarSection = Object.freeze({
  id: "table.view",
  order: SECTION_ORDER.tableView,
  priority: 60,
  group: SECTION_GROUP.table,
  mode: "block",
  shows: oneTable,
  controls: Object.freeze([
    worded<ToolbarControl>("table.sort", {
      id: "sort",
      kind: "menu",
      icon: "arrow-up-down",
      action: Object.freeze({ popover: SORT_POPOVER }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
    worded<ToolbarControl>("table.filter", {
      id: "filter",
      kind: "popover",
      icon: "filter",
      action: Object.freeze({ popover: FILTER_POPOVER }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
    worded<ToolbarControl>("table.group", {
      id: "group",
      kind: "menu",
      icon: "layout-list",
      action: Object.freeze({ popover: GROUP_POPOVER }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
    worded<ToolbarControl>("table.layout", {
      id: "layout",
      kind: "menu",
      icon: "table",
      action: Object.freeze({
        shows: "chosen",
        choices: Object.freeze([
          layoutChoice("grid", "table"),
          layoutChoice("cards", "layout-grid"),
        ]),
      }),
      state: (selection: SelectionView) => {
        const found = tableIn(selection);
        return found === null ? undefined : tableLayout(found.table);
      },
      enabled: ALWAYS,
    }),
  ]),
});

/**
 * Adding to the table: a row at the end or a column after the last.
 */
export const TABLE_ADD_SECTION: ToolbarSection = Object.freeze({
  id: "table.add",
  order: SECTION_ORDER.tableAdd,
  priority: 55,
  group: SECTION_GROUP.table,
  mode: "block",
  shows: oneTable,
  controls: Object.freeze([
    worded<ToolbarControl>("table.add", {
      id: "add",
      kind: "menu",
      icon: "plus",
      action: Object.freeze({ shows: "icon", choices: ADD_CHOICES }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
  ]),
});

/**
 * The selected cell's column and row, while one of the table's cells is selected.
 */
export const TABLE_CELL_SECTION: ToolbarSection = Object.freeze({
  id: TABLE_CELL_SECTION_ID,
  order: SECTION_ORDER.tableCell,
  priority: 65,
  group: SECTION_GROUP.tableCell,
  mode: "block",
  shows: (selection: SelectionView) => heldIn(selection) !== null,
  controls: Object.freeze([
    worded<ToolbarControl>("table.column", {
      id: "column",
      kind: "menu",
      icon: "columns-3",
      action: Object.freeze({ popover: COLUMN_POPOVER }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
    worded<ToolbarControl>("table.row", {
      id: "row",
      kind: "menu",
      icon: "rows-3",
      action: Object.freeze({ popover: ROW_POPOVER }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
    worded<ToolbarControl>("table.files", {
      id: "files",
      kind: "popover",
      icon: "files",
      action: Object.freeze({ popover: FILES_POPOVER }),
      state: NO_STATE,
      enabled: ALWAYS,
    }),
  ]),
});
