/**
 * @module
 * The schema migration benchmark (#1149, ADR-0303). Two measurements on a 10,000-block board, each
 * through `migrateBoard`, the call every replica makes when it opens a board:
 *
 * - `board.migrate.10k-blocks`: a step that changes every block (renames a key, adds a default,
 *   converts a value) and declares the shape of each block before and after, so the run includes
 *   the dry run on a copy and the shape checks. This is the heaviest step a developer can write
 *   with the helper API; a slower one is a sign to batch the change or to leave old data to the
 *   readers.
 * - `board.migrate.noop-chain.10k-blocks`: twenty-five steps that write only the new number, as
 *   most steps have, on the same board. It must not depend on the board's size.
 *
 * Run with `deno task benchmark:migrations [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import {
  Board,
  BOARD_SCHEMA,
  defineStep,
  generateBoard,
  migrateBoard,
  type Migration,
} from "@notorious/model";
import { fieldsOf, number, optional, text } from "@notorious/validation";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const DATA_BUDGET_ID = "board.migrate.10k-blocks";
const NOOP_BUDGET_ID = "board.migrate.noop-chain.10k-blocks";

/**
 * How many blocks the board holds, and how many steps the quiet chain has.
 */
const BLOCKS = 10_000;
const NOOP_STEPS = 25;

/**
 * One measured run.
 */
export interface MigrationResult {
  readonly blocks: number;
  readonly rounds: number;
  readonly dataP50Ms: number;
  readonly dataP95Ms: number;
  readonly noopP95Ms: number;
}

/**
 * The step that changes every block: `w` is rounded, a `priority` is added, and the shapes are
 * checked before and after.
 */
function dataStep(from: number): Migration {
  const before = fieldsOf({ kind: text({ max: 64, min: 1 }) });
  const after = fieldsOf({ priority: optional(number({ min: 0, max: 9, whole: true })) });
  return defineStep({
    id: `board${String(from + 1).padStart(3, "0")}Benchmark`,
    from,
    to: from + 1,
    describe: "round widths and add a priority to every block",
    why: "a benchmark step",
    shapes: { blocks: { before, after } },
    migrate: (view) => {
      for (const block of view.items("blocks")) {
        block.setDefault("priority", 0);
        block.convert("w", (width) => typeof width === "number" ? Math.round(width) : undefined);
        block.rename("legacyHue", "color");
      }
    },
  });
}

/**
 * A chain of steps from the current schema that write only the number.
 */
function quietChain(count: number): Migration[] {
  return Array.from({ length: count }, (_, at) => ({
    from: BOARD_SCHEMA + at,
    describe: "writes only the number",
    apply: () => {},
    noop: true,
  }));
}

/**
 * The milliseconds `migrateBoard` takes on a fresh board of `blocks`, once per round.
 */
export function measure(steps: readonly Migration[], rounds: number, blocks: number): number[] {
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const board: Board = generateBoard({ blocks, seed: 17 + round });
    const started = performance.now();
    migrateBoard(board.document, steps, BOARD_SCHEMA + steps.length);
    times.push(performance.now() - started);
  }
  return times.sort((left, right) => left - right);
}

/**
 * Runs both measurements.
 */
export function run(rounds = 9, blocks = BLOCKS): MigrationResult {
  const data = measure([dataStep(BOARD_SCHEMA)], rounds, blocks);
  const noop = measure(quietChain(NOOP_STEPS), rounds, blocks);
  return {
    blocks,
    rounds,
    dataP50Ms: roundToTenth(percentile(data, 50)),
    dataP95Ms: roundToTenth(percentile(data, 95)),
    noopP95Ms: roundToTenth(percentile(noop, 95)),
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: MigrationResult): string[] {
  return missedBudgets(file, [
    { id: DATA_BUDGET_ID, value: result.dataP95Ms, unmeasured: "no migration was measured" },
    { id: NOOP_BUDGET_ID, value: result.noopP95Ms, unmeasured: "no quiet chain was measured" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "9");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 9);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
