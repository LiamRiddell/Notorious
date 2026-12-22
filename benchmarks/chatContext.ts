/**
 * @module
 * The chat context benchmark (agent chat step 5, section 11.2, ADR-0336): `chat.context.settle`, the
 * time to work out the composer's chips and the context a message carries when 10,000 blocks are
 * selected on a board of 10,000, 95th percentile, held to 2 ms. It runs `deriveContext`, the one
 * function the composer's chips and the See popover are made from, so what is measured is what runs
 * when the selection settles. The chip row's React tree is not part of it: the page draws it only
 * after the settle, once, and a pan or a zoom draws none of it.
 *
 * Run with `deno task benchmark:chat-context [rounds]`.
 */
import { BLOCK_KINDS } from "@notorious/protocol";
import { deriveContext } from "../packages/plugin-ai-agent/src/chatContext.ts";
import { INITIAL_CONTEXT } from "../packages/plugin-ai-agent/src/chatContextState.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";

const BUDGET_ID = "chat.context.settle";

/**
 * How many blocks the board holds, and how many of them are selected.
 */
const BLOCKS = 10_000;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 20;

/**
 * What one run reads.
 */
export interface ChatContextResult {
  readonly blocks: number;
  readonly selected: number;
  readonly rounds: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
}

/**
 * `value` to `places` decimal places.
 */
function rounded(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/**
 * Settles the context of a board with every block selected, `rounds` times.
 */
export function run(rounds = 200): ChatContextResult {
  const known = new Set<string>(BLOCK_KINDS);
  const blocks = Array.from({ length: BLOCKS }, (_, at) => ({
    id: `b${at}`,
    kind: at % 3 === 0 ? "note" : "sticky",
    x: (at % 100) * 300,
    y: Math.floor(at / 100) * 300,
    w: 260,
    h: 220,
  }));
  const selection = blocks.map((each) => each.id);
  const input = {
    vault: { id: "vault", name: "My vault" },
    board: {
      id: "01JB8Q0000000000000000BRD1",
      name: "Planning",
      blocks,
      selection,
      project: { id: "1@1", name: "Trips" },
    },
    boards: new Map([["01JB8Q0000000000000000BRD1", "Planning"]]),
  };
  const times: number[] = [];
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const started = performance.now();
    const derived = deriveContext(input, INITIAL_CONTEXT, known);
    const elapsed = performance.now() - started;
    // Read what was found, so the work is not left out as unused.
    if (round >= 0 && derived.send.ids.length === 100) times.push(elapsed);
  }
  const sorted = times.sort((left, right) => left - right);
  return {
    blocks: BLOCKS,
    selected: selection.length,
    rounds,
    p50Ms: rounded(percentile(sorted, 50), 3),
    p95Ms: rounded(percentile(sorted, 95), 3),
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: ChatContextResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.p95Ms, unmeasured: "no settle was measured" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "200");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 200);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
