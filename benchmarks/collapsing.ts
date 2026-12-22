/**
 * @module
 * The collapsing benchmark (#771, ADR-0159): `board.block.collapse` on a 10,000-card board where
 * every card is open, run through the board actor as a person's command is, from the call to the
 * answer: the plan reads each card, the server checks every edit against the stored locks and the
 * holds, the 10,000 collapse edits are applied and committed as one change, with their undo, and
 * the writer is answered. Held to `cards.collapse.10k`, 16 ms at the 95th percentile, one frame.
 * Each round expands the whole board again first, which is not counted.
 *
 * The board keeps what it read of each card between commands (ADR-0344), so that figure is the
 * usual case. Two more cases measure a collapse that comes first: the first after a board opens,
 * once the idle time the actor asks for has read the cards, and the first after another device's
 * changes arrive (#1520, ADR-0348). The collapse straight after opening, before any idle time, is
 * reported too, and is not held to a budget: nothing can be read before the board is asked.
 *
 * Run with `deno task benchmark:collapsing [rounds]`.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { Board, CrdtDocument, generateBoard } from "@notorious/model";
import { blockDefinition } from "@notorious/model/blocks";
import { type ActorClient, type ActorClock, BoardActor } from "@notorious/collaboration-server";
import type { ServerMessage } from "@notorious/protocol";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const COLLAPSE_BUDGET_ID = "cards.collapse.10k";
const OPENED_BUDGET_ID = "cards.collapse.opened.10k";
const IMPORTED_BUDGET_ID = "cards.collapse.imported.10k";

/**
 * How many cards the board holds, every one of them open before each measured collapse.
 */
const CARDS = 10_000;

/**
 * How many blocks the board is generated with for each card that folds: a tenth of what the
 * generator makes are shapes, which do not fold, and the rest fold.
 */
const EXTRA_FOR_SHAPES = 1.12;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 2;

/**
 * The rounds of each case that starts from a board just opened, which build a board each: fewer
 * than the usual case, which builds one.
 */
const START_ROUNDS = 20;

/**
 * How long a case that starts from a board just opened waits before the timed collapse, in
 * milliseconds.
 */
const IDLE_PAUSE_MS = 40;

/**
 * What comes before a measured collapse: `warm`, the board has read every card in an earlier
 * command; `opened`, a board just opened with nothing read; `settled`, a board just opened and
 * left idle, as a person looks at it before asking for anything; `imported`, a settled board that
 * has since taken in another device's changes.
 */
export type CollapseStart = "warm" | "opened" | "settled" | "imported";

/**
 * The time of one case.
 */
export interface CollapseFigures {
  readonly p50Ms: number;
  readonly p95Ms: number;
}

/**
 * One measured run.
 */
