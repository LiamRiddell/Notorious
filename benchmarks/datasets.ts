/**
 * @module
 * The dataset document benchmark (#1668, ADR-0438, ADR-0414 §2): a dataset of 10,000 rows by 100
 * columns, 1,000,000 cells in 500 buckets, saved and opened again as a content worker opens it.
 * The first edit after the open is one cell set and committed: with buckets it materializes the
 * one row's own bucket (ADR-0438), never the whole root. It is held to
 * `content.first-edit.1m-cells` (16 ms at p95). The first 120 rows of the view, cold on the
 * opened document and warm after, are measured beside it for `dataset.view.filled.50-rows`.
 *
 * Run with `deno task benchmark:datasets [rounds]`.
 */
import {
  applyContentEdits,
  ContentQueryEngine,
  CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { DATASET, datasetRowId } from "@notorious/plugin-tables/model";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const FIRST_EDIT_ID = "content.first-edit.1m-cells";
const VIEW_COLD_ID = "dataset.view.filled.50-rows.cold";
const VIEW_WARM_ID = "dataset.view.filled.50-rows.warm";

/**
 * The columns every row has.
 */
const COLUMNS = 100;

/**
 * One measured run.
 */
export interface DatasetResult {
  readonly rows: number;
  readonly cells: number;
  readonly snapshotMb: number;
  readonly firstEditP50Ms: number;
  readonly firstEditP95Ms: number;
  readonly viewColdP50Ms: number;
  readonly viewColdP95Ms: number;
  readonly viewWarmP95Ms: number;
  readonly failed: number;
}

/**
 * Fills `document` with the columns `c0` to `c<columns - 1>` and `rows` rows of a cell in each,
 * planned 99 rows at a time, within the type's edit limit a plan, and commits it.
 */
export function fillDataset(document: CrdtDocument, rows: number, columns: number): void {
  const named = Array.from({ length: columns }, (_, index) => [
    { operation: "set", root: "columns", key: `c${index}.name`, value: `Column ${index}` },
    { operation: "set", root: "columns", key: `c${index}.order`, value: index },
  ]).flat();
  applyContentEdits(document, DATASET, named);
  for (let start = 0; start < rows; start += 99) {
    const edits = Array.from({ length: Math.min(99, rows - start) }, (_, offset) => {
      const row = datasetRowId(start + offset, `r${start + offset}`);
      return [
        { operation: "set", root: "rows", key: row, value: {} },
        ...Array.from({ length: columns }, (_, column) => ({
          operation: "set",
          root: "cells",
          key: `${row}.c${column}`,
          value: `cell ${start + offset} ${column}`,
        })),
      ];
    }).flat();
    applyContentEdits(document, DATASET, edits);
  }
  document.commit("benchmark.dataset");
}

/**
 * The snapshot of a dataset of `rows` rows by `COLUMNS` columns.
 */
export function datasetSnapshot(rows: number): Uint8Array {
  joinContentType("tables", DATASET);
  const document = createContentDocument(DATASET, 1);
  fillDataset(document, rows, COLUMNS);
  return document.exportSnapshot();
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
 * Opens the snapshot `rounds` times; each round times the view's first 120 rows cold and warm,
 * and, on a second fresh open, the first edit of one cell.
 */
export async function run(rounds = 10, rows = 10_000): Promise<DatasetResult> {
  // Each round opens the snapshot afresh, as a content worker does when a board first shows it.
  const snapshot = datasetSnapshot(rows);
  const edits: number[] = [];
  const colds: number[] = [];
  const warms: number[] = [];
  let failed = 0;
  const request = { start: 0, count: 120, fields: ["c0", "c1", "c2", "c3", "c4", "c5"] };
  for (let round = -1; round < rounds; round++) {
    const viewing = CrdtDocument.create();
    viewing.import(snapshot);
    const engine = new ContentQueryEngine(viewing, DATASET);
    const cold = await timed(() => engine.answer(request));
    const warm = await timed(() => engine.answerNow(request));
    engine.dispose();
    const editing = CrdtDocument.create();
    editing.import(snapshot);
    const place = Math.floor(Math.random() * rows);
    const row = datasetRowId(place, `r${place}`);
    const edit = await timed(() => {
      applyContentEdits(editing, DATASET, [{
        operation: "set",
        root: "cells",
        key: `${row}.c7`,
        value: "edited",
      }]);
      editing.commit("benchmark.first-edit");
    });
    if (round < 0) continue;
    edits.push(edit.took);
    colds.push(cold.took);
    warms.push(warm.took);
    const whole = (answer: typeof cold.value | null) =>
      answer !== null && answer.ok && answer.rows.length === Math.min(120, rows);
    if (!whole(cold.value) || !whole(warm.value)) failed++;
  }
  const at = (values: number[], rank: number) =>
    roundToTenth(percentile([...values].sort((left, right) => left - right), rank));
  return {
    rows,
    cells: rows * COLUMNS,
    snapshotMb: roundToTenth(snapshot.byteLength / 1_048_576),
    firstEditP50Ms: at(edits, 50),
    firstEditP95Ms: at(edits, 95),
    viewColdP50Ms: at(colds, 50),
    viewColdP95Ms: at(colds, 95),
    viewWarmP95Ms: at(warms, 95),
    failed,
  };
}

/**
 * The budgets the run misses, and a view that did not fill.
 */
export function checkBudget(file: unknown, result: DatasetResult): string[] {
  const missed = missedBudgets(file, [
    { id: FIRST_EDIT_ID, value: result.firstEditP95Ms, unmeasured: "no first edit was measured" },
    { id: VIEW_COLD_ID, value: result.viewColdP95Ms, unmeasured: "no cold view was measured" },
    { id: VIEW_WARM_ID, value: result.viewWarmP95Ms, unmeasured: "no warm view was measured" },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${VIEW_COLD_ID}: ${result.failed} views did not fill`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "10");
  const result = await run(Number.isFinite(rounds) && rounds > 0 ? rounds : 10);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
