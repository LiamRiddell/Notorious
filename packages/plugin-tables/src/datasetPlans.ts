/**
 * @module
 * The tables plugin's commands on a dataset (#1668, ADR-0406, ADR-0438): `cells.set`, `row.add` and
 * `row.remove` as plans the document's own actor runs (`content.run`), each reading the dataset as it
 * is and answering the generic edits that make the change. They are what `board.table.cells.set`,
 * `board.table.row.add` and `board.table.row.remove` come to for a table that points at a dataset, so
 * an agent's command writes only the keys it changes: a cell, a row's place, never the table.
 *
 * Every input is read again here, since it comes from an agent: a row or column that is not there,
 * text a column cannot hold, and counts past the dataset's limits refuse the whole command by name
 * and change nothing. A removed row takes its cells and its files' places with it, so no orphan
 * counts against the limits.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["board.table.row.add"] --> ROUTE["gateway: the block points at a dataset"]
 *   ROUTE --> RUN["content.run row.add"]
 *   RUN --> ACTOR["the dataset's actor: plan reads the document"]
 *   ACTOR --> EDITS["set rows, set cells, move"]
 * ```
 */
import {
  type ContentEdit,
  type ContentPlan,
  ContentPlanRefusal,
  type PlanDocument,
} from "@notorious/plugins";
import { typedCell } from "@notorious/model/blocks";
import {
  CELL_VALUE,
  MAX_CHOICE_NAME,
  MAX_COLUMN_NAME,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  TABLE_CHOICE_COLORS,
  TABLE_COLUMN_TYPES,
  type TableColumn,
} from "@notorious/protocol";
import {
  check,
  list,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "@notorious/validation";
import { DATASET_FILE_PLANS, takeAwayFilesOf } from "./datasetFilePlans.ts";
import {
  choiceId,
  choiceSequence,
  DATASET_LIMITS,
  datasetColumns,
  datasetRowId,
  datasetRows,
} from "./datasetDocument.ts";

/**
 * A row or a column named by id, or a column by its name.
 */
const REFERENCE = text({ min: 1, max: 100 });

/**
 * One cell to set: a row's id, a column's id or name, and the text the column reads.
 */
const CELL = object({ row: REFERENCE, column: REFERENCE, value: CELL_VALUE });

/**
 * The most cells or rows one command takes.
 */
const MAX_BATCH = 5_000;

/**
 * Reads `input` as `schema` or refuses by name.
 */
function read<Value>(schema: Schema<Value>, input: unknown): Value {
  const checked = check(schema, input, "input");
  if (!checked.ok) {
    throw new ContentPlanRefusal(`${checked.problem.path}: ${checked.problem.message}`);
  }
  return checked.value;
}

/**
 * The dataset's columns as the cell reader takes them: with the choices of a choice column, read
 * from the columns root's `<column>.choice.<id>` keys.
 */
function readableColumns(document: PlanDocument): readonly TableColumn[] {
  return datasetColumns(document).map((column) => ({
    id: column.id,
    name: column.name,
    type: column.type,
    order: String(column.order),
    ...(column.type === "choice"
      ? { choices: column.choices.map((choice) => ({ id: choice.id, name: choice.label })) }
      : {}),
  }));
}

/**
 * The column named by `reference`, its id first and then its name without case, or a refusal.
 */
function columnNamed(columns: readonly TableColumn[], reference: string): TableColumn {
  const named = reference.trim().toLowerCase();
  const found = columns.find((column) => column.id === reference) ??
    columns.find((column) => column.name.trim().toLowerCase() === named);
  if (found === undefined) throw new ContentPlanRefusal(`no column ${reference.slice(0, 40)}`);
  return found;
}

/**
 * The edit that sets one cell of `row` under `column` to `value` read as the column's type, or
 * clears it for empty text; refused by name for text the column cannot hold.
 */
function cellEdit(column: TableColumn, row: string, value: string): ContentEdit {
  const typed = typedCell(column, value);
  if (typed === undefined) {
    throw new ContentPlanRefusal(
      `column ${column.name === "" ? column.id : column.name} cannot hold that text`,
    );
  }
  return {
    operation: "set",
    root: "cells",
    key: `${row}.${column.id}`,
    value: typed === "" ? null : typed,
  };
}

/**
 * Sets cells, each named by its row and its column, all of them or none.
 */
const CELLS_SET: ContentPlan = (document, input) => {
  const { cells } = read(object({ cells: list(CELL, { min: 1, max: MAX_BATCH }) }), input);
  const rows = new Set(datasetRows(document));
  const columns = readableColumns(document);
  return cells.map((cell) => {
    if (!rows.has(cell.row)) throw new ContentPlanRefusal(`no row ${cell.row.slice(0, 40)}`);
    return cellEdit(columnNamed(columns, cell.column), cell.row, cell.value);
  });
};

/**
 * A random part for a row id, from the system's random source.
 */
function randomPart(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => (byte % 36).toString(36)).join("");
}

