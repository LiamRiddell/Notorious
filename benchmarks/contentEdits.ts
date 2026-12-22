/**
 * @module
 * The content edit benchmark (#1662, ADR-0406 §3): the hot path of a plugin's content, measured
 * through the content actor on a content document of 10,000 cells and a 2,000-character text.
 * A keystroke is one plan answering one text change: the actor reads the document's data version,
 * checks the owner and the floor, makes the plan's view, checks the edit, works out its inverse,
 * applies it and commits. It is held to `content.plan.keystroke`, 16 ms at the 95th percentile,
 * the keystroke budget. A paste of 100 cells is measured beside it, and reading the version alone.
 *
 * Run with `deno task benchmark:content-edits [rounds]`.
 */
import { ContentActor } from "@notorious/collaboration-server";
import {
  applyContentEdits,
  type ContentTypePart,
  contentVersion,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { text } from "@notorious/validation";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const BUDGET_ID = "content.plan.keystroke";
const STEP_BUDGET_ID = "content.step.longest-slice";

/**
 * The cells the document holds before a round.
 */
const CELLS = 10_000;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 50;

/**
 * The benchmark's content type: a text and a map of cells.
 */
const SHEET: ContentTypePart = {
  type: "benchmarkSheet",
  roots: {
    body: { kind: "text", maxLength: 1_000_000 },
    cells: { kind: "map", value: text({ max: 200 }), maxKeys: 1_000_000 },
  },
  limits: { maxEdits: 1_000, maxValueLength: 1_000 },
  create: () => [{ operation: "text", root: "body", changes: [{ insert: "x".repeat(2_000) }] }],
  summary: (document) => document.text("body").slice(0, 20),
  searchText: (document) => document.text("body"),
  writers: { markdown: (document) => document.text("body") },
  steps: [],
};

/**
 * One measured run.
 */
export interface ContentResult {
  readonly rounds: number;
  readonly keystrokeP50Ms: number;
  readonly keystrokeP95Ms: number;
  readonly paste100P95Ms: number;
  readonly versionP95Ms: number;
  /**
   * How many measured plans were refused: 0 when every plan applied.
   */
  readonly failed: number;
}

/**
 * A fresh actor over a document of `CELLS` cells.
 */
function freshActor(): ContentActor {
  const document = createContentDocument(SHEET, 1);
  for (let start = 0; start < CELLS; start += 1_000) {
    const edits = Array.from({ length: 1_000 }, (_, index) => ({
      operation: "set",
      root: "cells",
      key: `r${start + index}.c1`,
      value: `value ${start + index}`,
    }));
    applyContentEdits(document, SHEET, edits);
  }
  document.commit("benchmark.cells");
  return new ContentActor(document, SHEET.type, { installed: 1, floor: () => 0 });
}

/**
 * The time `run` took, in milliseconds.
 */
function timed(run: () => boolean): { readonly took: number; readonly ok: boolean } {
  const started = performance.now();
  const ok = run();
  return { took: performance.now() - started, ok };
}

/**
 * Measures `rounds` keystrokes, pastes and version reads on one actor.
 */
export function run(rounds = 200): ContentResult {
  // The warm rounds run first and are not counted; each counted round times a keystroke, a
  // paste and a version read on the same actor.
  joinContentType("tables", SHEET);
  const actor = freshActor();
  const writer = { id: "person", agent: false };
  const keys: number[] = [];
  const pastes: number[] = [];
  const versions: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const key = timed(() =>
      actor.plan("tables", writer, () => [
        { operation: "text", root: "body", changes: [{ retain: 1_000 }, { insert: "k" }] },
      ]).ok
    );
    const paste = timed(() =>
      actor.plan("tables", writer, () =>
        Array.from({ length: 100 }, (_, index) => ({
          operation: "set",
          root: "cells",
          key: `r${index}.c2`,
          value: `round ${round}`,
        }))).ok
    );
    const version = timed(() => contentVersion(actor.document) === 1);
    if (round < 0) continue;
    keys.push(key.took);
    pastes.push(paste.took);
    versions.push(version.took);
    if (!key.ok || !paste.ok || !version.ok) failed++;
  }
  const at = (values: number[], rank: number) =>
    roundToTenth(percentile([...values].sort((left, right) => left - right), rank));
  return {
    rounds,
    keystrokeP50Ms: at(keys, 50),
    keystrokeP95Ms: at(keys, 95),
    paste100P95Ms: at(pastes, 95),
    versionP95Ms: at(versions, 95),
    failed,
  };
}

