/**
 * @module
 * The table commands (#1250, ADR-0331): adding a table, its columns, its rows and its cells, how
 * it is shown (sorted, filtered, grouped, as a grid or cards) and its rows' files. Each is a
 * registered command and so an MCP tool (`board_table_add` and the rest). The rows, cells and
 * files of a table change part by part, so several people and agents can add rows at once; a
 * change to its columns or its view takes the table, as a change to a note's text does. A row's
 * files are attached, moved and taken away one by one (#1411, tableFilePlans.ts), each planned
 * against the row as it is when the command runs. They are the tables plugin's (ADR-0389): the
 * core's registry takes them from `TABLES_COMMANDS`, and the app's board worker plans them.
 */
import {
  boolean,
  CommandError,
  type CommandPlugin,
  type ContentCreateRoute,
  type EditCommand,
  type Infer,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type PlanBoard as Board,
  type PlanPlace,
  type Schema,
  text,
} from "@notorious/commands";
import { liveView, type TableData, tableOf } from "@notorious/model/blocks";
import {
  type BoardOperation,
  CELL_VALUE,
  isPictureAsset,
  ITEM_ID_PATTERN,
  MAX_COLUMN_NAME,
  MAX_COLUMN_WIDTH,
  MAX_ROW_FILES,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_FILTERS,
  MAX_TABLE_ROWS,
  MAX_TITLE,
  MIN_COLUMN_WIDTH,
  ROW_FILES,
  TABLE_CHOICE_COLORS,
  TABLE_COLUMN_TYPES,
  TABLE_FILTER_TESTS,
  TABLE_LAYOUTS,
  TABLE_PART_ID,
  TABLE_PART_PATTERN,
  TABLE_SORT_DIRECTIONS,
  type TableColumnType,
} from "@notorious/protocol";
import {
  cellOf,
  choicesFromCells,
  columnSpecification,
  convertedCells,
  findColumn,
  findRow,
  fittedEdits,
  freshPartId,
  namedChoices,
  NEW_COLUMN_WIDTH,
  orderBefore,
  rowEdits,
  tableBlockOf,
  type TableChange,
  viewSpecification,
} from "./tablePlans.ts";
import { planDatasetAdd } from "./datasetAdd.ts";
import { planTableAdd } from "./tableAdd.ts";
import { TABLE_FILE_VIEW_COMMANDS } from "./tableFileViewCommands.ts";
import { TABLE_READ_COMMANDS } from "./tableReadCommands.ts";
import {
  ATTACHED_FILE,
  checkGivenFiles,
  planFileMove,
  planFileRemove,
  planRowAttach,
  ROW_FILE_ASSET,
} from "./tableFilePlans.ts";

/**
 * Builds a table command from its parts, as `boardCommandInputs.ts` builds every edit command.
 */
function edit<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: (input: Input, board: Board, at: PlanPlace) => readonly BoardOperation[],
  contentPlan?: string,
  contentCreate?: ContentCreateRoute<Input>,
): EditCommand<Input> & { readonly name: Name } {
  const command = { kind: "edit", name, title, description, effect: "write", input, plan } as const;
  // A table that points at a dataset has the change made there, by the plan of that name (#1668).
  const routed = contentPlan === undefined
    ? command
    : { ...command, contentPlan: { plan: contentPlan, block: "id" } };
  // A table made with its own dataset has the document made by the core's run (#1668).
  return contentCreate === undefined ? routed : { ...routed, contentCreate };
}

/**
 * A column named by its id or its name.
 */
const COLUMN_REF = text({
  max: Math.max(64, MAX_COLUMN_NAME),
  min: 1,
  description: "A column of the table, by its id or its name",
});

/**
 * A choice as a command names it: its name, and its color when it is not the next in turn.
 */
export const CHOICE_INPUT = object({
  name: text({ max: 60, min: 1, description: "The choice's name" }),
  color: optional(oneOf(TABLE_CHOICE_COLORS, "Its color")),
});

/**
 * A column as `board.table.add` and `board.table.column.add` take it.
 */
export const COLUMN_INPUT = object({
  name: text({ max: MAX_COLUMN_NAME, description: "The column's name" }),
  type: optional(oneOf(TABLE_COLUMN_TYPES, "What its cells hold (text when left out)")),
  choices: optional(list(CHOICE_INPUT, { max: 50, description: "A choice column's choices" })),
  width: optional(number({ min: MIN_COLUMN_WIDTH, max: MAX_COLUMN_WIDTH, whole: true })),
});

