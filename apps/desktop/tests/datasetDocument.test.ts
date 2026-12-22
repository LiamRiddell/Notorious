/**
 * The dataset document (#1668, ADR-0438): the tables plugin's content type keeps every field of a
 * table as its own key, its cells in 500 buckets, its rows in a row order; two people renaming
 * and resizing one column, or attaching files to one row, both keep their change; a cell typed
 * into a row someone deleted never shows, exports or counts as a row; its writers run with the
 * plugin off and keep CSV injection out; the window query sorts and filters its rows; and hostile
 * columns and cells read leniently or are refused by name.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  applyContentEdits,
  ContentEditError,
  contentExport,
  ContentQueryEngine,
  contentSearchEntries,
  CrdtDocument,
  createContentDocument,
  joinContentType,
  planDocumentOf,
} from "@notorious/model";
import {
  DATASET,
  DATASET_HEADER_ENTRY,
  datasetColumns,
  datasetCsv,
  datasetMarkdown,
  datasetRowId,
  datasetRows,
} from "@notorious/plugin-tables/model";

joinContentType("tables", DATASET);

/**
 * One replica of a dataset, over the model's edit set: the readers and the document's shape are
 * what these tests hold, and the content actor's own tests hold its checks.
 */
interface ContentReplica {
  readonly document: CrdtDocument;
}

/**
 * Replicas of one dataset: the first makes it, the rest start from its state.
 */
function contentKit() {
  let first: CrdtDocument | null = null;
  return {
    replica(): ContentReplica {
      if (first === null) {
        first = createContentDocument(DATASET, 1);
        return { document: first };
      }
      const document = CrdtDocument.create();
      document.import(first.exportSince(null));
      return { document };
    },
    sync(...replicas: readonly ContentReplica[]) {
      for (const from of replicas) {
        for (const to of replicas) {
          if (from !== to) to.document.import(from.document.exportSince(null));
        }
      }
    },
  };
}

/**
 * Why `edits` were refused, or "ok" when they applied.
 */
function attempt(replica: ContentReplica, edits: readonly unknown[]): string {
  try {
    applyContentEdits(replica.document, DATASET, edits);
    replica.document.commit("test");
    return "ok";
  } catch (error) {
    if (error instanceof ContentEditError) return error.reason;
    throw error;
  }
}

/**
 * The edits that add a column with its four fields.
 */
function column(id: string, name: string, order: number, type = "text") {
  return [
    { operation: "set", root: "columns", key: `${id}.name`, value: name },
    { operation: "set", root: "columns", key: `${id}.type`, value: type },
    { operation: "set", root: "columns", key: `${id}.order`, value: order },
    { operation: "set", root: "columns", key: `${id}.width`, value: 160 },
  ];
}

/**
 * The edits that add a row and its cells.
 */
function row(id: string, cells: Readonly<Record<string, unknown>>) {
  return [
    { operation: "set", root: "rows", key: id, value: {} },
    ...Object.entries(cells).map(([field, value]) => ({
      operation: "set",
      root: "cells",
      key: `${id}.${field}`,
      value,
    })),
  ];
}

/**
 * Plans `edits` on `replica` as the tables plugin, and checks they applied.
 */
function plan(replica: ContentReplica, edits: readonly unknown[]): void {
  assertEquals(attempt(replica, edits), "ok");
}

/**
 * A dataset of two columns and three rows.
 */
function seeded(kit = contentKit()): ContentReplica {
  const replica = kit.replica();
  plan(replica, [
    { operation: "set", root: "details", key: "name", value: "Plan" },
    ...column("name", "Name", 1),
    ...column("size", "Size", 2, "number"),
    ...row("r1", { name: "alpha", size: 3 }),
    ...row("r2", { name: "beta", size: 1 }),
    ...row("r3", { name: "gamma", size: 2 }),
  ]);
  return replica;
}

Deno.test("dataset: every field is its own key, and the cells spread over 500 buckets", () => {
  const replica = seeded();
  const view = planDocumentOf(replica.document, DATASET);
  assertEquals(datasetColumns(view).map((each) => [each.id, each.name, each.type]), [
    ["name", "Name", "text"],
    ["size", "Size", "number"],
  ]);
  assertEquals(datasetRows(view), ["r1", "r2", "r3"]);
  assertEquals(view.get("cells", "r2.size"), 1);
  assertEquals(view.size("cells"), 6);
  assertEquals(DATASET.summary(view), "Plan: 3 rows");
});

Deno.test("dataset: Markdown and CSV write the table, and CSV keeps formulas out", () => {
  const replica = seeded();
  plan(replica, row("r4", { name: '=HYPERLINK("x")', size: -1 }));
  const view = planDocumentOf(replica.document, DATASET);
  assertEquals(
    datasetMarkdown(view),
    '# Plan\n\n| Name | Size |\n| --- | --- |\n| alpha | 3 |\n| beta | 1 |\n| gamma | 2 |\n| =HYPERLINK("x") | -1 |\n',
  );
  const csv = datasetCsv(view);
  assert(csv.startsWith('﻿"Name","Size"\r\n'));
  assert(csv.includes('"\'=HYPERLINK(""x"")","-1"'));
});

