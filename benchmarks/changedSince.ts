/**
 * @module
 * The changes since a point benchmark (#4327, ADR-0712): how long a person waits, from asking to
 * open a board, for the first page of what others changed on it. Two boards of 10,000 blocks are
 * made, each with about 10,000 changes since the point: a mix of typing, moves and removals, and
 * a move of every block, which gives the most rows. Every change goes through `applyOperations`,
 * signed and stamped as the app's are, because a stamp is half of what the reader reads past; a
 * board that lacks its stamps is refused rather than measured.
 *
 * Each reading starts from nothing kept: a new vault worker, whose start is not counted, opens the
 * board from its files and copies its history while a new history worker starts, and that worker
 * answers. The slower board is held to `history.since.10k-blocks`. The time is printed in three parts, so a miss says where
 * it went.
 *
 * Run with `deno task benchmark:changed-since [blocks] [edits] [readings]`.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Benchmark
 *   participant Vault as Vault worker
 *   participant History as History worker
 *   par
 *     Benchmark->>Vault: open the board, then copy its history
 *     Vault-->>Benchmark: the bytes (read)
 *   and
 *     Benchmark->>History: start (start)
 *   end
 *   Benchmark->>History: replay.changed
 *   History-->>Benchmark: the first page (list)
 * ```
 */
import { join } from "@std/path";
import { applyOperations, ReplayClient, writeCommitMessage } from "@notorious/collaboration-server";
import { HISTORY_THREAD, startThread } from "@notorious/core";
import { Board, CrdtDocument, seededRandom } from "@notorious/model";
import {
  type BoardOperation,
  type ChangedPage,
  type ChangedWriter,
  MAX_CHANGED_PAGE,
  type WorkerChannel,
} from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { boardFolder, compactDocument, DocumentStore, newId, VaultService } from "@notorious/vault";
import { VaultThread } from "../packages/core/src/vaultThread.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const BUDGET_ID = "history.since.10k-blocks";

/**
 * How many blocks one change adds while a board is made, as a paste does.
 */
const BLOCKS_PER_CHANGE = 50;

/**
 * How many changes the two sessions make before each takes in the other's.
 */
const CHANGES_BETWEEN_SYNCS = 10;

const ANA: ChangedWriter = { kind: "person", name: "Ana" };
const RESEARCH: ChangedWriter = { kind: "agent", name: "Research" };

/**
 * Sam asks, and changed nothing, so every row there is counts.
 */
const SAM: ChangedWriter = { kind: "person", name: "Sam" };

/**
 * What the changes of a board are: `mixed` is typing, moves and removals on blocks chosen at
 * random, and `moves` moves each block in turn.
 */
export type ChangeMix = "mixed" | "moves";

/**
 * A board made for the benchmark: its whole history, and the point its changes are counted from.
 */
export interface MeasuredBoard {
  readonly state: Uint8Array;
  readonly heads: readonly string[];
}

/**
 * One board's readings, in milliseconds.
 */
export interface SinceResult {
  readonly changes: ChangeMix;
  readonly blocks: number;
  readonly edits: number;
  readonly rows: number;
  readonly readings: number;
  readonly read: Spread;
  readonly start: Spread;
  readonly list: Spread;
  readonly total: Spread;
}

/**
 * How one part of the readings spread, in milliseconds. The fastest says what the work costs, and
 * the other two what the machine adds to it.
 */
export interface Spread {
  readonly fastestMs: number;
  readonly middleMs: number;
  readonly p95Ms: number;
}

/**
 * The parts of one reading: the vault opening the board and copying its history, the history
 * worker starting, and the worker answering the first page.
 */
interface Reading {
  readonly readMs: number;
  readonly startMs: number;
  readonly listMs: number;
  readonly totalMs: number;
  readonly rows: number;
}

/**
 * Makes one signed and stamped change on `board`, as the app does.
 */
function change(board: Board, writer: ChangedWriter, edits: BoardOperation[], step: number): void {
  applyOperations(board, edits, writeCommitMessage(writer, null, null, step), writer);
}

/**
 * The edit that adds block number `index`, on a grid a hundred blocks wide.
 */
function addition(index: number): BoardOperation {
  const [x, y] = [(index % 100) * 360, Math.floor(index / 100) * 300];
  const text = "Flights: 2 x 640\nHotel: 9 nights x 118\nRail pass: 310";
  const block = { kind: "note" as const, x, y, w: 320, h: 200, title: `Note ${index}`, text };
  return { action: "add", block: { id: `b${index}`, ...block } };
}

/**
 * An edit of block `id`, of the kind `mix` asks for.
 */
