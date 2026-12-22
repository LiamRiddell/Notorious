/**
 * @module
 * Freeing closed boards (#1533, `core.free.closed-boards`): 100 boards of 1,000 blocks are opened,
 * every block read ahead as the board actor does in idle time, then closed. Let go, the runtime
 * frees their documents and block maps in one batch of finalizers at a time it picks, which
 * measured 340 to 375 ms on the thread that held them (`LoroDocFinalization`,
 * `LoroMapFinalization`); handed to `freeInTurn`, each board is freed in a task of its own. The
 * benchmark reads the longest single free, the longest batch of finalizers the runtime still ran
 * after a collection (`finalizerWatch.ts`), and, for the record, the longest gap of a
 * message-channel ticker after the forced collection, which also holds the collector's own work.
 * Run with `deno task benchmark:freeing`; results go to stdout as a table and as JSON.
 */
import { finalizerReadings } from "./finalizerWatch.ts";
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { Board, CrdtDocument, freeInTurn, generateBoard, waitingFrees } from "@notorious/model";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { roundToTenth } from "./sampling.ts";

const BUDGET_ID = "core.free.closed-boards";

/**
 * How many boards are closed at once.
 */
export const BOARDS = 100;

/**
 * How many blocks each closed board holds.
 */
export const BLOCKS = 1_000;

/**
 * How long the run waits after the collection, for the runtime's finalizers.
 */
const SETTLE_MS = 1_500;

/**
 * Opens `count` boards of `blocks` blocks with every block read ahead.
 */
export function openBoards(count: number, blocks: number): Board[] {
  // The board that makes the state is freed at once: let go, its thousands of map handles would
  // finalize in one batch in the middle of the measurement, which is its cost and no closed board's.
  const generated = generateBoard({ blocks, seed: 1 });
  const state = generated.document.exportSnapshot();
  generated.free();
  return Array.from({ length: count }, () => {
    const document = CrdtDocument.create();
    document.import(state);
    const board = Board.open(document);
    // The board actor reads every block ahead in idle time; here it is read at once.
    let reading = true;
    while (reading) reading = board.readAhead(1_000);
    return board;
  });
}

/**
 * A ticker that answers the longest gap between two of its turns since it started: a message
 * channel, so it is not held to a timer's resolution.
 */
function ticker(): { stop: () => number } {
  const channel = new MessageChannel();
  let longest = 0;
  let last = performance.now();
  let running = true;
  channel.port1.onmessage = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (running) channel.port2.postMessage(0);
  };
  channel.port2.postMessage(0);
  return {
    stop: () => {
      running = false;
      channel.port1.close();
      channel.port2.close();
      return longest;
    },
  };
}

/**
 * Collects garbage when the runtime was started with `--expose-gc` (the task does).
 */
function collect(): void {
  const collector: unknown = Reflect.get(globalThis, "gc");
  if (typeof collector === "function") Reflect.apply(collector, globalThis, []);
}

/**
 * Waits `ms` milliseconds.
 */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * What closing a set of boards cost.
 */
export interface ClosingReadings {
  readonly longestFreeMs: number;
  readonly longestFinalizerBatchMs: number;
  readonly finalizersRun: number;
  readonly longestGapAfterCollectionMs: number;
}

/**
 * Closes `boards`, freeing each in turn when `inTurn` or letting them go, then collects and waits
 * for the runtime's finalizers.
 */
async function closing(boards: Board[], inTurn: boolean): Promise<ClosingReadings> {
  // A quiet start, and the finalizers of whatever came before set aside.
  await pause(200);
  finalizerReadings();
  let longestFree = 0;
  if (inTurn) {
    for (const board of boards) {
      freeInTurn({
        free: () => {
          const at = performance.now();
          board.free();
          longestFree = Math.max(longestFree, performance.now() - at);
        },
      });
    }
    while (waitingFrees() > 0) await pause(5);
  }
  // Let go of every board, then collect, and read what the runtime still had to do.
  boards.length = 0;
  await pause(50);
  const watch = ticker();
  collect();
  await pause(SETTLE_MS);
  const gap = watch.stop();
  const finalizers = finalizerReadings();
  return {
    longestFreeMs: roundToTenth(longestFree),
    longestFinalizerBatchMs: roundToTenth(finalizers.longestBatchMs),
    finalizersRun: finalizers.run,
    longestGapAfterCollectionMs: roundToTenth(gap),
  };
}

/**
 * The measurements of one run: the boards let go, then freed in turn.
 */
export interface FreeingReadings {
  readonly letGo: ClosingReadings;
  readonly inTurn: ClosingReadings;
}

/**
 * Closes `count` boards of `blocks` blocks twice: let go, then freed in turn.
 */
export async function measureFreeing(
  count: number = BOARDS,
  blocks: number = BLOCKS,
): Promise<FreeingReadings> {
  const letGo = await closing(openBoards(count, blocks), false);
  const inTurn = await closing(openBoards(count, blocks), true);
  return { letGo, inTurn };
}

/**
 * The longest a thread was held by freeing in turn: a board's own free, or a batch of the
 * finalizers left to the runtime.
 */
export function longestHeldMs(readings: ClosingReadings): number {
  return Math.max(readings.longestFreeMs, readings.longestFinalizerBatchMs);
}

/**
 * The table rows of one way of closing.
 */
function rowsOf(name: string, of: ClosingReadings): { measurement: string; value: number }[] {
  return [
    { measurement: `${name}: longest free of one board (ms)`, value: of.longestFreeMs },
    { measurement: `${name}: longest batch of finalizers (ms)`, value: of.longestFinalizerBatchMs },
    { measurement: `${name}: finalizers run`, value: of.finalizersRun },
    {
      measurement: `${name}: longest gap after a forced collection (ms)`,
      value: of.longestGapAfterCollectionMs,
    },
  ];
}

if (import.meta.main) {
  const readings = await measureFreeing();
  printTable([...rowsOf("let go", readings.letGo), ...rowsOf("freed in turn", readings.inTurn)]);
  printLine(JSON.stringify(readings));
  const budgets = await readBudgetsFile();
  const misses = missedBudgets(budgets, [{ id: BUDGET_ID, value: longestHeldMs(readings.inTurn) }]);
  reportMisses(misses);
}
