/**
 * @module
 * The locking benchmark (#132, ADR-0071): `board.block.unlock_all` on a 10,000-block board where
 * every block is locked, run through the board actor as a person's command is, from the call to
 * the answer: the plan reads each block's lock, the server checks every edit against the stored
 * locks and the holds, the 10,000 lock edits are applied and committed as one change, with their
 * undo, and the writer is answered. Held to `board.unlock-all.10k-blocks`, 50 ms at the 95th
 * percentile, the time a change has to reach every client. Each round locks the whole board
 * again first, which is not counted.
 *
 * Run with `deno task benchmark:locking [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { generateBoard } from "@notorious/model";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import type { ServerMessage } from "@notorious/protocol";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const UNLOCK_ALL_BUDGET_ID = "board.unlock-all.10k-blocks";

/**
 * How many blocks the board holds, every one of them locked before each measured unlock.
 */
const BLOCKS = 10_000;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 2;

/**
 * One measured run.
 */
export interface LockingResult {
  readonly blocks: number;
  readonly rounds: number;
  readonly unlockAllP50Ms: number;
  readonly unlockAllP95Ms: number;
  /**
   * How many measured rounds were not answered done with a change: 0 when every unlock worked.
   */
  readonly failed: number;
}

/**
 * A person's connection to the actor that keeps the answers it is sent.
 */
function personClient(answers: ServerMessage[]): ActorClient {
  return {
    peer: { kind: "person", name: "Benchmark", session: "s1" },
    send: (message) => void answers.push(message),
  };
}

/**
 * The times of `rounds` unlocks of every block on a board of `blocks`, each after locking them all,
 * and how many rounds did not unlock.
 */
export function measureUnlockAll(
  rounds: number,
  blocks = BLOCKS,
): { readonly times: number[]; readonly failed: number } {
  const board = generateBoard({ blocks, seed: 13 });
  const ids = [...board.blocks().keys()];
  // A clock that never fires its timers: batches are not sent while the run is timed.
  const actor = new BoardActor("benchmark", board, {
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(personClient(answers), 0);
  const times: number[] = [];
  let failed = 0;
  let request = 1;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    actor.run("s1", request++, [{ command: "board.block.lock", input: { ids } }], null);
    answers.length = 0;
    const started = performance.now();
    actor.run("s1", request++, [{ command: "board.block.unlock_all", input: {} }], null);
    const took = performance.now() - started;
    const [answer] = answers;
    if (round < 0) continue;
    times.push(took);
    if (answer?.type !== "done" || answer.seq === null) failed++;
  }
  actor.close();
  return { times, failed };
}

/**
 * Runs the measurement `rounds` times.
 */
export function run(rounds = 30, blocks = BLOCKS): LockingResult {
  const measured = measureUnlockAll(rounds, blocks);
  const sorted = [...measured.times].sort((left, right) => left - right);
  return {
    blocks,
    rounds,
    unlockAllP50Ms: roundToTenth(percentile(sorted, 50)),
    unlockAllP95Ms: roundToTenth(percentile(sorted, 95)),
    failed: measured.failed,
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed, and one when an unlock failed.
 */
export function checkBudget(file: unknown, result: LockingResult): string[] {
  const missed = missedBudgets(file, [
    {
      id: UNLOCK_ALL_BUDGET_ID,
      value: result.unlockAllP95Ms,
      unmeasured: "no unlock was measured",
    },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${UNLOCK_ALL_BUDGET_ID}: ${result.failed} unlocks did not unlock the board`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 30);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
