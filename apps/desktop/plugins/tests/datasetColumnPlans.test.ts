/**
 * The tables plugin's column plans and its row move on a dataset (#1668, ADR-0477): `column.add`,
 * `column.update`, `column.move`, `column.remove` and `row.move` read the dataset as it is and answer
 * the generic edits, writing only the keys they change, so two writers changing two fields of one
 * column both keep theirs. A removed column leaves its cells as orphans that every reader ignores.
 * Every input is read again (it comes from an agent): a column or row that is not there, a name or a
 * width out of bounds, a choice named twice, a column past the limit and prototype names refuse the
 * whole command by name with nothing applied.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  applyContentEdits,
  contentPlainValue,
  ContentPlanRefusal,
  type CrdtDocument,
  createContentDocument,
  planDocumentOf,
} from "@notorious/model";
import { DATASET, datasetColumns } from "@notorious/plugin-tables/model";

const DATASET_PLANS = DATASET.plans ?? {};

/**
 * A dataset of two columns, `name` then `qty`, a choice column `stage` with a choice `todo`, and
 * three rows with a cell each in `qty`.
 */
function dataset(): CrdtDocument {
  // Columns first, then the rows, then a cell in each of the first two.
  const document = createContentDocument(DATASET, 1, "01JB8Q000000000000000000AA");
  applyContentEdits(document, DATASET, [
    { operation: "set", root: "columns", key: "name.name", value: "Name" },
    { operation: "set", root: "columns", key: "name.type", value: "text" },
    { operation: "set", root: "columns", key: "name.order", value: 1 },
    { operation: "set", root: "columns", key: "qty.name", value: "Quantity" },
    { operation: "set", root: "columns", key: "qty.type", value: "number" },
    { operation: "set", root: "columns", key: "qty.order", value: 2 },
    { operation: "set", root: "columns", key: "stage.name", value: "Stage" },
    { operation: "set", root: "columns", key: "stage.type", value: "choice" },
    { operation: "set", root: "columns", key: "stage.order", value: 3 },
    {
      operation: "set",
      root: "columns",
      key: "stage.choice.todo",
      value: { label: "To do", color: "blue" },
    },
    { operation: "set", root: "rows", key: "0-a", value: {} },
    { operation: "set", root: "rows", key: "1-b", value: {} },
    { operation: "set", root: "rows", key: "2-c", value: {} },
    { operation: "set", root: "cells", key: "0-a.qty", value: "5" },
    { operation: "set", root: "cells", key: "1-b.qty", value: "6" },
  ]);
  document.commit("test.seed");
  return document;
}

/**
 * Runs plan `name` with `input` against `document` and applies what it answers.
 */
function run(document: CrdtDocument, name: string, input: unknown): void {
  const plan = DATASET_PLANS[name];
  assert(plan !== undefined, name);
  applyContentEdits(document, DATASET, plan(planDocumentOf(document, DATASET), input));
  document.commit(`test.${name}`);
}

/**
 * The ids of the dataset's columns in their order.
 */
function columnIds(document: CrdtDocument): string[] {
  return datasetColumns(planDocumentOf(document, DATASET)).map((column) => column.id);
}

/**
 * A root of the document's plain value, as a record.
 */
