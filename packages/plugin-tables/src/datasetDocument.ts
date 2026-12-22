/**
 * @module
 * The dataset content type (ADR-0438, ADR-0404 §2, ADR-0414 §2, #1668): a table's data as a content
 * document the tables plugin owns, every field its own key, so two writers of two fields both keep
 * theirs.
 *
 * - `details`: the dataset's own fields (`name`). The envelope's `meta` is the core's.
 * - `columns`: `<column>.name`, `<column>.type`, `<column>.order`, `<column>.width` and
 *   `<column>.choice.<id>` (a choice's label and color).
 * - `rows`: a list root, so the row order is a movable list of row ids a window reads as a slice.
 * - `cells`: `<row>.<column>`, one bucket a row (ADR-0438 amendment): a row's id starts with the
 *   number of its bucket, given when the row is made (`datasetRowId`), so the first edit reads one
 *   row's keys, a window reads only its rows' buckets and compaction touches only the rows edited.
 * - `files` (`<row>.<asset>` to an `ASSET_REF`) and `fileOrder` (`<row>.<asset>` to its place).
 *
 * Readers ignore a cell of a row or a column that is gone, so an orphan never shows or exports.
 * The window query reads rows by the row order and fields by column id.
 *
 * ```mermaid
 * flowchart LR
 *   DATASET["dataset document"] --> DETAILS["details: name"]
 *   DATASET --> COLUMNS["columns: id.name, id.type, id.order, id.width, id.choice.c"]
 *   DATASET --> ROWS["rows: list of row ids, the row order"]
 *   DATASET --> CELLS["cells:n, one row each: n-id.column"]
 *   DATASET --> FILES["files and fileOrder: row.asset"]
 * ```
 */
import type {
  ContentQueryColumn,
  ContentQueryTouch,
  ContentTypePart,
  PlanDocument,
  SearchEntry,
} from "@notorious/plugins";
import { csvTable } from "@notorious/model/blocks";
import {
  MAX_CELL_TEXT,
  MAX_CHOICE_NAME,
  MAX_COLUMN_NAME,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  TABLE_CHOICE_COLORS,
  TABLE_COLUMN_TYPES,
  TABLE_PART_ID,
  type TableColumnType,
} from "@notorious/protocol";
import {
  boolean,
  check,
  fieldsOf,
  number,
  object,
  oneOf,
  optional,
  text,
  union,
} from "@notorious/validation";
import { DATASET_PLANS } from "./datasetPlans.ts";
import { markdownCell } from "./tableDefinition.ts";

/**
 * The dataset's limits (#1668): rows, columns, characters a cell, cells one document holds, the
 * buckets its cells spread over (one a row) and the keys one bucket holds (a row's cells, four
 * times over for rows made at once that took one number).
 */
export const DATASET_LIMITS = Object.freeze({
  rows: 50_000,
  columns: 100,
  cellText: MAX_CELL_TEXT,
  cells: 1_000_000,
  buckets: 50_000,
  bucketKeys: 400,
  choices: 50,
});

/**
 * The form of the random part of a row id: letters and digits, so the whole id stays within a
 * table part's 32 characters with its bucket's number.
 */
const ROW_RANDOM = /^[A-Za-z0-9]{1,24}$/;

/**
 * A new row's id: the number of its bucket, from the place it is made at (the count of rows made
 * so far), then `-` and `random`. Two rows made at once on two devices may take one number and
 * share a bucket; a row never moves, whatever the row order does later.
 */
export function datasetRowId(place: number, random: string): string {
  const bucket = Number.isSafeInteger(place) && place >= 0 ? place % DATASET_LIMITS.buckets : 0;
  const tail = ROW_RANDOM.test(random)
    ? random
    : random.replace(/[^A-Za-z0-9]/g, "").slice(0, 24) || "row";
  return `${bucket}-${tail}`;
}

/**
 * The most keys the columns root holds: each column's four fields and its choices.
 */
const COLUMN_KEYS = DATASET_LIMITS.columns * (4 + DATASET_LIMITS.choices);

/**
 * A choice of a choice column: its label and its color.
 */
const CHOICE = object({ label: text({ max: MAX_CHOICE_NAME }), color: oneOf(TABLE_CHOICE_COLORS) });

/**
 * Any value a column's field holds: a name or a type, a number for its order or width, or a
 * choice. Which one a key holds is read by its last part.
 */
const COLUMN_FIELD = union([
  text({ max: MAX_COLUMN_NAME }),
  number({ min: -1e12, max: 1e12 }),
  CHOICE,
]);

/**
 * A cell's value: text, a number or a yes or no.
 */
const CELL = union([text({ max: MAX_CELL_TEXT }), number({ min: -1e15, max: 1e15 }), boolean()]);

/**
 * A row as the row order holds it: nothing of its own yet; a shard's number joins it when a
 * dataset spans documents.
 */
const ROW = fieldsOf({ shard: optional(number({ min: 0, max: 63, whole: true })) });

/**
 * A new choice's id: two base 36 digits of its sequence, then `random`. A column's choices read in
 * the order of their ids, so a choice made after another sorts after it, whatever its random part.
 */