/**
 * One cell a command sets: its row, its column and its text, read as the column's type; empty
 * text empties it.
 */
const CELL_INPUT = object({
  row: TABLE_PART_ID,
  column: COLUMN_REF,
  value: CELL_VALUE,
});

/**
 * Adds a column to table `id`, after the last, widening the table to its columns.
 */
function planColumnAdd(
  board: Board,
  input: {
    readonly id: string;
    readonly column: Infer<typeof COLUMN_INPUT>;
    readonly before?: string | undefined;
  },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  const table = tableOf(block);
  if (table.columns.length >= MAX_TABLE_COLUMNS) {
    throw new CommandError("bad_block", `id: a table holds at most ${MAX_TABLE_COLUMNS} columns`);
  }
  const before = input.before === undefined ? null : findColumn(table, input.before).id;
  const type: TableColumnType = input.column.type ?? "text";
  const id = freshPartId(new Set(table.columns.map((column) => column.id)));
  const column = {
    id,
    name: input.column.name.trim(),
    type,
    order: orderBefore(table.columns, before),
    width: input.column.width ?? NEW_COLUMN_WIDTH,
    ...(type === "choice" ? { choices: namedChoices(input.column.choices ?? [], undefined) } : {}),
  };
  return fittedEdits(block, [{ change: "column", column }], true);
}

/**
 * Changes a column of table `id`: its name, its type, its choices or its width. A new type reads
 * each cell again (`convertedCells`); a choice column given no choices takes one for each text
 * its cells show.
 */
function planColumnUpdate(
  board: Board,
  input: {
    readonly id: string;
    readonly column: string;
    readonly name?: string | undefined;
    readonly type?: TableColumnType | undefined;
    readonly choices?: readonly Infer<typeof CHOICE_INPUT>[] | undefined;
    readonly width?: number | undefined;
  },
): BoardOperation[] {
  // The column as it is, and the type and choices it is to have.
  const block = tableBlockOf(board, input.id);
  const table = tableOf(block);
  const from = findColumn(table, input.column);
  const type = input.type ?? from.type;
  const base = columnSpecification(from);
  const { choices: _choices, ...rest } = base;
  const choices = type !== "choice"
    ? undefined
    : input.choices !== undefined
    ? namedChoices(input.choices, from.choices)
    : from.type === "choice"
    ? base.choices ?? []
    : choicesFromCells(table, from);
  const to = {
    ...rest,
    type,
    ...(input.name === undefined ? {} : { name: input.name.trim() }),
    ...(input.width === undefined ? {} : { width: input.width }),
    ...(choices === undefined ? {} : { choices }),
  };
  // Each cell read again as the column now reads it.
  const cells = convertedCells(table, from, to);
  const change: TableChange = {
    change: "column",
    column: to,
    ...(Object.keys(cells).length === 0 ? {} : { cells }),
  };
  return fittedEdits(block, [change], input.width !== undefined);
}

/**
 * Adds a row to table `id`, at the end or before `before`, with the cells given.
 */
function planRowAdd(
  board: Board,
  input: {
    readonly id: string;
    readonly before?: string | undefined;
    readonly cells?: readonly { readonly column: string; readonly value: string }[] | undefined;
  },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  const table = tableOf(block);
  if (table.rows.length >= MAX_TABLE_ROWS) {
    throw new CommandError("bad_block", `id: a table holds at most ${MAX_TABLE_ROWS} rows`);
  }
  const before = input.before === undefined ? null : findRow(table, input.before).id;
  const cells: Record<string, string> = {};
  for (const cell of input.cells ?? []) {
    const column = findColumn(table, cell.column);
    cells[column.id] = cellOf(column, cell.value);
  }
  const row = freshPartId(new Set(table.rows.map((each) => each.id)));
  const order = orderBefore(table.rows, before);
  return rowEdits(block, [{ change: "row", row, order, cells }]);
}

/**
 * The changes that set `cells` of `table`, each read as its column's type, all of them or none:
 * refused with the command's own error for a row or a column the table lacks or text its column
 * cannot hold. Pure, so the Storybook fake board sets a cell of a large table without a board.
 */
