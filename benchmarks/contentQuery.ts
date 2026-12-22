/**
 * @module
 * The content window query benchmark (#1754, ADR-0437, ADR-0414 §4): a 50,000-row content document
 * sorted by one field and paged a window of 120 rows at a time, through the query engine the
 * content worker runs. Cold is a fresh engine on a loaded document: the field's index built in
 * 8 ms slices that yield, the rows read, sorted and the first window read. Warm is a window at a
 * random place once the index is built. A keystroke is one cell of the sorted field changed: the
 * plan, the index and the order caught up from the change event, and the window read again. Held
 * to `content.query.50k-rows.cold` (150 ms) and `content.query.50k-rows.warm` (16 ms) at p95.
 *
 * Run with `deno task benchmark:content-query [rounds]`.
 */
import {
  applyContentEdits,
  type ContentQueryAnswer,
  ContentQueryEngine,
  type ContentTypePart,
  type ContentWindowRequest,
  type CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { fieldsOf, number, text, union } from "@notorious/validation";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const COLD_ID = "content.query.50k-rows.cold";
const WARM_ID = "content.query.50k-rows.warm";

/**
 * The rows the document holds.
 */
export const ROWS = 50_000;

/**
 * The rows one window asks for: a view's first page (`dataset.view.filled.50-rows` reads 120).
 */
const WINDOW_ROWS = 120;

/**
 * The benchmark's content type: rows, two fields per row in one map of cells.
 */
export const ROWS_TYPE: ContentTypePart = {
  type: "benchmarkRows",
  roots: {
    rows: { kind: "list", item: fieldsOf({}), maxItems: 1_000_000 },
    cells: {
      kind: "map",
      value: union([text({ max: 1_000 }), number({ min: -1e15, max: 1e15 })]),
      maxKeys: 1_000_000,
    },
  },
  limits: { maxEdits: 10_000, maxValueLength: 1_000 },
  create: () => [],
  summary: (document) => `${document.size("rows")} rows`,
  searchText: () => "",
  writers: { markdown: () => "" },
  query: {
    rows: "rows",
    fields: () => ["name", "size"],
    value: (document, row, field) => {
      const value = document.get("cells", `${row}.${field}`);
      return typeof value === "string" || typeof value === "number" ? value : null;
    },
    changed: (root, key) => {
      if (root === "rows") return { row: key, field: null };
      const dot = key.indexOf(".");
      return root === "cells" && dot > 0
        ? { row: key.slice(0, dot), field: key.slice(dot + 1) }
        : null;
    },
  },
  steps: [],
};

/**
 * The sorted view every window reads.
 */
function sortedWindow(start: number): ContentWindowRequest {
  return {
    start,
    count: WINDOW_ROWS,
    fields: ["name", "size"],
    sort: [{ field: "size", descending: false }],
  };
}

/**
 * One measured run.
 */
export interface QueryResult {
  readonly rows: number;
  readonly coldRounds: number;
  readonly coldP50Ms: number;
  readonly coldP95Ms: number;
  readonly warmP50Ms: number;
  readonly warmP95Ms: number;
  readonly keystrokeP95Ms: number;
  /**
   * How many answers were refused or held fewer rows than asked: 0 when every one was whole.
   */
  readonly failed: number;
}

/**
 * A document of `rows` rows, each with a name and a size, planned 3,000 rows at a time.
 */
export function seededDocument(rows: number): CrdtDocument {
  const document = createContentDocument(ROWS_TYPE, 1);
  for (let start = 0; start < rows; start += 3_000) {
    const edits = Array.from({ length: Math.min(3_000, rows - start) }, (_, offset) => {
      const index = start + offset;
      return [
        { operation: "set", root: "rows", key: `r${index}`, value: {} },
        { operation: "set", root: "cells", key: `r${index}.name`, value: `row ${index}` },
        { operation: "set", root: "cells", key: `r${index}.size`, value: (index * 7_919) % rows },
      ];
    }).flat();
    applyContentEdits(document, ROWS_TYPE, edits);
  }
  document.commit("benchmark.rows");
  return document;
}

/**
 * Whether an answer is a whole window.
 */
function whole(answer: ContentQueryAnswer | null): boolean {
  return answer !== null && answer.ok && answer.rows.length === WINDOW_ROWS;
}

/**
 * The time `run` took, in milliseconds, and what it answered.
 */
async function timed<Value>(run: () => Promise<Value> | Value) {
  const started = performance.now();
  const value = await run();
  return { took: performance.now() - started, value };
}

/**
 * Measures `coldRounds` cold opens and ten times as many warm windows and keystrokes.
 */
export async function run(coldRounds = 20, rows = ROWS): Promise<QueryResult> {
  // Each cold round makes a fresh engine on the loaded document, as a worker that just opened it.
  joinContentType("tables", ROWS_TYPE);
  const document = seededDocument(rows);
  const colds: number[] = [];
  const warms: number[] = [];
  const keys: number[] = [];
  let failed = 0;
  let engine = new ContentQueryEngine(document, ROWS_TYPE);
  for (let round = -2; round < coldRounds; round++) {
    engine.dispose();
    engine = new ContentQueryEngine(document, ROWS_TYPE);
    const cold = await timed(() => engine.answer(sortedWindow(0)));
    if (round < 0) continue;
    colds.push(cold.took);
    if (!whole(cold.value)) failed++;
  }
  for (let round = 0; round < coldRounds * 10; round++) {
    const start = Math.floor(Math.random() * (rows - WINDOW_ROWS));
    const warm = await timed(() => engine.answerNow(sortedWindow(start)));
    warms.push(warm.took);
    if (!whole(warm.value)) failed++;
    const key = await timed(() => {
      applyContentEdits(document, ROWS_TYPE, [
        { operation: "set", root: "cells", key: `r${start}.size`, value: round },
      ]);
      document.commit("benchmark.keystroke");
      return engine.answerNow(sortedWindow(start));
    });
    keys.push(key.took);
    if (!whole(key.value)) failed++;
  }
  engine.dispose();
  const at = (values: number[], rank: number) =>
    roundToTenth(percentile([...values].sort((left, right) => left - right), rank));
  return {
    rows,
    coldRounds,
    coldP50Ms: at(colds, 50),
    coldP95Ms: at(colds, 95),
    warmP50Ms: at(warms, 50),
    warmP95Ms: at(warms, 95),
    keystrokeP95Ms: at(keys, 95),
    failed,
  };
}

/**
 * The budgets the run misses, and an answer that was not a whole window.
 */
export function checkBudget(file: unknown, result: QueryResult): string[] {
  const missed = missedBudgets(file, [
    { id: COLD_ID, value: result.coldP95Ms, unmeasured: "no cold window was measured" },
    { id: WARM_ID, value: result.warmP95Ms, unmeasured: "no warm window was measured" },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${WARM_ID}: ${result.failed} windows were not whole`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "20");
  const result = await run(Number.isFinite(rounds) && rounds > 0 ? rounds : 20);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