export function choiceId(sequence: number, random: string): string {
  const place = Number.isSafeInteger(sequence) && sequence >= 0 ? Math.min(sequence, 1_295) : 0;
  const tail = random.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "c";
  return `${place.toString(36).padStart(2, "0")}${tail}`;
}

/**
 * The sequence a choice id was made with, or 0 for an id of another form.
 */
export function choiceSequence(id: string): number {
  const place = Number.parseInt(id.slice(0, 2), 36);
  return Number.isNaN(place) ? 0 : place;
}

/**
 * One choice of a choice column as the readers see it: its id, its label and its color, when the
 * color is one the kit draws.
 */
export interface DatasetChoice {
  readonly id: string;
  readonly label: string;
  readonly color: (typeof TABLE_CHOICE_COLORS)[number] | null;
}

/**
 * One column as the readers see it.
 */
export interface DatasetColumn {
  readonly id: string;
  readonly name: string;
  readonly type: TableColumnType;
  readonly order: number;
  readonly width: number | null;
  readonly choices: readonly DatasetChoice[];
}

/**
 * The prefix of a column's choice keys: `choice.<id>`.
 */
const CHOICE_PREFIX = "choice.";

/**
 * The choice a column's `choice.<id>` key holds, or null when it does not read: an id of no form,
 * or a value with no label. A color that is not one the kit draws is left out.
 */
function choiceOf(field: string, value: unknown): DatasetChoice | null {
  if (!field.startsWith(CHOICE_PREFIX) || typeof value !== "object" || value === null) return null;
  const id = field.slice(CHOICE_PREFIX.length);
  const label: unknown = Reflect.get(value, "label");
  const color = check(oneOf(TABLE_CHOICE_COLORS), Reflect.get(value, "color"));
  if (!check(TABLE_PART_ID, id).ok || typeof label !== "string" || label === "") return null;
  return { id, label, color: color.ok ? color.value : null };
}

/**
 * Splits a key at its first `.`: the row or column id, and the rest.
 */
function splitKey(key: string): readonly [string, string] | null {
  const dot = key.indexOf(".");
  return dot < 1 ? null : [key.slice(0, dot), key.slice(dot + 1)];
}

/**
 * The dataset's columns, read leniently and in their order (by `order`, then id): a column whose
 * name or type does not read takes the default, and one with no field at all is not a column.
 */
export function datasetColumns(document: PlanDocument): readonly DatasetColumn[] {
  // Every key of the columns root is read once and gathered by its column id.
  const fields = new Map<string, Map<string, unknown>>();
  for (const entry of document.page("columns", 0, COLUMN_KEYS)) {
    const parts = splitKey(entry.key);
    if (parts === null) continue;
    const [id, field] = parts;
    const known = fields.get(id) ?? new Map<string, unknown>();
    known.set(field, entry.value);
    fields.set(id, known);
  }
  const columns = [...fields].map(([id, known]): DatasetColumn => {
    const name = known.get("name");
    const type = check(oneOf(TABLE_COLUMN_TYPES), known.get("type"));
    const order = known.get("order");
    const width = known.get("width");
    // A column's choices read in the order of their ids (`choiceId`), the same on every replica.
    const choices = [...known].flatMap(([field, value]) => choiceOf(field, value) ?? [])
      .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
    return {
      id,
      name: typeof name === "string" ? name : "",
      type: type.ok ? type.value : "text",
      order: typeof order === "number" ? order : 0,
      width: typeof width === "number" ? width : null,
      choices,
    };
  });
  return columns
    .sort((left, right) => left.order - right.order || (left.id < right.id ? -1 : 1))
    .slice(0, DATASET_LIMITS.columns);
}

/**
 * The dataset's row ids in the row order.
 */
export function datasetRows(document: PlanDocument): readonly string[] {
  return document.page("rows", 0, DATASET_LIMITS.rows).map((entry) => entry.key);
}

/**
 * One cell as text: empty when the cell is gone or of no form.
 */
export function datasetCellText(document: PlanDocument, row: string, column: string): string {
  const value = document.get("cells", `${row}.${column}`);
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "boolean" ? (value ? "Yes" : "No") : "";
}

/**
 * The dataset's name, or "Table" when it has none.
 */
export function datasetName(document: PlanDocument): string {
  const name = document.get("details", "name");
  return typeof name === "string" && name.trim() !== "" ? name : "Table";
}

/**
 * The dataset as rows of text: the column names first, then each row's cells, in order. Only the
 * cells of rows and columns that are there are read, so an orphan is never written.
 */
function datasetTable(document: PlanDocument): string[][] {
  const columns = datasetColumns(document);
  const rows = datasetRows(document).map((row) =>
    columns.map((column) => datasetCellText(document, row, column.id))
  );
  return [columns.map((column) => column.name), ...rows];
}

/**
 * The dataset as a Markdown file: its name as a heading, then its table.
 */
