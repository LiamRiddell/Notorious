/**
 * A cell edit of a dataset writes about a hundred bytes (#1668, ADR-0438): the update one cell's
 * edit makes is measured on a dataset of 2,000 rows of five columns, as the change a collaborator
 * receives and the journal keeps. Every cell is its own key, so the update does not grow with the
 * table; an edit of a cell of text a hundred characters long carries that text and little more.
 * Hostile: the largest cell the dataset allows is bounded by its own text, and a hundred edits of
 * one cell never write more than a hundred times one.
 */
import { assert } from "@std/assert";
import { applyContentEdits, createContentDocument, joinContentType } from "@notorious/model";
import { DATASET, datasetRowId } from "@notorious/plugin-tables/model";

joinContentType("tables", DATASET);

const ROWS = 2_000;
const COLUMNS = ["c0", "c1", "c2", "c3", "c4"];

/**
 * A dataset of `ROWS` rows with a value in every cell, committed.
 */
function filled() {
  const document = createContentDocument(DATASET, 1);
  // The columns, then each row with a value in every cell, applied in slices the edit set takes.
  const ids = Array.from({ length: ROWS }, (_value, at) => datasetRowId(at, `r${at}`));
  const edits = [
    ...COLUMNS.map((id) => ({
      operation: "set",
      root: "columns",
      key: `${id}.name`,
      value: id,
    })),
    ...COLUMNS.map((id, at) => ({
      operation: "set",
      root: "columns",
      key: `${id}.order`,
      value: at,
    })),
    ...ids.flatMap((row) => [
      { operation: "set", root: "rows", key: row, value: {} },
      ...COLUMNS.map((id) => ({
        operation: "set",
        root: "cells",
        key: `${row}.${id}`,
        value: "value",
      })),
    ]),
  ];
  for (let start = 0; start < edits.length; start += 5_000) {
    applyContentEdits(document, DATASET, edits.slice(start, start + 5_000));
  }
  document.commit("test.fill");
  return { document, ids };
}

/**
 * The bytes of the update one `set` of a cell to `value` makes.
 */
function editBytes(
  made: ReturnType<typeof filled>,
  row: string,
  column: string,
  value: string,
): number {
  const before = made.document.version();
  applyContentEdits(made.document, DATASET, [
    { operation: "set", root: "cells", key: `${row}.${column}`, value },
  ]);
  made.document.commit("test.edit");
  return made.document.exportSince(before).length;
}

Deno.test("dataset edit bytes: one cell of a 10,000 cell dataset writes about a hundred bytes", () => {
  const made = filled();
  const sizes = [0, 999, 1_999].map((at, turn) =>
    editBytes(made, made.ids[at] ?? "", "c2", `typed ${turn}`)
  );
  for (const size of sizes) assert(size > 0 && size <= 160, `${size} bytes`);
  // The size does not depend on where the cell is in the table, only on the length of its key.
  assert(Math.max(...sizes) - Math.min(...sizes) <= 16, sizes.join());
});

Deno.test("dataset edit bytes: the text written is the cost, and a hundred edits cost a hundred edits", () => {
  const made = filled();
  const row = made.ids[10] ?? "";
  const hundred = editBytes(made, row, "c1", "x".repeat(100));
  assert(hundred > 100 && hundred <= 260, `${hundred} bytes for 100 characters`);
  let total = 0;
  for (let at = 0; at < 100; at++) total += editBytes(made, row, "c3", `v${at}`);
  assert(total <= 100 * 160, `${total} bytes for a hundred edits`);
});