export function cellChanges(
  table: TableData,
  cells: readonly { readonly row: string; readonly column: string; readonly value: string }[],
): TableChange[] {
  return cells.map((cell) => {
    const row = findRow(table, cell.row);
    const column = findColumn(table, cell.column);
    const value = cellOf(column, cell.value);
    return { change: "cell", row: row.id, column: column.id, value: value === "" ? null : value };
  });
}

/**
 * Sets cells of table `id`, each read as its column's type, all of them or none.
 */
function planCellsSet(
  board: Board,
  input: {
    readonly id: string;
    readonly cells: readonly {
      readonly row: string;
      readonly column: string;
      readonly value: string;
    }[];
  },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  return rowEdits(block, cellChanges(tableOf(block), input.cells));
}

/**
 * Reads a column reference of a view command to a column id: by id or name against the columns a
 * table holds on the board.
 */
type ColumnIdOf = (reference: string) => string;

/**
 * The column id a view command of a table that shows a dataset takes (ADR-0477 §4). The board does
 * not hold the dataset's columns, so it cannot read a name; a reference that is not of the form of
 * an id is refused with the way to get one, and an id the dataset does not hold is stored and left
 * out when the view is read.
 */
export function pointedColumnId(reference: string): string {
  if (TABLE_PART_PATTERN.test(reference)) return reference;
  throw new CommandError(
    "invalid",
    "column: a table that shows a dataset is sorted, filtered and grouped by a column's id, " +
      "which board_table_rows_read answers with its rows",
  );
}

/**
 * Sets how table `id` is shown with `change` applied to its view. A table holding its data on the
 * board has its height fitted to the rows it then shows, and a part of its view naming a column
 * someone removed is left out (`liveView`), so the change is never refused for a column it does
 * not name (#1410). A table that points at a dataset names columns by id, and the board holds
 * neither its columns nor its rows, so its view is kept as it is and nothing is fitted.
 */
function planView(
  board: Board,
  id: string,
  change: (
    view: ReturnType<typeof viewSpecification>,
    columnId: ColumnIdOf,
  ) => ReturnType<typeof viewSpecification>,
): BoardOperation[] {
  const block = tableBlockOf(board, id);
  const table = tableOf(block);
  if (block.content !== undefined) {
    const view = change(viewSpecification(table.view), pointedColumnId);
    return rowEdits(block, [{ change: "view", view }]);
  }
  const view = change(
    viewSpecification(liveView(table)),
    (reference) => findColumn(table, reference).id,
  );
  return fittedEdits(block, [{ change: "view", view }]);
}

/**
 * Removes rows of table `id`, fitting its height to the rows left.
 */
function planRowRemove(
  board: Board,
  input: { readonly id: string; readonly rows: readonly string[] },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  const table = tableOf(block);
  const changes: TableChange[] = input.rows.map((id) => ({
    change: "rowRemove",
    row: findRow(table, id).id,
  }));
  return rowEdits(block, changes);
}

/**
 * A row's file as a table edit carries it.
 */
type RowFileSpecification = Extract<TableChange, { change: "files" }>["files"][number];

/**
 * Makes one of a row's pictures its cover, or with null takes its cover away.
 */
function planRowCover(
  board: Board,
  input: { readonly id: string; readonly row: string; readonly asset: string | null },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  const row = findRow(tableOf(block), input.row);
  const files = row.files ?? [];
  if (input.asset !== null && !files.some((file) => file.asset === input.asset)) {
    throw new CommandError("missing", `asset: row ${row.id} holds no file ${input.asset}`);
  }
  if (input.asset !== null && !isPictureAsset(input.asset)) {
    throw new CommandError("bad_block", `asset: only a picture can be a row's cover`);
  }
  const next = files.map((file): RowFileSpecification => {
    const { cover: _cover, ...rest } = file;
    return file.asset === input.asset ? { ...rest, cover: true } : rest;
  });
  return rowEdits(block, [{ change: "files", row: row.id, files: next }]);
}

/**
 * The tables these commands change, by id.
 */
const TABLE_ID = text({ max: 64, pattern: ITEM_ID_PATTERN, description: "The table's block id" });

/**
 * A place on the board, in board units from the origin.
 */
const COORDINATE = number({ min: -1e9, max: 1e9, description: "Board units from the origin" });

/**
 * The table commands.
 */
