/**
 * @module
 * The sticky text fit benchmark (#106, ADR-0085): `canvas.sticky-fit`, fitting a sticky's
 * 3,000 characters after each of a run of keystrokes, each a text the fit has not seen, so none
 * is answered from its cache. Held to 2 ms at the 95th percentile, an eighth of the 16 ms
 * keystroke budget, since the page and the canvas both fit on a keystroke. The first fits, the
 * code not yet warm, are run first and not counted.
 *
 * Run with `deno task benchmark:text-fit [rounds]`.
 */
import { averageWidth, fitText } from "../packages/canvas/src/textFit.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";

const BUDGET_ID = "canvas.sticky-fit";

/**
 * How long the text is, and the room inside a default sticky.
 */
const CHARACTERS = 3_000;
const ROOM = Object.freeze({ w: 196, h: 176 });

/**
 * The fits run before the measured ones.
 */
const WARM_ROUNDS = 20;

/**
 * One measured run.
 */
export interface TextFitResult {
  readonly characters: number;
  readonly rounds: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
}

/**
 * Milliseconds rounded to a thousandth, since a fit takes far less than one.
 */
function toThousandths(ms: number): number {
  return Math.round(ms * 1_000) / 1_000;
}

/**
 * The times of `rounds` fits of a text of `characters`, one character changed before each.
 */
export function run(rounds = 200, characters = CHARACTERS): TextFitResult {
  const words = "plan the launch with the team and check the numbers again ";
  let text = words.repeat(Math.ceil(characters / words.length)).slice(0, characters);
  const style = { leading: 1.4, titleEnd: 0 };
  const times: number[] = [];
  for (let round = 0; round < WARM_ROUNDS + rounds; round++) {
    text = `${text.slice(0, -1)}${String.fromCharCode(97 + (round % 26))}${round}`
      .slice(-characters);
    const start = performance.now();
    fitText(text, ROOM, style, averageWidth);
    if (round >= WARM_ROUNDS) times.push(performance.now() - start);
  }
  times.sort((left, right) => left - right);
  return {
    characters,
    rounds,
    p50Ms: toThousandths(percentile(times, 50)),
    p95Ms: toThousandths(percentile(times, 95)),
  };
}

/**
 * Compares a run with its budget; returns a line when it is missed.
 */
export function checkBudget(file: unknown, result: TextFitResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.p95Ms, unmeasured: "no fit was measured" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "200");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 200);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