function root(document: CrdtDocument, name: string): Record<string, unknown> {
  const value = contentPlainValue(document, DATASET)[name];
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/**
 * The ids of the dataset's rows in the row order.
 */
function rowKeys(document: CrdtDocument): string[] {
  const rows = contentPlainValue(document, DATASET)["rows"];
  assert(Array.isArray(rows));
  return rows.map((row) => String(Object(row).key));
}

Deno.test("column plans: a column is added last or before another, with its own keys and choices", () => {
  const document = dataset();
  run(document, "column.add", { column: { name: "Notes" } });
  run(document, "column.add", {
    column: {
      name: "Priority",
      type: "choice",
      width: 220,
      choices: [{ name: "High" }, { name: "Low", color: "green" }],
    },
    before: "qty",
  });
  const ids = columnIds(document);
  assertEquals(ids.length, 5);
  assertEquals(ids[0], "name");
  // Priority sits between Name and Quantity, Notes after Stage.
  const columns = datasetColumns(planDocumentOf(document, DATASET));
  assertEquals(columns.map((column) => column.name), [
    "Name",
    "Priority",
    "Quantity",
    "Stage",
    "Notes",
  ]);
  assertEquals(columns[1]?.type, "choice");
  assertEquals(columns[1]?.width, 220);
  assertEquals(columns[4]?.type, "text");
  const keys = Object.keys(root(document, "columns"));
  const priority = columns[1]?.id ?? "";
  assertEquals(keys.filter((key) => key.startsWith(`${priority}.choice.`)).length, 2);
  // The id has no dot, so its keys split at the first one.
  assert(!priority.includes("."));
});

Deno.test("column plans: a column is renamed, retyped and resized by its own keys alone, and its choices kept by name", () => {
  const document = dataset();
  run(document, "column.update", { column: "Quantity", name: "Count", width: 300 });
  run(document, "column.update", {
    column: "stage",
    type: "choice",
    choices: [
      { name: "to do" },
      { name: "Done", color: "green" },
    ],
  });
  const columns = root(document, "columns");
  assertEquals(columns["qty.name"], "Count");
  assertEquals(columns["qty.width"], 300);
  assertEquals(columns["qty.type"], "number");
  // "to do" is the choice it had (its spelling is the new one), so its id and its color stay, and "Done" is new.
  assertEquals(columns["stage.choice.todo"], Object({ label: "to do", color: "blue" }));
  const added = Object.keys(columns).filter((key) =>
    key.startsWith("stage.choice.") && key !== "stage.choice.todo"
  );
  assertEquals(added.length, 1);
  assertEquals(columns[added[0] ?? ""], Object({ label: "Done", color: "green" }));
  // A choice left out is taken away.
  run(document, "column.update", { column: "stage", choices: [{ name: "Done" }] });
  assertEquals(root(document, "columns")["stage.choice.todo"], undefined);
  // Only what was given is written: a rename leaves the width alone.
  run(document, "column.update", { column: "qty", name: "Qty" });
  assertEquals(root(document, "columns")["qty.width"], 300);
});

Deno.test("column plans: a type change writes the type alone and every cell keeps its stored value", () => {
  const document = dataset();
  const before = root(document, "cells");
  run(document, "column.update", { column: "qty", type: "text" });
  assertEquals(root(document, "columns")["qty.type"], "text");
  assertEquals(root(document, "cells"), before);
});

Deno.test("column plans: moving a column writes its order key alone, before another or last", () => {
  const document = dataset();
  run(document, "column.move", { column: "stage", before: "name" });
  assertEquals(columnIds(document), ["stage", "name", "qty"]);
  run(document, "column.move", { column: "stage" });
  assertEquals(columnIds(document), ["name", "qty", "stage"]);
  run(document, "column.move", { column: "qty", before: "stage" });
  assertEquals(columnIds(document), ["name", "qty", "stage"]);
  // Moving before itself is no change.
  const before = contentPlainValue(document, DATASET);
  run(document, "column.move", { column: "qty", before: "qty" });
  assertEquals(contentPlainValue(document, DATASET), before);
  // Many moves into one gap keep the order, by halving between the neighbors.
  for (let turn = 0; turn < 20; turn++) {
    run(document, "column.move", { column: turn % 2 === 0 ? "stage" : "name", before: "qty" });
  }
  assertEquals(columnIds(document).length, 3);
});

Deno.test("column plans: removing a column takes its keys and choices and leaves its cells as orphans no reader shows", () => {
  const document = dataset();
  run(document, "column.remove", { column: "Stage" });
  assertEquals(columnIds(document), ["name", "qty"]);
  assertEquals(
    Object.keys(root(document, "columns")).filter((key) => key.startsWith("stage.")),
    [],
  );
  run(document, "column.remove", { column: "qty" });
  assertEquals(columnIds(document), ["name"]);
  // The orphan cells are left for the orphan step, and the readers do not show them.
  assertEquals(root(document, "cells")["0-a.qty"], "5");
  const csv = DATASET.writers.csv?.(planDocumentOf(document, DATASET)) ?? "";
  assert(!csv.includes("5"), csv);
});

Deno.test("column plans: a row is moved before another or last", () => {
  const document = dataset();
  run(document, "row.move", { row: "2-c", before: "0-a" });
  assertEquals(rowKeys(document), ["2-c", "0-a", "1-b"]);
  run(document, "row.move", { row: "2-c" });
  assertEquals(rowKeys(document), ["0-a", "1-b", "2-c"]);
  run(document, "row.move", { row: "0-a", before: "2-c" });
  assertEquals(rowKeys(document), ["1-b", "0-a", "2-c"]);
  run(document, "row.move", { row: "0-a", before: "0-a" });
  assertEquals(rowKeys(document), ["1-b", "0-a", "2-c"]);
});

Deno.test("column plans: two writers changing two fields of one column both keep theirs", () => {
  const first = dataset();
  const second = createContentDocument(DATASET, 1, "01JB8Q000000000000000000BB");
  second.import(first.exportSince(null));
  run(first, "column.update", { column: "qty", name: "Count" });
  run(second, "column.update", { column: "qty", width: 250 });
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  for (const document of [first, second]) {
    assertEquals(root(document, "columns")["qty.name"], "Count");
    assertEquals(root(document, "columns")["qty.width"], 250);
  }
});

Deno.test("column plans: input that is no column, row or bound refuses the whole command and changes nothing", () => {
  const document = dataset();
  const before = contentPlainValue(document, DATASET);
  // Each is refused whole, by name, and the dataset is left as it was.
  const refusals: [string, unknown][] = [
    ["column.add", { column: { name: "x".repeat(500) } }],
    ["column.add", { column: { name: "x", type: "ghost" } }],
    ["column.add", { column: { name: "x", width: 5 } }],
    ["column.add", { column: { name: "x", width: 5_000 } }],
    ["column.add", { column: { name: "x", width: 100.5 } }],
    ["column.add", { column: { name: "x" }, before: "nope" }],
    ["column.add", { column: { name: "x", choices: [{ name: "A" }, { name: " a " }] } }],
    ["column.add", { column: { name: "x", choices: [{ name: "A", color: "plaid" }] } }],
    ["column.add", { column: { name: "x", extra: true } }],
    ["column.add", { column: "x" }],
    ["column.add", null],
    ["column.update", { column: "nope", name: "x" }],
    ["column.update", { column: "qty", name: 5 }],
    ["column.update", {
      column: "qty",
      choices: Array.from({ length: 51 }, (_, at) => ({ name: `c${at}` })),
    }],
    ["column.move", { column: "nope" }],
    ["column.move", { column: "qty", before: "nope" }],
    ["column.remove", { column: "nope" }],
    ["column.remove", {}],
    ["row.move", { row: "9-z" }],
    ["row.move", { row: "0-a", before: "9-z" }],
    ["row.move", { row: 5 }],
  ];
  for (const [plan, input] of refusals) {
    assertThrows(
      () => run(document, plan, input),
      ContentPlanRefusal,
      undefined,
      `${plan} ${JSON.stringify(input)}`,
    );
  }
  assertEquals(contentPlainValue(document, DATASET), before);
});

Deno.test("column plans: a hundred columns is the most, and the next is refused", () => {
  const document = dataset();
  for (let at = 3; at < 100; at++) run(document, "column.add", { column: { name: `c${at}` } });
  assertEquals(columnIds(document).length, 100);
  assertThrows(
    () => run(document, "column.add", { column: { name: "one more" } }),
    ContentPlanRefusal,
    "at most 100 columns",
  );
});

Deno.test("column plans: prototype names and look-alike text are named, never taken as a column, a row or a plan", () => {
  const document = dataset();
  for (const word of PROTOTYPE_WORDS) {
    for (
      const [plan, input] of [
        ["column.update", { column: word, name: "x" }],
        ["column.move", { column: word }],
        ["column.move", { column: "qty", before: word }],
        ["column.remove", { column: word }],
        ["row.move", { row: word }],
        ["row.move", { row: "0-a", before: word }],
      ] as const
    ) {
      assertThrows(() => run(document, plan, input), ContentPlanRefusal, undefined, word);
    }
  }
  // A name made of look-alike characters is a name, not the column it resembles.
  assertThrows(
    () => run(document, "column.update", { column: "qtу", name: "x" }),
    ContentPlanRefusal,
  );
  // A hostile name is kept as text, never read as a key of the column.
  run(document, "column.add", { column: { name: "a.b.c <script>alert(1)</script>" } });
  assertEquals(columnIds(document).length, 4);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});
