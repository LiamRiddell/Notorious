/**
 * @module
 * Builds the saved state of a table of the tables plugin (#1667) in a process of its own, since
 * Loro's memory never shrinks and a state built in the benchmark's own process would stay in its
 * reading of the app's memory (`tablesMemory.ts`). Run as the main module with the folder and the
 * shape, it writes `table.bin` there and its version beside it (`table.bin.version`); `buildTable` is the
 * builder.
 */
import { applyContentEdits, createContentDocument, joinContentType } from "@notorious/model";
import { DATASET, datasetRowId } from "@notorious/plugin-tables/model";
import { ArgumentError } from "@notorious/validation/errors";

joinContentType("tables", DATASET);

/**
 * How many rows one batch of edits writes, so no batch is past the type's limit.
 */
const ROWS_PER_BATCH = 400;

/**
 * Edits that add `columns` columns with their four fields each.
 */
function columnEdits(columns: number): unknown[] {
  return Array.from({ length: columns }, (_, index) => [
    { operation: "set", root: "columns", key: `c${index}.name`, value: `Field ${index}` },
    { operation: "set", root: "columns", key: `c${index}.type`, value: "text" },
    { operation: "set", root: "columns", key: `c${index}.order`, value: index },
    { operation: "set", root: "columns", key: `c${index}.width`, value: 160 },
  ]).flat();
}

/**
 * Edits that add the rows `from` to `to - 1` with a cell in each of `columns` columns.
 */
function rowEdits(from: number, to: number, columns: number): unknown[] {
  const edits: unknown[] = [];
  for (let row = from; row < to; row++) {
    // The row's id as the tables plugin makes it: the number of its own bucket, then a tail.
    const id = datasetRowId(row, `r${row}`);
    edits.push({ operation: "set", root: "rows", key: id, value: {} });
    for (let column = 0; column < columns; column++) {
      edits.push({
        operation: "set",
        root: "cells",
        key: `${id}.c${column}`,
        value: `row ${row} field ${column}`,
      });
    }
  }
  return edits;
}

/**
 * A dataset of the tables plugin of `rows` rows by `columns` columns, as a saved state: a snapshot,
 * with the version it is at, which the vault worker also hands the core as the saved version.
 */
export function buildTable(
  rows: number,
  columns: number,
): { readonly state: Uint8Array; readonly version: Uint8Array } {
  const document = createContentDocument(DATASET, 1);
  applyContentEdits(document, DATASET, columnEdits(columns));
  document.commit("content.edit:dataset:person");
  for (let from = 0; from < rows; from += ROWS_PER_BATCH) {
    const to = Math.min(rows, from + ROWS_PER_BATCH);
    applyContentEdits(document, DATASET, rowEdits(from, to, columns));
    document.commit("content.edit:dataset:person");
  }
  // A snapshot, as the vault worker hands a content document over (`ContentFiles.load`): its history
  // is decoded only when read, where an update of the same document is decoded whole, which held
  // 86 MB of WebAssembly for a table a snapshot holds in 24 MB (#2275).
  return { state: document.exportSnapshot(), version: document.version() };
}

/**
 * The saved state of a table alone.
 */
export function buildTableState(rows: number, columns: number): Uint8Array {
  return buildTable(rows, columns).state;
}

if (import.meta.main) {
  const [path, rowsText, columnsText] = Deno.args;
  const rows = Number(rowsText);
  const columns = Number(columnsText);
  if (path === undefined || !Number.isInteger(rows) || !Number.isInteger(columns)) {
    throw new ArgumentError({ message: "usage: tablesState.ts <file> <rows> <columns>" });
  }
  const { state, version } = buildTable(rows, columns);
  await Deno.writeFile(path, state);
  await Deno.writeFile(`${path}.version`, version);
}