function editOf(id: string, mix: ChangeMix, random: () => number): BoardOperation {
  const roll = mix === "moves" ? 0.5 : random();
  if (roll < 0.4) return { action: "insert", id, at: 0, text: "x" };
  if (roll < 0.98) return { action: "move", id, x: 10 + Math.floor(random() * 36_000), y: 1 };
  return { action: "remove", id };
}

/**
 * Refuses a board whose edited blocks do not all hold a stamp: it would be read faster than a real
 * one.
 */
function assertStamped(board: Board, edited: ReadonlySet<string>): void {
  const unstamped = [...edited].filter((id) => {
    const block = board.block(id);
    return block !== undefined && block.edited === undefined;
  });
  if (unstamped.length === 0) return;
  throw new InvalidOperationError({
    message: `${unstamped.length} edited blocks hold no stamp, so the board is not a real one`,
    context: { unstamped: unstamped.length },
  });
}

/**
 * Makes a board of `blocks` blocks, takes the point, then has Ana and Research change it `edits`
 * times in two sessions that sync as they go. Both write as `replica`, since a vault saves only
 * the edits of a device it knows.
 */
export function buildBoard(
  replica: string,
  blocks: number,
  edits: number,
  mix: ChangeMix,
): MeasuredBoard {
  const random = seededRandom(17);
  const ana = Board.create(CrdtDocument.create(replica));
  let step = 0;
  for (let first = 0; first < blocks; first += BLOCKS_PER_CHANGE) {
    const length = Math.min(BLOCKS_PER_CHANGE, blocks - first);
    change(ana, ANA, Array.from({ length }, (_, offset) => addition(first + offset)), ++step);
  }
  // The point: the board as made, before either session edits it.
  const heads = ana.document.frontiers();
  const copy = CrdtDocument.create(replica);
  copy.import(ana.document.exportSnapshot());
  const research = Board.open(copy);
  const edited = new Set<string>();
  for (let edit = 0; edit < edits; edit++) {
    const [board, writer] = edit % 2 === 0 ? [ana, ANA] : [research, RESEARCH];
    const id = `b${mix === "moves" ? edit % blocks : Math.floor(random() * blocks)}`;
    if (!board.hasBlock(id)) continue;
    change(board, writer, [editOf(id, mix, random)], ++step);
    edited.add(id);
    if (edit % CHANGES_BETWEEN_SYNCS === 0) sync(ana, research);
  }
  sync(ana, research);
  assertStamped(ana, edited);
  const state = ana.document.exportSnapshot();
  ana.document.free();
  research.document.free();
  return { state, heads };
}

/**
 * Hands each session's changes to the other.
 */
function sync(left: Board, right: Board): void {
  const forRight = left.document.exportSince(right.document.version());
  left.document.import(right.document.exportSince(left.document.version()));
  right.document.import(forRight);
}

/**
 * A vault on disk and the device that opens it.
 */
interface SavedVault {
  readonly folder: string;
  readonly replica: string;
  readonly seed: Uint8Array;
}

/**
 * Saves each board into a new vault of `replica` in `folder`, compacted as a settled board is, and
 * answers the vault and the boards' ids in order.
 */
async function saveBoards(
  folder: string,
  replica: string,
  boards: readonly MeasuredBoard[],
): Promise<{ vault: SavedVault; ids: string[] }> {
  const device = { replica, seed: crypto.getRandomValues(new Uint8Array(32)) };
  const service = await VaultService.start(folder, replica, true, null, null, newId(), device);
  const ids: string[] = [];
  try {
    const project = (await service.createProject("Benchmark", null)).created;
    for (const { state } of boards) {
      const { board } = await service.createBoard("Plan", project);
      if (board === null) throw new InvalidOperationError({ message: "the vault made no board" });
      const store = await DocumentStore.open(service.storage, boardFolder(board), replica);
      store.document.import(state);
      await store.save();
      await compactDocument(store, 1);
      store.document.free();
      ids.push(board);
    }
  } finally {
    await service.close();
  }
  return { vault: { folder, replica, seed: device.seed }, ids };
}

/**
 * Answers each fence the vault worker asks on a loaded board's port, as the app's board worker
 * does. Unanswered, every copy of the board's history would wait out FENCE_WAIT_MS.
 */
function answerFences(port: MessagePort): void {
  port.onmessage = ({ data }) => {
    const fence = ownField(data, "fence");
    if (fence !== undefined) port.postMessage({ fenced: fence });
  };
}

/**
 * What `work` answers, and how long it took in milliseconds.
 */
async function timed<Value>(work: () => Promise<Value>): Promise<{ value: Value; ms: number }> {
  const began = performance.now();
  const value = await work();
  return { value, ms: performance.now() - began };
}

/**
 * Opens `board` in a new vault worker and asks a new history worker for the first page. The
 * worker starts while the board is read, so the two times overlap and the total is less than the
 * parts added up.
 */