/**
 * Adds a row at the end, or before the row `before`, with the cells given.
 */
const ROW_ADD: ContentPlan = (document, input) => {
  const given = read(
    object({
      before: optional(REFERENCE),
      cells: optional(list(object({ column: REFERENCE, value: CELL_VALUE }), { max: 100 })),
    }),
    input,
  );
  const rows = datasetRows(document);
  if (rows.length >= DATASET_LIMITS.rows) {
    throw new ContentPlanRefusal(`a table holds at most ${DATASET_LIMITS.rows} rows`);
  }
  const at = given.before === undefined ? -1 : rows.indexOf(given.before);
  if (given.before !== undefined && at < 0) {
    throw new ContentPlanRefusal(`no row ${given.before.slice(0, 40)}`);
  }
  const id = datasetRowId(rows.length, randomPart());
  const columns = readableColumns(document);
  const edits: ContentEdit[] = [{ operation: "set", root: "rows", key: id, value: {} }];
  if (at >= 0) edits.push({ operation: "move", root: "rows", key: id, index: at });
  for (const cell of given.cells ?? []) {
    edits.push(cellEdit(columnNamed(columns, cell.column), id, cell.value));
  }
  return edits;
};

/**
 * Removes rows with their cells and the places of their files.
 */
const ROW_REMOVE: ContentPlan = (document, input) => {
  const { rows } = read(object({ rows: list(REFERENCE, { min: 1, max: MAX_BATCH }) }), input);
  const held = new Set(datasetRows(document));
  const columns = datasetColumns(document);
  const edits: ContentEdit[] = [];
  for (const row of new Set(rows)) {
    if (!held.has(row)) throw new ContentPlanRefusal(`no row ${row.slice(0, 40)}`);
    edits.push({ operation: "set", root: "rows", key: row, value: null });
    // The row's cells go with it, so none is left to count against the limits.
    for (const column of columns) {
      const key = `${row}.${column.id}`;
      if (document.get("cells", key) !== undefined) {
        edits.push({ operation: "set", root: "cells", key, value: null });
      }
    }
  }
  // Its files' places go too, found in one pass over the files root.
  for (const edit of takeAwayFilesOf(document, new Set(rows))) edits.push(edit);
  return edits;
};

/**
 * One choice of a choice column as a command names it: its name, and a color when it has one.
 */
const CHOICE_INPUT = object({
  name: text({ min: 1, max: MAX_CHOICE_NAME }),
  color: optional(oneOf(TABLE_CHOICE_COLORS)),
});

/**
 * The most choices a column holds: the dataset's own limit, written here since this module is read
 * while the dataset's is still being made.
 */
const MAX_CHOICES = 50;

/**
 * The fields of a column a command may give.
 */
const COLUMN_FIELDS = {
  name: text({ max: MAX_COLUMN_NAME }),
  type: optional(oneOf(TABLE_COLUMN_TYPES)),
  choices: optional(list(CHOICE_INPUT, { max: MAX_CHOICES })),
  width: optional(number({ min: MIN_COLUMN_WIDTH, max: MAX_COLUMN_WIDTH, whole: true })),
};

/**
 * The key of one of a column's fields, or of one of its choices.
 */
function columnKey(column: string, field: string): string {
  return `${column}.${field}`;
}

/**
 * Sets one key of the columns root.
 */