export function datasetMarkdown(document: PlanDocument): string {
  const [header = [], ...rows] = datasetTable(document);
  const line = (cells: readonly string[]) => `| ${cells.map(markdownCell).join(" | ")} |`;
  const table = header.length === 0
    ? ""
    : [line(header), `| ${header.map(() => "---").join(" | ")} |`, ...rows.map(line)].join("\n");
  return `# ${markdownCell(datasetName(document))}\n\n${table}\n`;
}

/**
 * The dataset as CSV: the column names, then a line per row.
 */
export function datasetCsv(document: PlanDocument): string {
  return csvTable(datasetTable(document));
}

/**
 * The words search finds the dataset by: its name, its column names and its cells' text.
 */
function datasetSearchText(document: PlanDocument): string {
  // The core caps what this answers; the table is read once, row by row.
  return datasetTable(document).map((cells) => cells.join(" ")).join("\n").replace(
    /^/,
    `${datasetName(document)}\n`,
  );
}

/**
 * The key of the dataset's header entry: its name and its column names.
 */
export const DATASET_HEADER_ENTRY = "header";

/**
 * The dataset as search entries (#1675, ADR-0414 §8): the header (its name and column names), then
 * one entry a row, keyed by the row's id, holding its cells' text, so a match names its row and a
 * change to one row replaces one entry. The core caps the entries and their text.
 */
function datasetSearchEntries(document: PlanDocument): SearchEntry[] {
  const columns = datasetColumns(document);
  const header = [datasetName(document), ...columns.map((column) => column.name)].join(" ");
  const rows = datasetRows(document).map((row) => ({
    key: row,
    text: columns.map((column) => datasetCellText(document, row, column.id)).join(" "),
  }));
  return [{ key: DATASET_HEADER_ENTRY, text: header }, ...rows];
}

/**
 * What a changed key touches for the window query: a row added, removed or moved, or one cell.
 */
function datasetTouch(root: string, key: string): ContentQueryTouch | null {
  if (root === "rows") return { row: key, field: null };
  if (root !== "cells") return null;
  const parts = splitKey(key);
  return parts === null ? null : { row: parts[0], field: parts[1] };
}

/**
 * The dataset's columns as a window carries them (ADR-0477 §5), in their order: a column whose id
 * is not a column id is left out, a width outside the bounds is none, and only a choice column
 * carries its choices, at most the dataset's limit.
 */
function datasetWindowColumns(document: PlanDocument): readonly ContentQueryColumn[] {
  const columns: ContentQueryColumn[] = [];
  for (const column of datasetColumns(document)) {
    if (!check(TABLE_PART_ID, column.id).ok) continue;
    const width = column.width !== null && column.width >= MIN_COLUMN_WIDTH &&
        column.width <= MAX_COLUMN_WIDTH
      ? Math.round(column.width)
      : null;
    const choices = column.choices.slice(0, DATASET_LIMITS.choices).map((choice) => ({
      id: choice.id,
      name: choice.label.slice(0, MAX_CHOICE_NAME),
      ...(choice.color === null ? {} : { color: choice.color }),
    }));
    columns.push({
      id: column.id,
      name: column.name.slice(0, MAX_COLUMN_NAME),
      type: column.type,
      width,
      ...(column.type === "choice" ? { choices } : {}),
    });
  }
  return columns;
}

/**
 * The dataset's declaration, frozen as `DATASET`.
 */
const DECLARATION: ContentTypePart = {
  type: "dataset",
  roots: {
    details: { kind: "map", value: text({ max: 200 }), maxKeys: 8 },
    columns: { kind: "map", value: COLUMN_FIELD, maxKeys: COLUMN_KEYS },
    rows: { kind: "list", item: ROW, maxItems: DATASET_LIMITS.rows },
    cells: {
      kind: "buckets",
      value: CELL,
      maxKeys: DATASET_LIMITS.cells,
      buckets: DATASET_LIMITS.buckets,
      bucketKeys: DATASET_LIMITS.bucketKeys,
    },
    files: { kind: "pointers", maxKeys: DATASET_LIMITS.cells },
    fileOrder: { kind: "map", value: number({ min: 0, max: 1e9 }), maxKeys: DATASET_LIMITS.cells },
  },
  limits: { maxEdits: 10_000, maxValueLength: 4_096 },
  // The plans live in a module that reads this one's helpers, so they are read when the part joins.
  get plans() {
    return DATASET_PLANS;
  },
  create: () => [],
  summary: (document: PlanDocument) => `${datasetName(document)}: ${document.size("rows")} rows`,
  searchText: datasetSearchText,
  searchEntries: datasetSearchEntries,
  writers: { markdown: datasetMarkdown, csv: datasetCsv },
  query: {
    rows: "rows",
    fields: (document: PlanDocument) => datasetWindowColumns(document).map((column) => column.id),
    value: (document: PlanDocument, row: string, field: string) => {
      const value = document.get("cells", `${row}.${field}`);
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? value
        : null;
    },
    changed: datasetTouch,
    columns: { root: "columns", read: datasetWindowColumns },
  },
  steps: [],
};

/**
 * The tables plugin's `dataset` content type.
 */
export const DATASET: ContentTypePart = Object.freeze(DECLARATION);