async function measure(
  { folder, replica, seed }: SavedVault,
  board: string,
  heads: readonly string[],
): Promise<Reading> {
  const vault = await VaultThread.start(folder, replica, seed, false);
  const changes = new MessageChannel();
  answerFences(changes.port1);
  try {
    const asked = performance.now();
    const starting = timed(() => startThread(HISTORY_THREAD, { vault: ".", searchIndex: "." }));
    const reading = timed(async () => {
      await vault.loadBoard(board, changes.port2);
      return (await vault.boardHistory(board)).state;
    });
    // Both are waited for, so a failed read never leaves a worker running.
    const [started, read] = await Promise.allSettled([starting, reading]);
    if (started.status === "rejected") throw started.reason;
    const { channel } = started.value.value;
    try {
      if (read.status === "rejected") throw read.reason;
      const listed = await timed(() => firstPage(channel, read.value.value, heads));
      return {
        readMs: read.value.ms,
        startMs: started.value.ms,
        listMs: listed.ms,
        totalMs: performance.now() - asked,
        rows: listed.value.total,
      };
    } finally {
      channel.close();
    }
  } finally {
    changes.port1.close();
    await vault.close();
  }
}

/**
 * The first page of what others than Sam changed on the board `state` since `heads`.
 */
async function firstPage(
  channel: WorkerChannel,
  state: Uint8Array,
  heads: readonly string[],
): Promise<ChangedPage> {
  const page = await new ReplayClient(channel).changed(state, {
    point: { heads: [...heads], at: 0 },
    until: null,
    taken: Date.now(),
    self: SAM,
    from: 0,
    count: MAX_CHANGED_PAGE,
  });
  if (typeof page === "string") {
    throw new InvalidOperationError({ message: `the board answered that the point is ${page}` });
  }
  return page;
}

/**
 * How `part` of the readings spread, to a tenth of a millisecond.
 */
function spreadOf(readings: readonly Reading[], part: keyof Reading): Spread {
  const sorted = readings.map((reading) => reading[part]).sort((left, right) => left - right);
  return {
    fastestMs: roundToTenth(percentile(sorted, 0)),
    middleMs: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
  };
}

/**
 * Makes both boards, saves them in a vault of their own and takes `readings` readings of each, one
 * board then the other, so a busy moment on the machine falls on both.
 */
export async function run(
  blocks = 10_000,
  edits = 10_000,
  readings = 20,
): Promise<SinceResult[]> {
  const mixes: readonly ChangeMix[] = ["mixed", "moves"];
  const replica = newId();
  const boards = mixes.map((mix) => ({ mix, ...buildBoard(replica, blocks, edits, mix) }));
  const root = await Deno.makeTempDir({ prefix: "notorious-changed-since-" });
  try {
    const { vault, ids } = await saveBoards(join(root, "Vault"), replica, boards);
    const taken = boards.map((): Reading[] => []);
    for (let reading = 0; reading < readings; reading++) {
      for (const [index, id] of ids.entries()) {
        taken[index]?.push(await measure(vault, id, boards[index]?.heads ?? []));
      }
    }
    return boards.map(({ mix }, index) => summaryOf(mix, blocks, edits, taken[index] ?? []));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * One board's readings summed up.
 */
function summaryOf(
  changes: ChangeMix,
  blocks: number,
  edits: number,
  readings: readonly Reading[],
): SinceResult {
  return {
    changes,
    blocks,
    edits,
    rows: readings[0]?.rows ?? 0,
    readings: readings.length,
    read: spreadOf(readings, "readMs"),
    start: spreadOf(readings, "startMs"),
    list: spreadOf(readings, "listMs"),
    total: spreadOf(readings, "totalMs"),
  };
}

/**
 * Holds the slower board to the budget; returns a line for a miss.
 */
export function checkBudget(file: unknown, results: readonly SinceResult[]): string[] {
  const value = results.length === 0
    ? Number.NaN
    : Math.max(...results.map((result) => result.total.p95Ms));
  return missedBudgets(file, [{ id: BUDGET_ID, value, unmeasured: "no first page was measured" }]);
}

/**
 * The whole number above 0 given as argument `index`, or `usual`.
 */
function countAt(index: number, usual: number): number {
  const asked = Number(Deno.args[index]);
  return Number.isInteger(asked) && asked > 0 ? asked : usual;
}

if (import.meta.main) {
  const results = await run(countAt(0, 10_000), countAt(1, 10_000), countAt(2, 20));
  printTable(
    results.flatMap(({ changes, rows, readings, read, start, list, total }) =>
      Object.entries({ read, start, list, total })
        .map(([part, spread]) => ({ changes, rows, readings, part, ...spread }))
    ),
  );
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, results }));
  reportMisses(checkBudget(await readBudgetsFile(), results));
}
