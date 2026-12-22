/**
 * @module
 * The note work-out benchmark (ADR-0158): `solve.note`, working out a 400 line note again on its
 * warm engine after each of a run of keystrokes, as a Solve worker does for the note being typed.
 * 400 lines is the most a note's card draws. Each keystroke changes the last sum, so the engine
 * sees a text it has not worked out. Held to 50 ms at the 95th percentile, the time a change has
 * to reach every client, since the note's results follow the change that asked for them. The first work-out, on a cold engine, is
 * reported but not held to the budget: it happens once a note, when its board opens.
 *
 * Run with `deno task benchmark:solve [rounds] [lines]`.
 */
import { evaluateNote, makeEngine } from "../packages/solve-engine/src/evaluate.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";

const BUDGET_ID = "solve.note";

/**
 * How long the measured note is, in lines: the most rows a note's card draws (`MAX_ROWS` in
 * `packages/app/src/blocks/note/noteRows.ts`).
 */
const LINES = 400;

/**
 * The keystrokes worked out before the measured ones, while the code warms.
 */
const WARM_ROUNDS = 5;

/**
 * One measured run.
 */
export interface SolveResult {
  readonly lines: number;
  readonly rounds: number;
  readonly coldMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
}

/**
 * A note of `lines` lines as people write them: in each group of four, a name defined, two sums
 * that use it in pounds, and a line of prose.
 */
export function noteOf(lines: number): string[] {
  // A count that is no whole number of lines (negative, fractional, not a number) is read as
  // the whole lines it holds, none for a negative one.
  return Array.from({ length: Math.max(0, Math.floor(lines)) }, (_, line) => {
    const defined = line - (line % 4);
    if (line % 4 === 0) return `item${defined} = ${line + 1} * 2 GBP`;
    if (line % 4 === 3) return `Book item ${defined} before Friday`;
    return `item${defined} + ${line} GBP`;
  });
}

/**
 * Milliseconds rounded to a tenth.
 */
function toTenths(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/**
 * The time of the first work-out on a cold engine, and of `rounds` keystrokes after it, each
 * changing the last sum of a note of `lines` lines and working the whole note out again.
 */
export function run(rounds = 30, lines = LINES): SolveResult {
  const note = noteOf(lines);
  const engine = makeEngine();
  const coldStart = performance.now();
  evaluateNote(engine, note.join("\n"));
  const coldMs = performance.now() - coldStart;
  // The last sum: the line before the last group's prose, or the last line of a short note.
  const typed = Math.max(0, lines - 2);
  const times: number[] = [];
  for (let round = 0; round < WARM_ROUNDS + rounds; round++) {
    note[typed] = `item${typed - (typed % 4)} + ${round} GBP`;
    const start = performance.now();
    evaluateNote(engine, note.join("\n"));
    if (round >= WARM_ROUNDS) times.push(performance.now() - start);
  }
  times.sort((left, right) => left - right);
  return {
    lines,
    rounds,
    coldMs: toTenths(coldMs),
    p50Ms: toTenths(percentile(times, 50)),
    p95Ms: toTenths(percentile(times, 95)),
  };
}

/**
 * Compares a run with its budget; returns a line when it is missed.
 */
export function checkBudget(file: unknown, result: SolveResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.p95Ms, unmeasured: "no work-out was measured" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const lines = Number(Deno.args[1] ?? `${LINES}`);
  const result = run(
    Number.isInteger(rounds) && rounds > 0 ? rounds : 30,
    Number.isInteger(lines) && lines > 0 ? lines : LINES,
  );
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
