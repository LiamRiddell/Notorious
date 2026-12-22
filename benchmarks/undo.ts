/**
 * @module
 * The undo benchmark (#653, ADR-0112): one change that added stickies with `board.block.add` on a
 * 1,000-block board followed by 15 more writers, then undone through the board actor as a person's
 * Ctrl+Z is, from the call to the answer: the actor checks the undo can still apply, reads each
 * added block back for the redo, removes them and commits one change. A workshop's paste, 500
 * blocks, is held to `board.undo.500-blocks`, 50 ms at the 95th percentile, the time a change has
 * to reach every client. The reference whiteboard's paste limit, 5,000 blocks, is held to
 * `board.undo.5000-blocks`, the bound the CRDT allows: reading each block back costs about 15 µs in
 * Loro, decoding its text, so 5,000 cannot fit 50 ms (ADR-0112). Each round runs on a fresh board,
 * which is not counted, and the redo after each undo is checked to put every block back.
 *
 * Run with `deno task benchmark:undo [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { generateBoard } from "@notorious/model";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import type { ServerMessage } from "@notorious/protocol";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const SMALL_BUDGET_ID = "board.undo.500-blocks";
const LARGE_BUDGET_ID = "board.undo.5000-blocks";

/**
 * The writers following the board besides the one undoing.
 */
const WRITERS = 15;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 2;

/**
 * One measured run.
 */
export interface UndoResult {
  readonly rounds: number;
  readonly undo500P50Ms: number;
  readonly undo500P95Ms: number;
  readonly undo5000P95Ms: number;
  /**
   * How many measured rounds did not take every block away, or whose redo did not put every
   * block back: 0 when every undo worked.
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
 * `count` stickies to add as one change, each with its own text, in a row far from the board.
 */
function stickies(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    command: "board.block.add",
    input: {
      block: {
        id: `01JB8QUND0${String(index).padStart(16, "0")}`,
        kind: "sticky",
        x: 90_000 + (index % 100) * 220,
        y: 90_000 + Math.floor(index / 100) * 220,
        w: 200,
        h: 200,
        text: `Idea ${index}`,
      },
    },
  }));
}

/**
 * The time of one undo of a change that added `count` stickies on a fresh board with 16
 * writers, and whether the undo took them away and its redo put them back.
 */
function undoOnce(count: number): { readonly took: number; readonly ok: boolean } {
  const board = generateBoard({ blocks: 1_000, seed: 21 });
  // A clock that never fires its timers: batches are not sent while the run is timed.
  const actor = new BoardActor("benchmark", board, {
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(client("s0", answers), 0);
  for (let writer = 1; writer <= WRITERS; writer++) actor.subscribe(client(`s${writer}`, []), 0);
  actor.run("s0", 1, stickies(count), null);
  const before = board.blocks().size;
  answers.length = 0;
  const started = performance.now();
  actor.history("s0", 2, "undo");
  const took = performance.now() - started;
  const undone = answers.some((message) => message.type === "done") &&
    board.blocks().size === before - count;
  actor.history("s0", 3, "redo");
  const redone = board.blocks().size === before;
  actor.close();
  return { took, ok: undone && redone };
}

/**
 * The times of `rounds` undos of changes adding `count` stickies, and how many failed.
 */
export function measureUndo(
  rounds: number,
  count: number,
): { readonly times: number[]; readonly failed: number } {
  const times: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const { took, ok } = undoOnce(count);
    if (round < 0) continue;
    times.push(took);
    if (!ok) failed++;
  }
  return { times, failed };
}

/**
 * Runs the measurement `rounds` times for 500 blocks, and a few times for 5,000.
 */
export function run(rounds = 20, large = true): UndoResult {
  const small = measureUndo(rounds, 500);
  const big = large ? measureUndo(5, 5_000) : { times: [Number.NaN], failed: 0 };
  const sorted = [...small.times].sort((left, right) => left - right);
  return {
    rounds,
    undo500P50Ms: roundToTenth(percentile(sorted, 50)),
    undo500P95Ms: roundToTenth(percentile(sorted, 95)),
    undo5000P95Ms: roundToTenth(
      percentile([...big.times].sort((left, right) => left - right), 95),
    ),
    failed: small.failed + big.failed,
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed, and one when an undo failed.
 */
export function checkBudget(file: unknown, result: UndoResult): string[] {
  const missed = missedBudgets(file, [
    { id: SMALL_BUDGET_ID, value: result.undo500P95Ms, unmeasured: "no undo was measured" },
    { id: LARGE_BUDGET_ID, value: result.undo5000P95Ms, unmeasured: "no large undo was measured" },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${SMALL_BUDGET_ID}: ${result.failed} undos did not undo and redo every block`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "20");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 20);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
