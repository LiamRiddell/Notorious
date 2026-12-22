/**
 * @module
 * The find and replace benchmark (#1252): `board.text.replace` on a generated board of 10,000
 * blocks, run through the board actor as a person's command is, from the call to the answer.
 *
 * - The scan: the words are in no block, so the command reads every block's title and text,
 *   every connector's labels and plans no edit. This is the cost of looking at a whole board for
 *   exact words, which grows with the board and is held to `board.replace.scan.10k-blocks`.
 * - Replace all: the words are in about a quarter of the blocks, so the command plans and applies
 *   thousands of text edits with their undo as one change and answers the writer. It is held to
 *   `board.replace.all.10k-blocks`.
 *
 * Each is the 95th percentile of the rounds. The words found for the board as you type in the
 * find bar are the search index's, held to `search.query.100k.mid` by `deno task benchmark:search`
 * and not changed by this command. A scan of a board of 100,000 blocks, which no canvas budget
 * covers, can be timed with `deno task benchmark:replace 5 100000`.
 *
 * Run with `deno task benchmark:replace [rounds] [blocks]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { generateBoard } from "@notorious/model";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import type { ServerMessage } from "@notorious/protocol";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const SCAN_BUDGET_ID = "board.replace.scan.10k-blocks";
const REPLACE_BUDGET_ID = "board.replace.all.10k-blocks";

/**
 * How many blocks the board holds.
 */
const BLOCKS = 10_000;

/**
 * Words that sit in no block of a generated board, so the command scans and changes nothing.
 */
const ABSENT = "zzzzqq";

/**
 * Words that sit in about a quarter of a generated board's blocks.
 */
const PRESENT = "Ghibli";

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 1;

/**
 * One measured run.
 */
export interface ReplaceResult {
  readonly blocks: number;
  readonly rounds: number;
  readonly scanP50Ms: number;
  readonly scanP95Ms: number;
  readonly replaceP50Ms: number;
  readonly replaceP95Ms: number;
  /**
   * How many blocks the last measured replace changed.
   */
  readonly changed: number;
  /**
   * How many measured rounds were not answered done as they should be.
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
 * Runs `board.text.replace` for `find` and `replace` and answers how long it took and the
 * answer the writer got.
 */
function timedReplace(
  actor: BoardActor,
  answers: ServerMessage[],
  request: number,
  find: string,
  replace: string,
): { readonly took: number; readonly answer: ServerMessage | undefined } {
  answers.length = 0;
  const started = performance.now();
  actor.run("s1", request, [{ command: "board.text.replace", input: { find, replace } }], null);
  return { took: performance.now() - started, answer: answers[0] };
}

/**
 * Times `rounds` scans and `rounds` replaces on a board of `blocks`, and how many were not answered
 * done: a scan that changed something, or a replace that changed nothing.
 */
export function measureReplace(
  rounds: number,
  blocks = BLOCKS,
): {
  readonly scans: number[];
  readonly replaces: number[];
  readonly changed: number;
  readonly failed: number;
} {
  const board = generateBoard({ blocks, seed: 13 });
  // A clock that never fires its timers: batches are not sent while the run is timed.
  const actor = new BoardActor("benchmark", board, {
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(personClient(answers), 0);
  const scans: number[] = [];
  const replaces: number[] = [];
  let failed = 0;
  let changed = 0;
  let request = 1;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    // Look for words that are nowhere: the command reads the whole board and plans nothing.
    const scan = timedReplace(actor, answers, request++, ABSENT, "x");
    // Replace the words that are in a quarter of the blocks, then put them back for the next round.
    const forward = timedReplace(actor, answers, request++, PRESENT, "Tokyo");
    const done = forward.answer;
    timedReplace(actor, answers, request++, "Tokyo", PRESENT);
    if (round < 0) continue;
    scans.push(scan.took);
    replaces.push(forward.took);
    const worked = done?.type === "done" && done.seq !== null && done.replaced !== undefined &&
      done.replaced.items > 0;
    if (!worked || scan.answer?.type !== "done" || scan.answer.seq !== null) failed++;
    changed = done?.type === "done" ? done.replaced?.items ?? 0 : 0;
  }
  actor.close();
  return { scans, replaces, changed, failed };
}

/**
 * Runs the measurement `rounds` times.
 */
export function run(rounds = 10, blocks = BLOCKS): ReplaceResult {
  const measured = measureReplace(rounds, blocks);
  const scans = [...measured.scans].sort((left, right) => left - right);
  const replaces = [...measured.replaces].sort((left, right) => left - right);
  return {
    blocks,
    rounds,
    scanP50Ms: roundToTenth(percentile(scans, 50)),
    scanP95Ms: roundToTenth(percentile(scans, 95)),
    replaceP50Ms: roundToTenth(percentile(replaces, 50)),
    replaceP95Ms: roundToTenth(percentile(replaces, 95)),
    changed: measured.changed,
    failed: measured.failed,
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed, and one when a round did not
 * do what it should.
 */
export function checkBudget(file: unknown, result: ReplaceResult): string[] {
  const missed = missedBudgets(file, [
    { id: SCAN_BUDGET_ID, value: result.scanP95Ms, unmeasured: "no scan was measured" },
    { id: REPLACE_BUDGET_ID, value: result.replaceP95Ms, unmeasured: "no replace was measured" },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${REPLACE_BUDGET_ID}: ${result.failed} rounds did not scan or replace as asked`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "10");
  const blocks = Number(Deno.args[1] ?? String(BLOCKS));
  const result = run(
    Number.isFinite(rounds) && rounds > 0 ? rounds : 10,
    Number.isInteger(blocks) && blocks > 0 ? blocks : BLOCKS,
  );
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  // Only the 10,000-block run is held to the budgets; another size is for looking at.
  if (result.blocks === BLOCKS) reportMisses(checkBudget(await readBudgetsFile(), result));
}