/**
 * The budgets the run misses, and a refused plan.
 */
export function checkBudget(file: unknown, result: ContentResult): string[] {
  const missed = missedBudgets(file, [
    { id: BUDGET_ID, value: result.keystrokeP95Ms, unmeasured: "no keystroke was measured" },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${BUDGET_ID}: ${result.failed} plans were refused`];
}

/**
 * One background step measured: its whole time, how many slices it took, the plan (the fork and
 * the plugin's own read of the document, one call), the longest slice of writes between two
 * yields, and the document taking the step in (one import).
 */
export interface StepResult {
  readonly stepTotalMs: number;
  readonly slices: number;
  readonly planMs: number;
  readonly longestSliceMs: number;
  readonly takeInMs: number;
  readonly failed: number;
}

/**
 * The benchmark's type at version 2: a step that rewrites every cell into a second column.
 */
const SHEET_TWO: ContentTypePart = {
  ...SHEET,
  type: "benchmarkSheetTwo",
  roots: { ...SHEET.roots, cells2: { kind: "map", value: text({ max: 200 }), maxKeys: 1_000_000 } },
  steps: [{
    from: 1,
    describe: "rewrites every cell into cells2",
    migrate: (document) =>
      document.page("cells", 0, document.size("cells")).map((entry) => ({
        operation: "set" as const,
        root: "cells2",
        key: entry.key,
        value: String(entry.value),
      })),
  }],
};

/**
 * Measures the step that rewrites a 10,000-cell column in the background, in the board worker:
 * the first stretch is the plan (the fork and the plugin's one read of the document), each later
 * one a slice of writes, which `content.step.longest-slice` bounds, and the last the document
 * taking the step in.
 */
export async function measureStep(): Promise<StepResult> {
  // Each yield closes a stretch: the first is the plan, the rest the slices of writes, and what
  // runs after the last yield is the document taking the step in.
  joinContentType("tables", SHEET_TWO);
  const document = freshActor().document;
  const stretches: number[] = [];
  let last = performance.now();
  const clock = {
    now: () => performance.now(),
    pause: async () => {
      stretches.push(performance.now() - last);
      await new Promise((resolve) => setTimeout(resolve, 0));
      last = performance.now();
    },
  };
  const actor = new ContentActor(document, SHEET_TWO.type, { installed: 2, clock });
  const started = performance.now();
  last = started;
  const step = await actor.migrate();
  const takeIn = performance.now() - last;
  const writes = stretches.slice(1);
  return {
    stepTotalMs: roundToTenth(performance.now() - started),
    slices: step.slices,
    planMs: roundToTenth(stretches[0] ?? Number.NaN),
    longestSliceMs: roundToTenth(writes.length === 0 ? Number.NaN : Math.max(...writes)),
    takeInMs: roundToTenth(takeIn),
    failed: step.error === null && step.version === 2 ? 0 : 1,
  };
}

/**
 * The step's budget the run misses, and a step that did not finish.
 */
export function checkStepBudget(file: unknown, result: StepResult): string[] {
  const missed = missedBudgets(file, [
    { id: STEP_BUDGET_ID, value: result.longestSliceMs, unmeasured: "no step was measured" },
  ]);
  return result.failed === 0 ? missed : [...missed, `${STEP_BUDGET_ID}: the step did not finish`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "200");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 200);
  const step = await measureStep();
  printTable([result]);
  printTable([step]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result, ...step }));
  const file = await readBudgetsFile();
  reportMisses([...checkBudget(file, result), ...checkStepBudget(file, step)]);
}
