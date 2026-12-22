/**
 * @module
 * How `board.table.add` is planned (#1250, ADR-0331): one `add` edit of a table holding the
 * columns and rows asked for, sized to fit them. A new table's parts take short ids of their own
 * (`c1`, `r1`), since nothing else names them yet. A choice column offers the choices named and,
 * after them, each value its rows give that it did not offer, so an agent can add a table of
 * statuses in one call.
 */
import {
  gridWidth,
  keyAfter,
  TABLE_MINIMUM,
  tableHeight,
  typedCell,
} from "@notorious/model/blocks";
import {
  type BoardOperation,
  DEFAULT_COLUMN_WIDTH,
  type TableColumnType,
  type TableSpecification,
} from "@notorious/protocol";
import { CommandError } from "@notorious/commands";
import { cellOf, namedChoices } from "./tablePlans.ts";

/**
 * A column as `board.table.add` takes it.
 */
interface ColumnInput {
  readonly name: string;
  readonly type?: TableColumnType | undefined;
  readonly choices?:
    | readonly { readonly name: string; readonly color?: string | undefined }[]
    | undefined;
  readonly width?: number | undefined;
}

/**
 * The input of `board.table.add`.
 */
interface TableAddInput {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly title?: string | undefined;
  readonly parent?: string | undefined;
  readonly columns?: readonly ColumnInput[] | undefined;
  readonly rows?: readonly (readonly string[])[] | undefined;
}

/**
 * The columns a table starts with when none are named: Name, Status and Due.
 */
const DEFAULT_COLUMNS: readonly ColumnInput[] = Object.freeze([
  { name: "Name", type: "text", width: 200 },
  {
    name: "Status",
    type: "choice",
    choices: [{ name: "To do" }, { name: "Doing" }, { name: "Done" }],
  },
  { name: "Due", type: "date", width: 120 },
]);

/**
 * How many empty rows a table starts with when none are given.
 */
const DEFAULT_ROWS = 3;

/**
 * The stacking keys of `count` items in order.
 */
function orders(count: number): string[] {
  const keys: string[] = [];
  let last: string | null = null;
  for (let index = 0; index < count; index++) {
    const key = keyAfter(last);
    if (key === null) throw new CommandError("invalid", "rows: too many to place in order");
    keys.push(key);
    last = key;
  }
  return keys;
}

/**
 * The values the rows give in column `at`, trimmed and without the empty ones.
 */
function valuesAt(rows: readonly (readonly string[])[], at: number): string[] {
  return rows.flatMap((row) => {
    const value = row[at]?.trim() ?? "";
    return value === "" ? [] : [value];
  });
}

/**
 * The choices of a choice column: those named, then each value the rows give that none of them
 * names, read without case.
 */
function choicesOf(column: ColumnInput, values: readonly string[]): { name: string }[] {
  const named = (column.choices ?? []).map((choice) => ({ name: choice.name }));
  for (const value of values) {
    if (!named.some((choice) => choice.name.trim().toLowerCase() === value.toLowerCase())) {
      named.push({ name: value });
    }
  }
  return named;
}

/**
 * The columns of a new table, each with its id, its place and, for a choice column, its choices.
 */
function newColumns(
  input: TableAddInput,
  keys: readonly string[],
): TableSpecification["columns"] {
  const columns = input.columns ?? DEFAULT_COLUMNS;
  return columns.map((column, at) => {
    const type = column.type ?? "text";
    const wanted = (column.choices ?? []).map((choice) => ({ name: choice.name }));
    const choices = type === "choice"
      ? namedChoices(choicesOf({ ...column, choices: wanted }, valuesAt(input.rows ?? [], at)), [])
      : undefined;
    return {
      id: `c${at + 1}`,
      name: column.name.trim(),
      type,
      order: keys[at] ?? "V1",
      width: column.width ?? DEFAULT_COLUMN_WIDTH,
      ...(choices === undefined ? {} : { choices }),
    };
  });
}

/**
 * The one `add` edit of a new table, sized to its columns and rows.
 */
export function planTableAdd(input: TableAddInput): BoardOperation[] {
  // Its columns first, each with its place and choices, then its rows, each cell read by type.
  const given = input.rows;
  const columnKeys = orders((input.columns ?? DEFAULT_COLUMNS).length);
  const columns = newColumns(input, columnKeys);
  const rowCount = given?.length ?? DEFAULT_ROWS;
  const rowKeys = orders(rowCount);
  const rows = rowKeys.map((order, at) => {
    const cells: Record<string, string> = {};
    const values = given?.[at] ?? [];
    if (values.length > columns.length) {
      throw new CommandError("invalid", `rows[${at}]: the table has ${columns.length} columns`);
    }
    for (const [index, value] of values.entries()) {
      const column = columns[index];
      if (column === undefined) continue;
      const typed = typedCell(column, value) ?? cellOf(column, value);
      if (typed !== "") cells[column.id] = typed;
    }
    return { id: `r${at + 1}`, order, cells };
  });
  // Sized to fit its columns side by side and every row.
  const table: TableSpecification = { columns, rows };
  const w = Math.max(TABLE_MINIMUM.w, gridWidth(table));
  const h = Math.max(TABLE_MINIMUM.h, tableHeight(table, w));
  return [{
    action: "add",
    block: {
      id: input.id,
      kind: "table",
      x: input.x,
      y: input.y,
      w,
      h,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.parent === undefined ? {} : { parent: input.parent }),
      table,
    },
  }];
}