export const TABLE_COMMANDS = [
  edit(
    "board.table.add",
    "Add a table",
    "Adds a table (#1250): a block of typed columns (text, number, date, choice, person or " +
      "link) and rows, sized to fit them. Without `columns` it has Name, Status (To do, Doing, " +
      "Done) and Due; without `rows` it has three empty rows. Each row is a list of cells in " +
      "column order, each read as its column's type (a number such as 1,200 or -3.5, a date as " +
      "YYYY-MM-DD, a choice by its name, which a choice column offers when it did not, an " +
      "address for a link). Refused with bad_block naming the cell that cannot be its type.",
    object({
      id: TABLE_ID,
      x: COORDINATE,
      y: COORDINATE,
      title: optional(text({ max: MAX_TITLE, description: "The table's name" })),
      parent: optional(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "Its frame" })),
      columns: optional(list(COLUMN_INPUT, { min: 1, max: MAX_TABLE_COLUMNS })),
      rows: optional(list(list(CELL_VALUE, { max: MAX_TABLE_COLUMNS }), { max: MAX_TABLE_ROWS })),
      dataset: optional(
        boolean(
          "Keep the table's rows in a dataset document the table points at, read in pages (the " +
            "app's own run makes it; a plan on the board refuses it)",
        ),
      ),
    }),
    (input) => {
      // The core's run swaps a dataset table for the block and its document before the board
      // plans it; a plan that sees the flag was not given that run and refuses, by name.
      if (input.dataset === true) {
        throw new CommandError(
          "invalid",
          "dataset: a table with a dataset is made by the app; use vault_content_add for an agent",
        );
      }
      return planTableAdd(input);
    },
    undefined,
    {
      type: "dataset",
      when: (input) => input.dataset === true,
      make: (input) => planDatasetAdd(input),
    },
  ),
  edit(
    "board.table.column.add",
    "Add a column to a table",
    "Adds a column at the end of a table, or before `before`, and widens the table to its " +
      "columns. A choice column offers the choices given. Refused with bad_block past 50 columns.",
    object({ id: TABLE_ID, column: COLUMN_INPUT, before: optional(COLUMN_REF) }),
    (input, board) => planColumnAdd(board, input),
    "column.add",
  ),
  edit(
    "board.table.column.update",
    "Change a table's column",
    "Renames a column, changes its type, sets its choices or its width. A new type reads each " +
      "cell again as that type; a cell that cannot be it keeps its text, shown marked, so no " +
      "cell is lost. A column made a choice column without `choices` offers one for each text " +
      "its cells hold. Setting choices empties the cells of a choice taken away.",
    object({
      id: TABLE_ID,
      column: COLUMN_REF,
      name: optional(text({ max: MAX_COLUMN_NAME, description: "Its new name" })),
      type: optional(oneOf(TABLE_COLUMN_TYPES, "Its new type")),
      choices: optional(list(CHOICE_INPUT, { max: 50, description: "Its choices, in order" })),
      width: optional(number({ min: MIN_COLUMN_WIDTH, max: MAX_COLUMN_WIDTH, whole: true })),
    }),
    (input, board) => planColumnUpdate(board, input),
    "column.update",
  ),
  edit(
    "board.table.column.move",
    "Move a table's column",
    "Moves a column before `before`, or to the end when it is left out.",
    object({ id: TABLE_ID, column: COLUMN_REF, before: optional(COLUMN_REF) }),
    (input, board) => {
      const block = tableBlockOf(board, input.id);
      const table = tableOf(block);
      const column = findColumn(table, input.column);
      const before = input.before === undefined ? null : findColumn(table, input.before).id;
      if (before === column.id) return [];
      const order = orderBefore(table.columns, before, column.id);
      return fittedEdits(block, [{
        change: "column",
        column: { ...columnSpecification(column), order },
      }]);
    },
    "column.move",
  ),
  edit(
    "board.table.column.remove",
    "Remove a table's column",
    "Removes a column and its cells, and narrows the table to the columns left. Undo puts it " +
      "back with every cell.",
    object({ id: TABLE_ID, column: COLUMN_REF }),
    (input, board) => {
      const block = tableBlockOf(board, input.id);
      const column = findColumn(tableOf(block), input.column);
      return fittedEdits(block, [{ change: "columnRemove", column: column.id }], true);
    },
    "column.remove",
  ),
  edit(
    "board.table.row.add",
    "Add a row to a table",
    "Adds a row at the end of a table, or before the row `before`, with the cells given by " +
      "column (its id or its name), each read as the column's type; the card grows to hold it. " +
      "Several writers add rows at once without waiting for each other. Refused with bad_block past 1,000 rows or for a cell that cannot be its type.",
    object({
      id: TABLE_ID,
      before: optional(TABLE_PART_ID),
      cells: optional(list(object({ column: COLUMN_REF, value: CELL_VALUE }), {
        max: MAX_TABLE_COLUMNS,
      })),
    }),
    (input, board) => planRowAdd(board, input),
    "row.add",
  ),
  edit(
    "board.table.row.move",
    "Move a table's row",
    "Moves a row before the row `before`, or to the end when it is left out. A sorted table " +
      "shows its rows in its sort; this sets the table's own order, which its exports keep.",
    object({ id: TABLE_ID, row: TABLE_PART_ID, before: optional(TABLE_PART_ID) }),
    (input, board) => {
      const block = tableBlockOf(board, input.id);
      const table = tableOf(block);
      const row = findRow(table, input.row);
      const before = input.before === undefined ? null : findRow(table, input.before).id;
      if (before === row.id) return [];
      const order = orderBefore(table.rows, before, row.id);
      return rowEdits(block, [{ change: "row", row: row.id, order }]);
    },
    "row.move",
  ),
  edit(
    "board.table.row.remove",
    "Remove rows from a table",
    "Removes rows with their cells and files. Undo puts each back whole.",
    object({
      id: TABLE_ID,
      rows: list(TABLE_PART_ID, { min: 1, max: MAX_TABLE_ROWS, unique: true }),
    }),
    (input, board) => planRowRemove(board, input),
    "row.remove",
  ),
  edit(
    "board.table.cells.set",
    "Set table cells",
    "Sets cells of a table, each named by its row and its column (id or name) and read as the " +
      "column's type, as one change; empty text empties a cell. Several writers set cells at " +
      "once without waiting for each other. Refused whole with missing for a row or a column " +
      "the table lacks, and bad_block for text that cannot be its column's type.",
    object({ id: TABLE_ID, cells: list(CELL_INPUT, { min: 1, max: MAX_TABLE_ROWS }) }),
    (input, board) => planCellsSet(board, input),
    "cells.set",
  ),
  edit(
    "board.table.sort",
    "Sort a table",
    "Shows a table's rows sorted by a column, ascending or descending, empty cells last, for " +
      "everyone; with `column` null it shows them in the table's own order again. It never " +
      "changes the order exports write. A table that shows a dataset names the column by its id.",
    object({
      id: TABLE_ID,
      column: nullable(COLUMN_REF),
      direction: optional(oneOf(TABLE_SORT_DIRECTIONS, "ascending (the default) or descending")),
    }),
    (input, board) =>
      planView(board, input.id, (view, columnId) => {
        const { sort: _sort, ...rest } = view;
        if (input.column === null) return rest;
        const column = columnId(input.column);
        return { ...rest, sort: { column, direction: input.direction ?? "ascending" } };
      }),
  ),
  edit(
    "board.table.filter",
    "Filter a table",
    "Shows only the rows that pass every filter, for everyone, and fits the table to them; an " +
      "empty list shows every row. A filter names a column, a test (contains, is, isNot, empty, " +
      "notEmpty, above, below) and the text it compares with. Filtered rows stay in the table " +
      "and in every export. A table that shows a dataset names each column by its id.",
    object({
      id: TABLE_ID,
      filters: list(
        object({
          column: COLUMN_REF,
          test: oneOf(TABLE_FILTER_TESTS, "What the cell must be"),
          value: optional(CELL_VALUE),
        }),
        { max: MAX_TABLE_FILTERS },
      ),
    }),
    (input, board) =>
      planView(board, input.id, (view, columnId) => {
        const { filters: _filters, ...rest } = view;
        const filters = input.filters.map((filter) => ({
          column: columnId(filter.column),
          test: filter.test,
          ...(filter.value === undefined ? {} : { value: filter.value }),
        }));
        return filters.length === 0 ? rest : { ...rest, filters };
      }),
  ),
  edit(
    "board.table.group",
    "Group a table's rows",
    "Shows a table's rows in a group for each value of a column, each under its heading, the " +
      "rows with an empty cell last; with `column` null it shows them in one list again. A " +
      "table that shows a dataset names the column by its id.",
    object({ id: TABLE_ID, column: nullable(COLUMN_REF) }),
    (input, board) =>
      planView(board, input.id, (view, columnId) => {
        const { group: _group, ...rest } = view;
        return input.column === null ? rest : { ...rest, group: columnId(input.column) };
      }),
  ),
  edit(
    "board.table.layout",
    "Show a table as a grid or cards",
    "Shows a table's rows as a grid, or as a card for each row with its cover picture on top " +
      "and its first fields under it, and fits the table to them.",
    object({ id: TABLE_ID, layout: oneOf(TABLE_LAYOUTS, "grid or cards") }),
    (input, board) =>
      planView(board, input.id, (view) => {
        const { layout: _layout, ...rest } = view;
        return input.layout === "grid" ? rest : { ...rest, layout: input.layout };
      }),
  ),
  edit(
    "board.table.row.files",
    "Set a row's files",
    "Sets the files a table's row holds, whole and in order: each the asset holding it, " +
      "its name and size, a picture's size and whether it is the row's cover. At most 20, one " +
      "of them the cover, no asset twice. It replaces whatever the row holds now, so a file " +
      "someone attached meanwhile goes: to add files use board.table.row.attach, to reorder " +
      "board.table.row.file.move and to take one away board.table.row.file.remove.",
    object({ id: TABLE_ID, row: TABLE_PART_ID, files: ROW_FILES }),
    (input, board) => {
      checkGivenFiles(input.files, "files");
      const block = tableBlockOf(board, input.id);
      const row = findRow(tableOf(block), input.row);
      return rowEdits(block, [{ change: "files", row: row.id, files: [...input.files] }]);
    },
    "row.files",
  ),
  edit(
    "board.table.row.cover",
    "Choose a row's cover",
    "Makes one of a row's pictures, by its blob, the cover its card shows in the cards layout; " +
      "with `asset` null the row has no cover.",
    object({
      id: TABLE_ID,
      row: TABLE_PART_ID,
      asset: nullable(text({ max: 69, description: "The picture's blob" })),
    }),
    (input, board) => planRowCover(board, input),
    "row.cover",
  ),
  edit(
    "board.table.row.attach",
    "Attach files to a row",
    "Attaches files the vault holds to the end of a table row's files, in order, as one change " +
      "and one undo step: each as vault.file.store answers it (its blob, name, size and a " +
      "picture's size). A file the row holds already is left where it is. Planned against the " +
      "row as it is when it runs, so two people attaching to one row at once both keep their " +
      "files. Refused with bad_block past 20 files on the row, missing for a row the table lacks.",
    object({
      id: TABLE_ID,
      row: TABLE_PART_ID,
      files: list(ATTACHED_FILE, { min: 1, max: MAX_ROW_FILES, description: "The files" }),
    }),
    (input, board) => planRowAttach(board, input),
    "row.attach",
  ),
  edit(
    "board.table.row.file.move",
    "Move a row's file",
    "Moves one of a table row's files, by its blob, to place `to` among them (0 is the first; " +
      "past the last is the end), the others keeping their order: one change and one undo step.",
    object({
      id: TABLE_ID,
      row: TABLE_PART_ID,
      asset: ROW_FILE_ASSET,
      to: number({ min: 0, max: MAX_ROW_FILES - 1, whole: true, description: "Its new place" }),
    }),
    (input, board) => planFileMove(board, input),
    "row.file.move",
  ),
  edit(
    "board.table.row.file.remove",
    "Remove a row's file",
    "Takes one of a table row's files, by its blob, away from the row (the cover with it, when " +
      "it was the cover). Its blob stays in the vault, so an undo shows it again.",
    object({ id: TABLE_ID, row: TABLE_PART_ID, asset: ROW_FILE_ASSET }),
    (input, board) => planFileRemove(board, input),
    "row.file.remove",
  ),
] as const satisfies readonly EditCommand[];

/**
 * The tables plugin's commands as the core's registry and the app's board worker take them: its
 * edits and a row's Attach files and Download (ADR-0400).
 */
export const TABLES_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "tables",
  commands: Object.freeze([...TABLE_COMMANDS, ...TABLE_READ_COMMANDS, ...TABLE_FILE_VIEW_COMMANDS]),
});
