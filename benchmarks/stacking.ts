/**
 * @module
 * The stacking benchmark (#187, ADR-0070). Two measurements on a 10,000-block board:
 *
 * - `board.arrange.200-of-10k`: bringing 200 blocks to the front as the board actor does it, the
 *   arrange planned against the board's index and its 200 key edits applied and committed as one
 *   change. Held to one frame, 16 ms. The first arranges, which build the index once (about
 *   70 ms on this board, the code not yet warm), are run first and not counted.
 * - `canvas.restack.10k-blocks`: the canvas's index taking one block's new key, as a change from
 *   the core would, and every block's stacking number read again, as a frame that draws the whole
 *   board does. Held to one frame, 16 ms, and it must rank only that block: a whole layer ranked
 *   afresh fails the run, since that is the re-sort of every block the canvas never does per change.
 *
 * Run with `deno task benchmark:stacking [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { Board, generateBoard, keysBetween } from "@notorious/model";
import { applyOperations } from "@notorious/collaboration-server";
import { createRegistry, UNKNOWN_PLACE } from "@notorious/commands";
import { SpatialIndex } from "../packages/canvas/src/spatialIndex.ts";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { NotFoundError } from "@notorious/validation/errors";

const ARRANGE_BUDGET_ID = "board.arrange.200-of-10k";
const RESTACK_BUDGET_ID = "canvas.restack.10k-blocks";

/**
 * How many blocks the board holds, and how many one arrange brings to the front.
 */
const BLOCKS = 10_000;
const ARRANGED = 200;

/**
 * The arranges run before the measured ones.
 */
const WARM_ROUNDS = 3;

/**
 * Who arranges: the board names a writer on every change.
 */
const WRITER = Object.freeze({ kind: "person", name: "Benchmark" } as const);

/**
 * One measured run.
 */
export interface StackingResult {
  readonly blocks: number;
  readonly rounds: number;
  readonly arrangeP50Ms: number;
  readonly arrangeP95Ms: number;
  readonly restackP95Ms: number;
  /**
   * How many times a whole layer of the canvas's index was ranked afresh while one block at a
   * time changed its key: 0 when each change ranked only its block.
   */
  readonly reranks: number;
}

/**
 * The times of `rounds` arranges of ARRANGED blocks to the front on a board of `blocks`.
 */
export function measureArrange(rounds: number, blocks = BLOCKS): number[] {
  const board: Board = generateBoard({ blocks, seed: 11 });
  const ids = [...board.blocks().keys()];
  // The arrange is the arranging plugin's, composed as the app composes the core (ADR-0364).
  const command = createRegistry(CORE_PLUGIN_PACKAGES).edit("board.block.arrange");
  if (command === undefined) {
    throw new NotFoundError({ message: "board.block.arrange is not registered" });
  }
  const times: number[] = [];
  // The first rounds build the board's index and warm the code, as the board's first question
  // does once when it opens; they are not counted.
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    // A different stretch of blocks each round, so each arrange moves something.
    const start = ((round + WARM_ROUNDS) * ARRANGED * 7) % Math.max(1, ids.length - ARRANGED);
    const chosen = ids.slice(start, start + ARRANGED);
    const started = performance.now();
    const input = command.input.read({ blocks: chosen, to: "front" }, "input");
    const operations = command.plan(input, board, UNKNOWN_PLACE);
    applyOperations(board, operations, `arrange ${round}`, WRITER);
    if (round >= 0) times.push(performance.now() - started);
  }
  return times;
}

/**
 * The times of `rounds` key changes, one block each, on a canvas index of `blocks` cards, with
 * every block's stacking number read after each, and how many times a layer was ranked afresh.
 */
export function measureRestack(
  rounds: number,
  blocks = BLOCKS,
): { readonly times: number[]; readonly reranks: number } {
  const index = new SpatialIndex();
  const keys = keysBetween(null, null, blocks) ?? [];
  keys.forEach((z, at) => {
    const rect = { x: (at % 100) * 300, y: Math.floor(at / 100) * 300, w: 260, h: 220 };
    index.set(`b${at}`, rect, 1, { z, parent: null });
  });
  const before = index.reranks;
  let top = keys.at(-1) ?? "V1";
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const at = (round * 7_919) % blocks;
    const rect = { x: (at % 100) * 300, y: Math.floor(at / 100) * 300, w: 260, h: 220 };
    top = keysBetween(top, null, 1)?.[0] ?? top;
    const started = performance.now();
    index.set(`b${at}`, rect, 1, { z: top, parent: null });
    for (let read = 0; read < blocks; read++) index.stack(`b${read}`);
    times.push(performance.now() - started);
  }
  return { times, reranks: index.reranks - before };
}

/**
 * Runs both measurements `rounds` times.
 */
export function run(rounds = 30, blocks = BLOCKS): StackingResult {
  const arrange = measureArrange(rounds, blocks).sort((left, right) => left - right);
  const restack = measureRestack(rounds, blocks);
  const restackSorted = [...restack.times].sort((left, right) => left - right);
  return {
    blocks,
    rounds,
    arrangeP50Ms: roundToTenth(percentile(arrange, 50)),
    arrangeP95Ms: roundToTenth(percentile(arrange, 95)),
    restackP95Ms: roundToTenth(percentile(restackSorted, 95)),
    reranks: restack.reranks,
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed, and one when a key change
 * ranked a whole layer afresh.
 */
export function checkBudget(file: unknown, result: StackingResult): string[] {
  const missed = missedBudgets(file, [
    { id: ARRANGE_BUDGET_ID, value: result.arrangeP95Ms, unmeasured: "no arrange was measured" },
    {
      id: RESTACK_BUDGET_ID,
      value: result.restackP95Ms,
      unmeasured: "no key change was measured",
    },
  ]);
  return result.reranks === 0
    ? missed
    : [...missed, `${RESTACK_BUDGET_ID}: a key change ranked a whole layer afresh`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 30);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
