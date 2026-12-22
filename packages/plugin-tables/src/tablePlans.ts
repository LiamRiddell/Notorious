/**
 * @module
 * How the table commands are planned (#1250, ADR-0331). Each turns its input into `tableEdit` edits
 * of one table. A change to its columns or its view, which takes the table while it is made, is
 * followed by a `resize` that fits the table to what it then shows. A change to its rows, cells
 * or files is not: it takes no hold of the table, so several writers add rows at once, and the
 * card grows to hold them, its stored height a minimum (`grows-with-content`). A column is named by its id or by its name, read without case; a cell's text is read as
 * its column's type (`typedCell`), and text that cannot be that type is refused by name before
 * anything is planned.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["A table command's input"] --> TABLE{"A table?"}
 *   TABLE -->|"no"| REFUSE["Refused: missing or bad_block"]
 *   TABLE -->|"yes"| PARTS{"Its rows, columns and cells read?"}
 *   PARTS -->|"no"| REFUSE
 *   PARTS -->|"yes"| EDITS["table edits"]
 *   EDITS --> FIT["resize to fit, when the size changes"]
 * ```
 */
import { randomLettersAndDigits } from "@notorious/common";
import { CommandError, type PlanBoard as Board } from "@notorious/commands";
import {
  type Block,
  blockDefinition,
  cellText,
  gridWidth,
  keyAfter,
  keyBetween,
  rowCell,
  TABLE_MINIMUM,
  tableHeight,
  tableLayout,
  tableOf,
  typedCell,
  withTableChange,
} from "@notorious/model/blocks";
import {
  type BoardOperation,
  DEFAULT_COLUMN_WIDTH,
  MAX_TABLE_CHOICES,
  TABLE_CHOICE_COLORS,
  type TableChoiceColor,
  type TableColumn,
  type TableColumnType,
  type TableData,
  type TableRow,
  type TableView,
} from "@notorious/protocol";

/**
 * A change a `tableEdit` edit carries, as an edit is built from it.
 */
export type TableChange = Extract<BoardOperation, { action: "tableEdit" }>["edit"];

/**
 * A column as a table edit carries it.
 */
type ColumnSpecification = Extract<TableChange, { change: "column" }>["column"];

/**
 * The table `id` on the board, refused with `missing` for no block and `bad_block` for a block of
 * another kind.
 */
export function tableBlockOf(board: Board, id: string): Block {
  const block = board.block(id);
  if (block === undefined) throw new CommandError("missing", `id: no block ${id}`);
  // A block holds a table when its kind declares one; only the table does (ADR-0368).
  if (blockDefinition(block.kind)?.fields.table !== true) {
    const noun = blockDefinition(block.kind)?.noun.indefinite ?? "this block";
    throw new CommandError("bad_block", `id: block ${id} is ${noun}, not a table`);
  }
  return block;
}

/**
 * A fresh id none of `taken` is: eight random letters and digits.
 */
export function freshPartId(taken: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 16; attempt++) {
    const id = randomLettersAndDigits(8);
    if (!taken.has(id)) return id;
  }
  throw new CommandError("invalid", "no fresh id could be found for the table's new part");
}

/**
 * The column `ref` names, by its id or else its name without case, refused with `missing` for
 * none and `invalid` for a name two columns share.
 */
export function findColumn(table: TableData, ref: string): TableColumn {
  const byId = table.columns.find((column) => column.id === ref);
  if (byId !== undefined) return byId;
  const wanted = ref.trim().toLowerCase();
  const named = table.columns.filter((column) => column.name.trim().toLowerCase() === wanted);
  if (named.length === 1 && named[0] !== undefined) return named[0];
  if (named.length > 1) {
    throw new CommandError("invalid", `column: two columns are named ${ref}; name one by its id`);
  }
  throw new CommandError("missing", `column: the table has no column ${ref}`);
}

/**
 * The row `id` of the table, refused with `missing` for none.
 */
export function findRow(table: TableData, id: string): TableRow {
  const row = table.rows.find((each) => each.id === id);
  if (row === undefined) throw new CommandError("missing", `row: the table has no row ${id}`);
  return row;
}

/**
 * Text read as `column`'s type, refused with `bad_block` naming the column when it cannot be.
 */
export function cellOf(column: TableColumn, value: string): string {
  const typed = typedCell(column, value);
  if (typed !== undefined) return typed;
  const choices = (column.choices ?? []).map((choice) => choice.name).join(", ");
  const why = column.type === "choice"
    ? `one of its choices (${choices === "" ? "none yet" : choices})`
    : TYPE_WORDS[column.type];
  throw new CommandError(
    "bad_block",
    `value: column ${column.name === "" ? column.id : column.name} holds ${why}, not ${
      JSON.stringify(value.slice(0, 40))
    }`,
  );
}

/**
 * What a cell of each type holds, for a refusal.
 */
const TYPE_WORDS: Readonly<Record<TableColumnType, string>> = Object.freeze({
  text: "text",
  number: "a number such as 12 or -3.5",
  date: "a date written as YYYY-MM-DD",
  choice: "one of its choices",
  person: "a person's name on one line",
  link: "a web or email address",
});

/**
 * The `tableEdit` edits of table `id` for `changes`, followed by the resize that fits the table as
 * they leave it, when its size changes: its height always, and its width to its columns when it is
 * a grid and `widen` asks.
 */