function setColumn(key: string, value: unknown): ContentEdit {
  return { operation: "set", root: "columns", key, value };
}

/**
 * The choices a column holds now: each id with its label and its color, from the columns root.
 */
function choicesOf(
  document: PlanDocument,
  column: string,
): { readonly id: string; readonly label: string; readonly color: string }[] {
  const prefix = columnKey(column, "choice.");
  const found: { id: string; label: string; color: string }[] = [];
  for (const entry of document.page("columns", 0, DATASET_LIMITS.columns * 60)) {
    if (!entry.key.startsWith(prefix) || typeof entry.value !== "object" || entry.value === null) {
      continue;
    }
    const label: unknown = Reflect.get(entry.value, "label");
    const color: unknown = Reflect.get(entry.value, "color");
    if (typeof label === "string") {
      found.push({ id: entry.key.slice(prefix.length), label, color: String(color ?? "") });
    }
  }
  return found;
}

/**
 * A choice's name as it is compared: trimmed, without case.
 */
function sameName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * The edits that make a column hold `given` as its choices: a choice named as one it has keeps its
 * id and its color unless a color is given, a new one takes a fresh id, and one left out is taken
 * away. A name twice (without case) refuses the command.
 */
function choiceEdits(
  document: PlanDocument,
  column: string,
  given: readonly { readonly name: string; readonly color?: string | undefined }[],
): ContentEdit[] {
  // A name given twice is refused before anything is planned.
  const names = new Set<string>();
  for (const choice of given) {
    if (names.has(sameName(choice.name))) {
      throw new ContentPlanRefusal(`a choice is named twice: ${choice.name.slice(0, 40)}`);
    }
    names.add(sameName(choice.name));
  }
  const held = choicesOf(document, column);
  const edits: ContentEdit[] = [];
  const kept = new Set<string>();
  let fresh = 0;
  given.forEach((choice, at) => {
    const existing = held.find((have) => sameName(have.label) === sameName(choice.name));
    const turn = TABLE_CHOICE_COLORS[at % TABLE_CHOICE_COLORS.length];
    const color = choice.color ?? existing?.color ?? turn;
    // A new choice sorts after every choice the column has, so the choices keep their order.
    const next = Math.max(-1, ...held.map((have) => choiceSequence(have.id))) + 1 + fresh;
    if (existing === undefined) fresh += 1;
    const id = existing?.id ?? choiceId(next, randomPart().slice(0, 6));
    kept.add(id);
    if (existing === undefined || existing.color !== color || existing.label !== choice.name) {
      edits.push(setColumn(columnKey(column, `choice.${id}`), { label: choice.name, color }));
    }
  });
  for (const have of held) {
    if (!kept.has(have.id)) edits.push(setColumn(columnKey(column, `choice.${have.id}`), null));
  }
  return edits;
}

/**
 * An order for a column placed before the column `before` (or last when null), among `others`, the
 * columns in their order without the one placed: halfway between its neighbors.
 */
function orderBefore(others: readonly TableColumn[], before: string | null): number {
  const orders = others.map((column) => Number(column.order));
  if (before === null) return (orders.at(-1) ?? 0) + 1;
  const at = others.findIndex((column) => column.id === before);
  const next = orders[at] ?? 0;
  const previous = at > 0 ? orders[at - 1] ?? next - 2 : next - 2;
  return (previous + next) / 2;
}

/**
 * Adds a column at the end, or before the column `before`, with the fields given (ADR-0477).
 */
const COLUMN_ADD: ContentPlan = (document, input) => {
  const given = read(
    object({ column: object(COLUMN_FIELDS), before: optional(REFERENCE) }),
    input,
  );
  const columns = readableColumns(document);
  if (columns.length >= DATASET_LIMITS.columns) {
    throw new ContentPlanRefusal(`a table holds at most ${DATASET_LIMITS.columns} columns`);
  }
  const before = given.before === undefined ? null : columnNamed(columns, given.before).id;
  // A fresh id, then the column's own keys, each a key of its own so two writers both keep theirs.
  const id = `c${randomPart()}`;
  const edits = [
    setColumn(columnKey(id, "name"), given.column.name),
    setColumn(columnKey(id, "type"), given.column.type ?? "text"),
    setColumn(columnKey(id, "order"), orderBefore(columns, before)),
  ];
  if (given.column.width !== undefined) {
    edits.push(setColumn(columnKey(id, "width"), given.column.width));
  }
  return [...edits, ...choiceEdits(document, id, given.column.choices ?? [])];
};

