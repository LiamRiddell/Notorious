/**
 * @module
 * Strips scripts whose checker holds its thread and gets nothing from the processor (ADR-0723), in a
 * process of its own, for `checkerLimits.test.ts`: the stripper's deadline counts the whole
 * process's processor time, and `deno test --parallel` runs every test file in one process.
 *
 * It prints one line of JSON, a list of three: a script held for 2.6 s under the shipped limits,
 * one held for longer than a guard of 2.5 s, and the one behind that. Each has its answer and how
 * long it took on the clock.
 */
import { CheckerStripper, type StripAnswer } from "../../module.ts";

const STAND_IN = new URL("./heavyChecker.ts", import.meta.url);

/**
 * Strips `source` with `stripper`, and answers with how long that took on the clock.
 */
async function timed(
  stripper: CheckerStripper,
  source: string,
): Promise<{ answer: StripAnswer; passedMs: number }> {
  const started = performance.now();
  const answer = await stripper.strip(source, "");
  return { answer, passedMs: performance.now() - started };
}

const shipped = new CheckerStripper(STAND_IN);
await shipped.strip("warm", "");
const waited = await timed(shipped, "starved:2600");
shipped.close();

const guarded = new CheckerStripper(STAND_IN, 2_500);
await guarded.strip("warm", "");
const [hung, next] = await Promise.all([
  timed(guarded, "starved:3500"),
  timed(guarded, "return 1;"),
]);
guarded.close();

Deno.stdout.writeSync(new TextEncoder().encode(`${JSON.stringify([waited, hung, next])}\n`));
Deno.exit(0);
