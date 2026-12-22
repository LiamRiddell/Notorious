/**
 * @module
 * The pasting benchmark (#194, ADR-0096): spreadsheet cells pasted as stickies with
 * `board.clipboard.paste` on a 1,000-block board followed by 15 more writers, run through the
 * board actor as a person's paste is, from the call to the answer: the plan lays out the grid,
 * the server checks the adds, applies and commits them as one change with their undo, and the
 * writer is answered. A workshop's paste, 500 cells (20 rows by 25 columns), is held to
 * `board.clipboard-paste.500-cells`, 50 ms at the 95th percentile, the time a change has to reach
 * every client. The reference whiteboard's limit, 5,000 cells, is held to
 * `board.clipboard-paste.5000-cells`, the bound the CRDT allows: writing a block with its text
 * costs 30 to 90 µs in Loro, so 5,000 cannot fit 50 ms whatever the board does around it (#654,
 * ADR-0112). Each round runs on a fresh board, which is not counted.
 *
 * Run with `deno task benchmark:pasting [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { generateBoard } from "@notorious/model";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import type { ServerMessage } from "@notorious/protocol";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const PASTE_BUDGET_ID = "board.clipboard-paste.500-cells";
const LARGE_PASTE_BUDGET_ID = "board.clipboard-paste.5000-cells";

/**
 * The writers following the board besides the one pasting.
 */
const WRITERS = 15;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 2;

/**
 * One measured run.
 */
export interface PastingResult {
  readonly rounds: number;
  readonly paste500P50Ms: number;
  readonly paste500P95Ms: number;
  /**
   * The reference whiteboard's limit, held to the bound the CRDT allows (#654, ADR-0112).
   */
  readonly paste5000P95Ms: number;
  /**
   * How many measured rounds did not add every sticky: 0 when every paste worked.
   */
  readonly failed: number;
}

/**
 * A connection to the actor that keeps the answers it is sent.
 */
function client(session: string, answers: ServerMessage[]): ActorClient {
  return {
    peer: { kind: "person", name: `Writer ${session}`, session },
    send: (message) => void answers.push(message),
  };
}

/**
 * The time of one paste of `rows` by `columns` cells on a fresh board with 16 writers, and
 * whether it added every sticky.
 */
function pasteOnce(rows: number, columns: number): { readonly took: number; readonly ok: boolean } {
  const board = generateBoard({ blocks: 1_000, seed: 21 });
  // A clock that never fires its timers: batches are not sent while the run is timed.
  const actor = new BoardActor("benchmark", board, {
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(client("s0", answers), 0);
  for (let writer = 1; writer <= WRITERS; writer++) actor.subscribe(client(`s${writer}`, []), 0);
  const table = Array.from(
    { length: rows },
    (_, row) => Array.from({ length: columns }, (_, column) => `Idea ${row}:${column}`),
  );
  const call = { command: "board.clipboard.paste", input: { table, at: { x: 90_000, y: 90_000 } } };
  answers.length = 0;
  const started = performance.now();
  actor.run("s0", 1, [call], null);
  const took = performance.now() - started;
  const answer = answers.find((message) => message.type === "done" || message.type === "refused");
  actor.close();
  return { took, ok: answer?.type === "done" && answer.created?.length === rows * columns };
}

/**
 * The times of `rounds` pastes of `rows` by `columns` cells, and how many did not add every
 * sticky.
 */
export function measurePaste(
  rounds: number,
  rows: number,
  columns: number,
): { readonly times: number[]; readonly failed: number } {
  const times: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const { took, ok } = pasteOnce(rows, columns);
    if (round < 0) continue;
    times.push(took);
    if (!ok) failed++;
  }
  return { times, failed };
}

/**
 * Runs the measurement `rounds` times for 500 cells, and a few times for 5,000.
 */
export function run(rounds = 20, large = true): PastingResult {
  const small = measurePaste(rounds, 20, 25);
  const big = large ? measurePaste(5, 50, 100) : { times: [Number.NaN], failed: 0 };
  const sorted = [...small.times].sort((left, right) => left - right);
  return {
    rounds,
    paste500P50Ms: roundToTenth(percentile(sorted, 50)),
    paste500P95Ms: roundToTenth(percentile(sorted, 95)),
    paste5000P95Ms: roundToTenth(
      percentile([...big.times].sort((left, right) => left - right), 95),
    ),
    failed: small.failed + big.failed,
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed, and one when a paste failed.
 */
export function checkBudget(file: unknown, result: PastingResult): string[] {
  const missed = missedBudgets(file, [
    { id: PASTE_BUDGET_ID, value: result.paste500P95Ms, unmeasured: "no paste was measured" },
    {
      id: LARGE_PASTE_BUDGET_ID,
      value: result.paste5000P95Ms,
      unmeasured: "no large paste was measured",
    },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${PASTE_BUDGET_ID}: ${result.failed} pastes did not add every sticky`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "20");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 20);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