Deno.test("dataset: search and export work with the tables plugin off", () => {
  const replica = seeded();
  // The readers run whatever the switch says (ADR-0406 §2): asked through the core, not the host.
  const csv = contentExport("dataset", replica.document, "csv");
  assert(typeof csv === "string" && csv.includes('"gamma","2"'));
  const markdown = contentExport("dataset", replica.document, "markdown");
  assert(typeof markdown === "string" && markdown.startsWith("# Plan"));
});

Deno.test("dataset: search reads a row an entry, keyed by the row, with the plugin off", () => {
  const replica = seeded();
  // Through the core's reader, as the content worker feeds search (#1675).
  const entries = contentSearchEntries("dataset", replica.document);
  assertEquals(entries, [
    { key: DATASET_HEADER_ENTRY, text: "Plan Name Size" },
    { key: "r1", text: "alpha 3" },
    { key: "r2", text: "beta 1" },
    { key: "r3", text: "gamma 2" },
  ]);
  // A row deleted takes its entry with it; a cell of a row that is gone is never read.
  plan(replica, [{ operation: "set", root: "rows", key: "r2", value: null }]);
  assertEquals(contentSearchEntries("dataset", replica.document).map((entry) => entry.key), [
    DATASET_HEADER_ENTRY,
    "r1",
    "r3",
  ]);
  // Script-shaped and prototype-named text is a row's words like any other.
  plan(replica, row("r9", { name: "<script>alert(1)</script>", size: 0 }));
  PROTOTYPE_WORDS.forEach((word, at) => plan(replica, row(`p${at}`, { name: word })));
  const texts = contentSearchEntries("dataset", replica.document).map((entry) => entry.text);
  assert(texts.includes("<script>alert(1)</script> 0"));
  for (const word of PROTOTYPE_WORDS) assert(texts.includes(`${word} `), word);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("dataset: two people rename and resize one column, and both keep their change", () => {
  const kit = contentKit();
  const first = seeded(kit);
  const second = kit.replica();
  kit.sync(first, second);
  plan(first, [{ operation: "set", root: "columns", key: "name.name", value: "Title" }]);
  plan(second, [{ operation: "set", root: "columns", key: "name.width", value: 300 }]);
  kit.sync(first, second);
  for (const replica of [first, second]) {
    const [named] = datasetColumns(planDocumentOf(replica.document, DATASET));
    assertEquals([named?.name, named?.width], ["Title", 300]);
  }
});

Deno.test("dataset: two people attach files to one row, and both files stay", () => {
  const kit = contentKit();
  const first = seeded(kit);
  const second = kit.replica();
  kit.sync(first, second);
  const one = "01HZX5Q3S4T5V6W7X8Y9Z0ABCD";
  const two = "01HZX5Q3S4T5V6W7X8Y9Z0ABCE";
  plan(first, [{ operation: "set", root: "files", key: `r1.${one}`, value: { asset: one } }]);
  plan(second, [{ operation: "set", root: "files", key: `r1.${two}`, value: { asset: two } }]);
  kit.sync(first, second);
  const view = planDocumentOf(first.document, DATASET);
  assertEquals(view.page("files", 0, 10).map((entry) => entry.key), [`r1.${one}`, `r1.${two}`]);
});

Deno.test("dataset: a cell typed into a row someone deleted never shows, exports or counts", async () => {
  const kit = contentKit();
  const first = seeded(kit);
  const second = kit.replica();
  kit.sync(first, second);
  plan(first, [{ operation: "set", root: "rows", key: "r2", value: null }]);
  plan(second, [{ operation: "set", root: "cells", key: "r2.name", value: "typed meanwhile" }]);
  kit.sync(first, second);
  const view = planDocumentOf(first.document, DATASET);
  assertEquals(datasetRows(view), ["r1", "r3"]);
  assertEquals(view.size("rows"), 2);
  assert(!datasetCsv(view).includes("typed meanwhile"));
  const engine = new ContentQueryEngine(first.document, DATASET);
  const answer = await engine.answer({
    start: 0,
    count: 10,
    fields: ["name"],
    filter: [{ field: "name", operator: "notEmpty" }],
  });
  assert(answer.ok);
  assertEquals(answer.total, 2);
  engine.dispose();
});

Deno.test("dataset: the window query sorts a column and refuses one it does not declare", async () => {
  const replica = seeded();
  const engine = new ContentQueryEngine(replica.document, DATASET);
  const read = engine.read({
    start: 0,
    count: 10,
    fields: ["name", "size"],
    sort: [{ field: "size", descending: true }],
  });
  assert(read.ok);
  const answer = await engine.answer(read.request);
  assert(answer.ok);
  assertEquals(answer.rows.map((each) => each.values), [["alpha", 3], ["gamma", 2], ["beta", 1]]);
  assertEquals(engine.read({ start: 0, count: 10, fields: ["hidden"] }), {
    ok: false,
    reason: "unknown_field",
  });
  engine.dispose();
});

Deno.test("dataset: hostile columns read leniently, and oversized cells are refused by name", () => {
  // A column type of no form and prototype words as column ids, then cells no plan may write.
  const replica = seeded();
  plan(replica, [
    { operation: "set", root: "columns", key: "odd.type", value: "<script>" },
    ...PROTOTYPE_WORDS.map((word) => ({
      operation: "set",
      root: "columns",
      key: `${word}.name`,
      value: word,
    })),
  ]);
  const columns = datasetColumns(planDocumentOf(replica.document, DATASET));
  assertEquals(columns.find((each) => each.id === "odd")?.type, "text");
  for (const word of PROTOTYPE_WORDS) assert(columns.some((each) => each.id === word), word);
  const outcomes = [
    attempt(replica, [{
      operation: "set",
      root: "cells",
      key: "r1.name",
      value: "x".repeat(1_001),
    }]),
    attempt(replica, [{ operation: "set", root: "cells", key: "r1.name", value: { nested: 1 } }]),
    attempt(replica, [{ operation: "set", root: "meta", key: "b.cells", value: 1 }]),
    attempt(replica, [{ operation: "set", root: "cells:3", key: "r1.name", value: "x" }]),
  ];
  assertEquals(outcomes, ["outside_schema", "outside_schema", "header_field", "undeclared_root"]);
});

Deno.test("dataset: a row's id names its own bucket, so a window of rows reads only its buckets", () => {
  assertEquals(datasetRowId(0, "a1"), "0-a1");
  assertEquals(datasetRowId(49_999, "z"), "49999-z");
  // Past the bucket count a number wraps; a place of no form takes bucket 0.
  assertEquals(datasetRowId(50_000, "z"), "0-z");
  for (const place of [-1, Number.NaN, 1.5, Number.POSITIVE_INFINITY]) {
    assert(datasetRowId(place, "x").startsWith("0-"), String(place));
  }
  // A random part of no form is cleaned to letters and digits, never left empty.
  assertEquals(datasetRowId(3, "__proto__"), "3-proto");
  assertEquals(datasetRowId(3, "../.."), "3-row");
  assert(datasetRowId(49_999, "x".repeat(100)).length <= 32);
  const replica = contentKit().replica();
  plan(replica, [
    ...column("name", "Name", 1),
    ...row(datasetRowId(7, "a"), { name: "seven" }),
    ...row(datasetRowId(7, "b"), { name: "also seven" }),
  ]);
  assertEquals(planDocumentOf(replica.document, DATASET).get("cells", "7-b.name"), "also seven");
});

Deno.test("dataset: the window carries the columns in their order with their choices (ADR-0477)", async () => {
  const replica = seeded();
  // A choice column placed first, with two choices that read and one whose label is empty.
  plan(replica, [
    ...column("tag", "Tag", 0, "choice"),
    {
      operation: "set",
      root: "columns",
      key: "tag.choice.a",
      value: { label: "Open", color: "green" },
    },
    {
      operation: "set",
      root: "columns",
      key: "tag.choice.b",
      value: { label: "Pink", color: "pink" },
    },
    { operation: "set", root: "columns", key: "tag.choice.c", value: { label: "", color: "red" } },
  ]);
  const engine = new ContentQueryEngine(replica.document, DATASET);
  const read = engine.read({ start: 0, count: 10, fields: [], everyField: true });
  assert(read.ok);
  const answer = await engine.answer(read.request);
  assert(answer.ok);
  assertEquals(answer.fields, ["tag", "name", "size"]);
  assertEquals(answer.columns?.map((each) => each.id), ["tag", "name", "size"]);
  assertEquals(answer.columns?.[0], {
    id: "tag",
    name: "Tag",
    type: "choice",
    width: 160,
    choices: [
      { id: "a", name: "Open", color: "green" },
      { id: "b", name: "Pink", color: "pink" },
    ],
  });
  assertEquals(answer.columns?.[1]?.choices, undefined);
  assertEquals(answer.rows[0]?.values, [null, "alpha", 3]);
  engine.dispose();
});

Deno.test("dataset: hostile columns are left out of a window or read as plain ones", async () => {
  const replica = seeded();
  const hostile = [...PROTOTYPE_WORDS, "a b", "x".repeat(40)];
  plan(replica, [
    ...hostile.flatMap((word, at) => [
      { operation: "set", root: "columns", key: `${word}.name`, value: `Hostile ${at}` },
    ]),
    { operation: "set", root: "columns", key: "size.width", value: 99_999 },
    { operation: "set", root: "columns", key: "name.type", value: "<script>" },
  ]);
  const engine = new ContentQueryEngine(replica.document, DATASET);
  const read = engine.read({ start: 0, count: 10, fields: [], everyField: true });
  assert(read.ok);
  const answer = await engine.answer(read.request);
  assert(answer.ok);
  const ids = answer.columns?.map((each) => each.id) ?? [];
  assert(ids.includes("name") && ids.includes("size"));
  assert(!ids.includes("a b") && !ids.includes("x".repeat(40)));
  assertEquals(answer.columns?.find((each) => each.id === "size")?.width, null);
  assertEquals(answer.columns?.find((each) => each.id === "name")?.type, "text");
  assertEquals(answer.fields, ids);
  engine.dispose();
});