/**
 * Renames a column, changes its type, sets its choices or its width. Only the keys changed are
 * written; a type change leaves every cell as it is stored (ADR-0477 section 6).
 */
const COLUMN_UPDATE: ContentPlan = (document, input) => {
  const given = read(
    object({
      column: REFERENCE,
      name: optional(text({ max: MAX_COLUMN_NAME })),
      type: optional(oneOf(TABLE_COLUMN_TYPES)),
      choices: optional(list(CHOICE_INPUT, { max: MAX_CHOICES })),
      width: optional(number({ min: MIN_COLUMN_WIDTH, max: MAX_COLUMN_WIDTH, whole: true })),
    }),
    input,
  );
  const column = columnNamed(readableColumns(document), given.column);
  const edits: ContentEdit[] = [];
  if (given.name !== undefined) edits.push(setColumn(columnKey(column.id, "name"), given.name));
  if (given.type !== undefined) edits.push(setColumn(columnKey(column.id, "type"), given.type));
  if (given.width !== undefined) edits.push(setColumn(columnKey(column.id, "width"), given.width));
  if (given.choices !== undefined) edits.push(...choiceEdits(document, column.id, given.choices));
  return edits;
};

/**
 * Moves a column before the column `before`, or to the end when it is left out: one key, its order.
 */
const COLUMN_MOVE: ContentPlan = (document, input) => {
  const given = read(object({ column: REFERENCE, before: optional(REFERENCE) }), input);
  const columns = readableColumns(document);
  const column = columnNamed(columns, given.column);
  const before = given.before === undefined ? null : columnNamed(columns, given.before).id;
  if (before === column.id) return [];
  const order = orderBefore(columns.filter((other) => other.id !== column.id), before);
  return [setColumn(columnKey(column.id, "order"), order)];
};

/**
 * Removes a column's keys. Its cells stay as orphans every reader ignores until the orphan step
 * deletes them: a column of 50,000 rows is more edits than one plan holds (ADR-0477 section 6).
 */
const COLUMN_REMOVE: ContentPlan = (document, input) => {
  const given = read(object({ column: REFERENCE }), input);
  const column = columnNamed(readableColumns(document), given.column);
  const prefix = columnKey(column.id, "");
  return document.page("columns", 0, DATASET_LIMITS.columns * 60)
    .filter((entry) => entry.key.startsWith(prefix))
    .map((entry) => setColumn(entry.key, null));
};

/**
 * Moves a row before the row `before`, or to the end when it is left out.
 */
const ROW_MOVE: ContentPlan = (document, input) => {
  const given = read(object({ row: REFERENCE, before: optional(REFERENCE) }), input);
  const rows = datasetRows(document);
  if (!rows.includes(given.row)) throw new ContentPlanRefusal(`no row ${given.row.slice(0, 40)}`);
  if (given.before === given.row) return [];
  const others = rows.filter((row) => row !== given.row);
  const at = given.before === undefined ? others.length : others.indexOf(given.before);
  if (at < 0) throw new ContentPlanRefusal(`no row ${String(given.before).slice(0, 40)}`);
  return [{ operation: "move", root: "rows", key: given.row, index: at }];
};

/**
 * The dataset's plans by name, which `DATASET.plans` holds.
 */
export const DATASET_PLANS: Readonly<Record<string, ContentPlan>> = Object.freeze({
  "cells.set": CELLS_SET,
  "row.add": ROW_ADD,
  "row.remove": ROW_REMOVE,
  "row.move": ROW_MOVE,
  "column.add": COLUMN_ADD,
  "column.update": COLUMN_UPDATE,
  "column.move": COLUMN_MOVE,
  "column.remove": COLUMN_REMOVE,
  ...DATASET_FILE_PLANS,
});
