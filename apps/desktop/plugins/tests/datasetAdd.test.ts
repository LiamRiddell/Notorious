/**
 * A new table made with its dataset (#1668, ADR-0477): `board.table.add` with `dataset` plans the
 * table's box and the dataset's first content from the same columns and rows an inline table
 * would hold. The value the core's vault makes the document from reads back as the table asked
 * for: its columns in order with their types, widths and choices, its rows in order, its cells
 * as the text each column reads. A plan on the board refuses the flag by name, a table past the
 * dataset's limits is refused whole, and hostile names stay plain data.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  applyContentEdits,
  contentValueEdits,
  createContentDocument,
  planDocumentOf,
} from "@notorious/model";
import { Board } from "@notorious/model";
import { CommandError, createRegistry } from "@notorious/commands";
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";
import {
  DATASET,
  datasetCellText,
  datasetColumns,
  datasetName,
  datasetRows,
} from "@notorious/plugin-tables/model";

/**
 * The tables plugin's `board.table.add`.
 */
function addCommand() {
  const command = createRegistry([TABLES_COMMANDS]).get("board.table.add");
  assert(command?.kind === "edit" && command.contentCreate !== undefined);
  return command;
}

/**
 * The block and the value `board.table.add` makes for `input`.
 */
function made(input: unknown) {
  const command = addCommand();
  const read = command.input.read(input, "input");
  assert(command.contentCreate?.when(read) === true);
  return command.contentCreate.make(read);
}

/**
 * A dataset document made from a value the way the vault's worker makes one.
 */
function documentOf(value: Readonly<Record<string, unknown>>) {
  const document = createContentDocument(DATASET, 1, "01JB8Q000000000000000000AA");
  applyContentEdits(document, DATASET, contentValueEdits(DATASET, value));
  document.commit("test");
  return planDocumentOf(document, DATASET);
}

Deno.test("dataset add: the default table's columns, choices and empty rows read back as the dataset", () => {
  const creation = made({ id: "t1", x: 10, y: 20, dataset: true });
  assertEquals(creation.block["id"], "t1");
  assertEquals(creation.block["kind"], "table");
  assertEquals(creation.block["table"], undefined, "the board holds no table of its own");
  assert(Number(creation.block["w"]) > 0 && Number(creation.block["h"]) > 0);
  const view = documentOf(creation.value);
  assertEquals(datasetColumns(view).map((column) => [column.name, column.type]), [
    ["Name", "text"],
    ["Status", "choice"],
    ["Due", "date"],
  ]);
  const status = datasetColumns(view)[1];
  assertEquals(status?.choices.map((choice) => choice.label), ["To do", "Doing", "Done"]);
  assertEquals(datasetRows(view).length, 3);
});

Deno.test("dataset add: given columns and rows keep their order, types and text, and rows name their buckets", () => {
  const creation = made({
    id: "t2",
    x: 0,
    y: 0,
    title: "Trip",
    columns: [{ name: "Item" }, { name: "Cost", type: "number", width: 140 }],
    rows: [["Tent", "1,200"], ["Stove"], ["", "7"]],
    dataset: true,
  });
  // The columns read back in order with their types and the width given, then the rows' buckets.
  const view = documentOf(creation.value);
  assertEquals(datasetName(view), "Trip");
  assertEquals(creation.name, "Trip");
  const columns = datasetColumns(view);
  assertEquals(columns.map((column) => [column.name, column.type, column.width]), [
    ["Item", "text", 160],
    ["Cost", "number", 140],
  ]);
  const rows = datasetRows(view);
  assertEquals(rows.map((row) => row.split("-")[0]), ["0", "1", "2"]);
  const text = (row: number, column: number) =>
    datasetCellText(view, rows[row] ?? "", columns[column]?.id ?? "");
  assertEquals([text(0, 0), text(0, 1), text(1, 0), text(1, 1), text(2, 0), text(2, 1)], [
    "Tent",
    "1200",
    "Stove",
    "",
    "",
    "7",
  ]);
});

Deno.test("dataset add: a plan on the board refuses the flag by name, and a table at the row limit still fits", () => {
  const command = addCommand();
  const board = Board.create();
  const input = command.input.read({ id: "t1", x: 0, y: 0, dataset: true }, "input");
  assertThrows(() => command.plan(input, board, { board: null }), CommandError, "dataset");
  // The same input without the flag plans the table on the board, as before.
  const plain = command.input.read({ id: "t1", x: 0, y: 0 }, "input");
  assert(command.plan(plain, board, { board: null }).length > 0);
  assertEquals(command.contentCreate?.when(plain), false);
  // A table at the command's own row limit still fits the dataset.
  const rows = Array.from({ length: 1_000 }, () => ["a"]);
  const full = command.input.read({ id: "t1", x: 0, y: 0, rows, dataset: true }, "input");
  assertEquals(command.contentCreate?.make(full).value["rows"] instanceof Array, true);
});

Deno.test("dataset add: prototype names and script-shaped text are data, never keys or markup", () => {
  for (const word of PROTOTYPE_WORDS) {
    const creation = made({
      id: "t1",
      x: 0,
      y: 0,
      title: word,
      columns: [{ name: word }, { name: "<script>alert(1)</script>" }],
      rows: [[word, "<script>alert(1)</script>"]],
      dataset: true,
    });
    const view = documentOf(creation.value);
    assertEquals(datasetColumns(view).map((column) => column.name), [
      word,
      "<script>alert(1)</script>",
    ]);
    assertEquals(datasetRows(view).length, 1);
    assertEquals(Object.getPrototypeOf(creation.value), Object.prototype);
  }
});
