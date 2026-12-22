/**
 * @module
 * Code Mode's budgets (ADR-0413), measured and held to `benchmarks/budgets.json`: the tokens of the
 * preamble every session loads, for a key that reaches everything with every plugin on, counted at
 * 3.6 characters a token as the design spike counted them. Run with `deno task benchmark:code-mode`;
 * it exits failed when a budget is missed. With the isolate (#1766) it also measures an isolate's
 * cold start, a run's start from a ready spare, the memory a live isolate holds, a binding call's
 * cost and the 50-sticky grid end to end (codeModeIsolate.ts), alone and at normal priority.
 */
import { ApiCatalog, ChildSemanticChecker } from "@notorious/mcp-code-mode";
import { shippedAgentCommands } from "../tools/codeModeReference.ts";
import { printLine } from "../tools/terminal.ts";
import { type IsolateMeasurements, measureIsolate } from "./codeModeIsolate.ts";
import { type Measurement, missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";

/**
 * About how many characters make one token, for prose, JSON Schema and declarations.
 */
export const CHARACTERS_PER_TOKEN = 3.6;

/**
 * The preamble's size, in characters and in tokens, for the shipped commands.
 */
export function measurePreamble(): { readonly characters: number; readonly tokens: number } {
  const characters = new ApiCatalog(shippedAgentCommands()).preamble().length;
  return { characters, tokens: Math.round(characters / CHARACTERS_PER_TOKEN) };
}

/**
 * A warm type check of a 200-line script against the shipped declarations, in the checker child
 * process (ADR-0626), `samples` times, at the 95th percentile: what an agent waits for before a run
 * starts.
 */
export async function measureCheck(samples: number): Promise<number> {
  const declarations = new ApiCatalog(shippedAgentCommands()).declarations();
  const checker = new ChildSemanticChecker();
  try {
    const times: number[] = [];
    for (let index = 0; index <= samples; index += 1) {
      const lines = Array.from(
        { length: 200 },
        (_unused, line) =>
          `await notorious.board("01JD3Z8Q4M5N6P7R8S9T0V1W2X").block.move({ id: "b${line}", x: ${index}, y: ${line} });`,
      );
      const started = performance.now();
      await checker.check(lines.join("\n"), declarations);
      // The first check loads the library and the declarations; the rest are what a run waits for.
      if (index > 0) times.push(performance.now() - started);
    }
    times.sort((left, right) => left - right);
    return times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)] ?? Number.NaN;
  } finally {
    checker.close();
  }
}

/**
 * The measurements held to their budgets.
 */
export function codeModeMeasurements(
  isolate?: IsolateMeasurements,
  checkMs?: number,
): Measurement[] {
  const preamble: Measurement = {
    id: "code-mode.preamble.tokens",
    value: measurePreamble().tokens,
  };
  if (isolate === undefined) return [preamble];
  return [
    preamble,
    { id: "code-mode.isolate.start", value: isolate.coldStartP95Ms },
    { id: "code-mode.isolate.ready", value: isolate.readyP95Ms },
    { id: "code-mode.run.grid50", value: isolate.grid50MedianMs },
    { id: "code-mode.check", value: checkMs ?? Number.NaN },
  ];
}

if (import.meta.main) {
  const { characters, tokens } = measurePreamble();
  printLine(`Code Mode preamble: ${characters} characters, about ${tokens} tokens`);
  const isolate = await measureIsolate(20);
  printLine(JSON.stringify(isolate, null, 2));
  const checkMs = await measureCheck(20);
  printLine(
    `Code Mode type check, 200 lines, warm: ${checkMs.toFixed(1)} ms at the 95th percentile`,
  );
  reportMisses(missedBudgets(await readBudgetsFile(), codeModeMeasurements(isolate, checkMs)));
}