export interface CollapsingResult {
  readonly cards: number;
  readonly rounds: number;
  readonly collapseP50Ms: number;
  readonly collapseP95Ms: number;
  /**
   * How many measured rounds were not answered done with a change: 0 when every collapse worked.
   */
  readonly failed: number;
  /**
   * The first collapse after a board opens, with nothing read yet and no idle time.
   */
  readonly opened: CollapseFigures;
  /**
   * The first collapse after a board opens and the idle time the actor asks for has run.
   */
  readonly settled: CollapseFigures;
  /**
   * The first collapse after another device's changes arrive on a settled board.
   */
  readonly imported: CollapseFigures;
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
 * A clock whose timers wait until `drain` runs them: batches are not sent while a collapse is
 * timed, and the idle time an actor asks for passes when the benchmark says it has.
 */
function manualClock(): { readonly clock: ActorClock; readonly drain: () => void } {
  const waiting: Array<() => void> = [];
  const clock: ActorClock = {
    now: () => 0,
    schedule: (run) => {
      waiting.push(run);
      return () => {
        const at = waiting.indexOf(run);
        if (at >= 0) waiting.splice(at, 1);
      };
    },
  };
  return {
    clock,
    drain: () => {
      // A bound keeps a timer that schedules itself again forever from hanging the benchmark.
      for (let turns = 0; waiting.length > 0 && turns < 100_000; turns++) waiting.shift()?.();
    },
  };
}

/**
 * The ids of `cards` cards of a board that fold.
 */
function foldingIds(board: Board, cards: number): string[] {
  return [...board.blocks().values()]
    .filter((block) => blockDefinition(block.kind)?.fields.collapsible === true)
    .slice(0, cards)
    .map((block) => block.id);
}

/**
 * The times of `rounds` collapses of every card on a board of `cards`, each after expanding them
 * all, and how many rounds did not collapse.
 */
export function measureCollapse(
  rounds: number,
  cards = CARDS,
): { readonly times: number[]; readonly failed: number } {
  // Only a kind that folds collapses (#1506), so the board holds enough blocks, shapes among
  // them, for `cards` of the kinds that fold.
  const board = generateBoard({ blocks: Math.ceil(cards * EXTRA_FOR_SHAPES), seed: 13 });
  const ids = foldingIds(board, cards);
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
    actor.run("s1", request++, [{ command: "board.block.expand", input: { ids } }], null);
    answers.length = 0;
    const started = performance.now();
    actor.run("s1", request++, [{ command: "board.block.collapse", input: { ids } }], null);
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
 * Another device's change to a card, as an update the opened boards take in: made on a copy of the
 * same board, so it arrives as an import and not as a command.
 */
function elsewhereUpdate(snapshot: Uint8Array, id: string): Uint8Array {
  const other = CrdtDocument.create();
  other.import(snapshot);
  const before = other.version();
  const board = Board.open(other);
  board.moveBlock(id, 17, 23);
  board.commit();
  return other.exportSince(before);
}

/**
 * Waits `milliseconds` on the event loop: the pause of a person looking at a board before asking
 * for anything, in which the runtime frees what the last round left behind.
 */
function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * The times of the first collapse of every card on a board of `cards` that has just been opened
 * from its saved bytes, once per round on a board of its own, for the `start` named, and how many
 * rounds did not collapse. Each round builds a board of 10,000 blocks, whose garbage the runtime
 * collects in its idle time: the pause before the timed collapse is that idle time, so a
 * collection does not land in the collapse.
 */
export async function measureStart(
  start: Exclude<CollapseStart, "warm">,
  rounds: number,
  cards = CARDS,
): Promise<{ readonly times: number[]; readonly failed: number }> {
  const source = generateBoard({ blocks: Math.ceil(cards * EXTRA_FOR_SHAPES), seed: 13 });
  const ids = foldingIds(source, cards);
  // The saved bytes every round opens, as a worker opens a board from the vault.
  const snapshot = source.document.exportSnapshot();
  const first = ids[0];
  const update = start === "imported" && first !== undefined
    ? elsewhereUpdate(snapshot, first)
    : null;
  const times: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const document = CrdtDocument.create();
    document.import(snapshot);
    const timers = manualClock();
    const actor = new BoardActor("benchmark", Board.open(document), { clock: timers.clock });
    const answers: ServerMessage[] = [];
    actor.subscribe(personClient(answers), 0);
    // The idle time the actor asks for passes before the collapse, except for a board that is
    // collapsed the moment it opens.
    if (start !== "opened") timers.drain();
    // Another device's change arrives after the board has settled, as a sync delivers it.
    if (update !== null) document.import(update);
    await pause(IDLE_PAUSE_MS);
    answers.length = 0;
    const started = performance.now();
    actor.run("s1", 1, [{ command: "board.block.collapse", input: { ids } }], null);
    const took = performance.now() - started;
    const [answer] = answers;
    actor.close();
    if (round < 0) continue;
    times.push(took);
    if (answer?.type !== "done" || answer.seq === null) failed++;
  }
  return { times, failed };
}

/**
 * The median and 95th percentile of some times.
 */
function figuresOf(times: readonly number[]): CollapseFigures {
  const sorted = [...times].sort((left, right) => left - right);
  return {
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
  };
}

/**
 * Runs the measurement `rounds` times, and each case that starts from a board just opened
 * `startRounds` times.
 */
export async function run(
  rounds = 30,
  cards = CARDS,
  startRounds = START_ROUNDS,
): Promise<CollapsingResult> {
  const measured = measureCollapse(rounds, cards);
  const opened = await measureStart("opened", startRounds, cards);
  const settled = await measureStart("settled", startRounds, cards);
  const imported = await measureStart("imported", startRounds, cards);
  const usual = figuresOf(measured.times);
  return {
    cards,
    rounds,
    collapseP50Ms: usual.p50Ms,
    collapseP95Ms: usual.p95Ms,
    failed: measured.failed + opened.failed + settled.failed + imported.failed,
    opened: figuresOf(opened.times),
    settled: figuresOf(settled.times),
    imported: figuresOf(imported.times),
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed, and one when a collapse
 * failed.
 */
export function checkBudget(file: unknown, result: CollapsingResult): string[] {
  const missed = missedBudgets(file, [
    {
      id: COLLAPSE_BUDGET_ID,
      value: result.collapseP95Ms,
      unmeasured: "no collapse was measured",
    },
    {
      id: OPENED_BUDGET_ID,
      value: result.settled.p95Ms,
      unmeasured: "no collapse of an opened board was measured",
    },
    {
      id: IMPORTED_BUDGET_ID,
      value: result.imported.p95Ms,
      unmeasured: "no collapse after an import was measured",
    },
  ]);
  return result.failed === 0
    ? missed
    : [...missed, `${COLLAPSE_BUDGET_ID}: ${result.failed} collapses did not collapse the board`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const result = await run(Number.isFinite(rounds) && rounds > 0 ? rounds : 30);
  printTable([{
    cards: result.cards,
    rounds: result.rounds,
    warmP50Ms: result.collapseP50Ms,
    warmP95Ms: result.collapseP95Ms,
    openedP50Ms: result.opened.p50Ms,
    openedP95Ms: result.opened.p95Ms,
    settledP50Ms: result.settled.p50Ms,
    settledP95Ms: result.settled.p95Ms,
    importedP50Ms: result.imported.p50Ms,
    importedP95Ms: result.imported.p95Ms,
    failed: result.failed,
  }]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
