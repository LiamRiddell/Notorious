/**
 * @module
 * The relationship benchmark (#1270, #1274): the relationship index of the measurement's synthetic
 * boards (tools/relationshipBoards.ts), kept as the board changes and read as agents read it.
 *
 * - `relationships.edit.10k`: on a 10,000-block board whose index is made, one edit (a block
 *   moved, retitled, put in a frame, a connector drawn or removed) committed, then the index
 *   brought up to date from the CRDT's diff, as the board actor does with each batch. Held to
 *   1 ms at the 95th percentile.
 * - `relationships.read.10k`: `board.block.read` of five blocks on the 10,000-block board through
 *   the board actor, with the relationships section of them and everything one connector away.
 *   Held to 10 ms at the 95th percentile.
 * - `relationships.graph.1k`: `board.graph.read` of the whole 1,000-block board through the board
 *   actor at its default budget, folding included. Held to `mcp.read.p95`'s 10 ms.
 *
 * Run with `deno task benchmark:relationships [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { blockReadRelationships, graphQuery } from "@notorious/commands";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import { type Board, RelationshipKeeper } from "@notorious/model";
import type { RelationshipQuery, ServerMessage } from "@notorious/protocol";
import { generateRelationshipBoard } from "../tools/relationshipBoards.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const EDIT_BUDGET_ID = "relationships.edit.10k";
const READ_BUDGET_ID = "relationships.read.10k";
const GRAPH_BUDGET_ID = "relationships.graph.1k";

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 5;

/**
 * One measured run.
 */
export interface RelationshipsResult {
  readonly blocks: number;
  readonly rounds: number;
  readonly editP95Ms: number;
  readonly readP95Ms: number;
  readonly graphP95Ms: number;
  /**
   * How many reads answered no relationships: 0 when every one did.
   */
  readonly failed: number;
}

/**
 * Makes one edit of the kind `round` picks on `board`, from the blocks and connectors it holds.
 */
function editOnce(board: Board, ids: readonly string[], round: number): void {
  const id = ids[(round * 7919) % ids.length] ?? "";
  const other = ids[(round * 104_729) % ids.length] ?? "";
  const kind = round % 4;
  if (kind === 0) board.moveBlock(id, round, round);
  else if (kind === 1) board.setTitle(id, `Edited ${round}`);
  else if (kind === 2) board.addConnector(`bench${round}`, id, other);
  else board.removeConnector(`bench${round - 1}`);
  board.commit(`edit ${round}`);
}

/**
 * The times of `rounds` index updates, each after one edit, on a board of `blocks`.
 */
export function measureEdits(rounds: number, blocks = 10_000): number[] {
  const { board, reply } = generateRelationshipBoard(blocks);
  const keeper = new RelationshipKeeper(reply.board, board);
  keeper.index();
  const ids = board.blockIds();
  const times: number[] = [];
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    editOnce(board, ids, round + WARM_ROUNDS);
    const started = performance.now();
    keeper.changed();
    const took = performance.now() - started;
    if (round >= 0) times.push(took);
  }
  return times;
}

/**
 * An agent's connection to the actor that keeps the answers it is sent.
 */
function agentClient(answers: ServerMessage[]): ActorClient {
  return {
    peer: { kind: "agent", name: "Benchmark", session: "s1" },
    send: (message) => void answers.push(message),
  };
}

/**
 * The times of `rounds` reads through the actor on a board of `blocks`, each naming the blocks
 * `pick` chooses for its round and asking `query` of them, and how many answered no
 * relationships.
 */
export function measureReads(
  rounds: number,
  blocks: number,
  pick: (ids: readonly string[], round: number) => string[] | null,
  query: (focus: string[] | null) => RelationshipQuery,
): { readonly times: number[]; readonly failed: number } {
  const { board, reply } = generateRelationshipBoard(blocks);
  // A clock that never fires its timers: nothing is saved while the run is timed.
  const actor = new BoardActor(reply.board, board, {
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(agentClient(answers), 0);
  const ids = board.blockIds();
  const times: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const focus = pick(ids, round + WARM_ROUNDS);
    answers.length = 0;
    const started = performance.now();
    actor.read("s1", round + 100, focus ?? [], false, false, query(focus));
    const took = performance.now() - started;
    if (round < 0) continue;
    times.push(took);
    const answer = answers[0];
    if (answer?.type !== "blocks" || answer.relationships === undefined) failed++;
  }
  actor.close();
  return { times, failed };
}

/**
 * The 95th percentile of `times`, to a tenth of a millisecond.
 */
function p95(times: readonly number[]): number {
  return roundToTenth(percentile([...times].sort((left, right) => left - right), 95));
}

/**
 * Runs every measurement `rounds` times, on boards of `blocks` and `graphBlocks`.
 */
export function run(rounds = 100, blocks = 10_000, graphBlocks = 1_000): RelationshipsResult {
  const edits = measureEdits(rounds, blocks);
  const five = (ids: readonly string[], round: number) =>
    [0, 1, 2, 3, 4].map((step) => ids[(round * 31 + step * 997) % ids.length] ?? "");
  const reads = measureReads(rounds, blocks, five, (focus) => blockReadRelationships(focus));
  const graphs = measureReads(rounds, graphBlocks, () => null, () => graphQuery({}));
  return {
    blocks,
    rounds,
    editP95Ms: p95(edits),
    readP95Ms: p95(reads.times),
    graphP95Ms: p95(graphs.times),
    failed: reads.failed + graphs.failed,
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed, and one when a read failed.
 */
export function checkBudget(file: unknown, result: RelationshipsResult): string[] {
  const missed = missedBudgets(file, [
    { id: EDIT_BUDGET_ID, value: result.editP95Ms, unmeasured: "no index update was measured" },
    { id: READ_BUDGET_ID, value: result.readP95Ms, unmeasured: "no block read was measured" },
    { id: GRAPH_BUDGET_ID, value: result.graphP95Ms, unmeasured: "no graph read was measured" },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${READ_BUDGET_ID}: ${result.failed} reads answered no relationships`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "100");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 100);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