export function fittedEdits(
  block: Block,
  changes: readonly TableChange[],
  widen = false,
): BoardOperation[] {
  let table = tableOf(block);
  for (const change of changes) table = withTableChange(table, change);
  const edits: BoardOperation[] = changes.map((edit) => ({
    action: "tableEdit",
    id: block.id,
    edit,
  }));
  const grid = tableLayout(table) === "grid";
  const w = widen && grid ? Math.max(TABLE_MINIMUM.w, gridWidth(table)) : block.w;
  const h = Math.max(TABLE_MINIMUM.h, tableHeight(table, w));
  if (w !== block.w || h !== block.h) edits.push({ action: "resize", id: block.id, w, h });
  return edits;
}

/**
 * The `tableEdit` edits of table `id` for `changes` alone, with no resize: a change to its rows, cells
 * or files, which never waits on a hold of the table.
 */
export function rowEdits(block: Block, changes: readonly TableChange[]): BoardOperation[] {
  return changes.map((edit) => ({ action: "tableEdit", id: block.id, edit }));
}

/**
 * The colors new choices take in turn.
 */
const CHOICE_TURNS: readonly TableChoiceColor[] = Object.freeze([
  "blue",
  "green",
  "yellow",
  "red",
  "purple",
  "orange",
  "pink",
  "gray",
]);

/**
 * The color the `index`-th new choice takes.
 */
function choiceColor(index: number): TableChoiceColor {
  return CHOICE_TURNS[index % CHOICE_TURNS.length] ?? TABLE_CHOICE_COLORS[0];
}

/**
 * A column's choices as a command names them, by name with an optional color, kept against the
 * column's own: a choice named as one it has (by id or name) keeps its id, and a new one gets a
 * fresh id. Refused with `invalid` for a name twice or past MAX_TABLE_CHOICES.
 */
export function namedChoices(
  wanted: readonly { readonly name: string; readonly color?: TableChoiceColor | undefined }[],
  had: TableColumn["choices"],
): NonNullable<ColumnSpecification["choices"]> {
  if (wanted.length > MAX_TABLE_CHOICES) {
    throw new CommandError("invalid", `choices: a column offers at most ${MAX_TABLE_CHOICES}`);
  }
  const names = new Set<string>();
  const taken = new Set((had ?? []).map((choice) => choice.id));
  return wanted.map((choice, index) => {
    const name = choice.name.trim();
    const key = name.toLowerCase();
    if (name === "" || names.has(key)) {
      throw new CommandError("invalid", `choices: each choice needs a name of its own`);
    }
    names.add(key);
    const kept = (had ?? []).find((each) => each.name.trim().toLowerCase() === key);
    const id = kept?.id ?? freshPartId(taken);
    taken.add(id);
    const color = choice.color ?? kept?.color ?? choiceColor(index);
    return { id, name, color };
  });
}

/**
 * The order key for an item placed before `before` (at the end when null) among `items` in order.
 */
export function orderBefore(
  items: readonly { readonly id: string; readonly order: string }[],
  before: string | null,
  moving?: string,
): string {
  const others = items.filter((item) => item.id !== moving);
  const at = before === null ? others.length : others.findIndex((item) => item.id === before);
  if (at < 0) throw new CommandError("missing", `before: the table has no ${before}`);
  const low = others[at - 1]?.order ?? null;
  const high = others[at]?.order ?? null;
  const key = high === null ? keyAfter(low) : keyBetween(low, high);
  if (key === null) throw new CommandError("invalid", "before: there is no room left to place it");
  return key;
}

/**
 * A column's cells read again for a new version of it: each as the text it shows, read as the
 * new type, or kept as that text when it cannot be (shown marked), so a change of type never
 * loses what a cell holds; a choice the new column no longer offers is emptied.
 */
export function convertedCells(
  table: TableData,
  from: TableColumn,
  to: ColumnSpecification,
): Record<string, string> {
  const cells: Record<string, string> = {};
  for (const row of table.rows) {
    const stored = rowCell(row, from.id);
    if (stored === "") continue;
    const shown = cellText(from, stored);
    const typed = typedCell(to, shown);
    const next = typed ?? (to.type === "choice" ? "" : shown);
    if (next !== stored) cells[row.id] = next;
  }
  return cells;
}

/**
 * The choices a column made a choice column offers when the command names none: one for each
 * different text its cells show, in the order the rows hold them, at most MAX_TABLE_CHOICES.
 */
export function choicesFromCells(
  table: TableData,
  column: TableColumn,
): NonNullable<ColumnSpecification["choices"]> {
  const seen: string[] = [];
  for (const row of table.rows) {
    const shown = cellText(column, rowCell(row, column.id)).trim();
    if (shown === "" || shown.length > 60) continue;
    if (!seen.some((name) => name.toLowerCase() === shown.toLowerCase())) seen.push(shown);
    if (seen.length === MAX_TABLE_CHOICES) break;
  }
  return namedChoices(seen.map((name) => ({ name })), column.choices);
}

/**
 * A column as a table edit carries it, with its width when it has one.
 */
export function columnSpecification(column: TableColumn): ColumnSpecification {
  const { choices, ...rest } = column;
  return {
    ...rest,
    ...(choices === undefined ? {} : { choices: choices.map((choice) => ({ ...choice })) }),
  };
}

/**
 * A view as a table edit carries it.
 */
export function viewSpecification(view: TableView | undefined): Extract<
  TableChange,
  { change: "view" }
>["view"] {
  if (view === undefined) return {};
  return {
    ...(view.sort === undefined ? {} : { sort: { ...view.sort } }),
    ...(view.filters === undefined ? {} : { filters: view.filters.map((each) => ({ ...each })) }),
    ...(view.group === undefined ? {} : { group: view.group }),
    ...(view.layout === undefined ? {} : { layout: view.layout }),
  };
}

/**
 * The width a new column is given.
 */
export const NEW_COLUMN_WIDTH = DEFAULT_COLUMN_WIDTH;
