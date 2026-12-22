/**
 * @module
 * The board stall benchmark (#1666, ADR-0414 §3 and §10, `content.board-stall.query`): a person
 * types into a 1,000-block board on its board worker while the content worker pool loads 200,000
 * cell datasets and writes 10,000 cells at a time, and the time from each keystroke's command to
 * its answer is measured, against the same keystrokes with the content pool idle. Content actors
 * run in workers of their own, never in a board worker, so the board's keystrokes hold their 16 ms
 * at the 95th percentile whatever the content pool does. Two loads are measured: a load and a
 * 10,000-cell write, each holding its content worker for longer than a query of a page does, and
 * the window queries of ADR-0437 themselves, each a cold sort of a 50,000-row document by one
 * field on a worker that has just opened it, repeated without a pause. The budget is held to the
 * worse of the two. Every worker is fenced as the core fences it.
 * Run with `deno task benchmark:content-stall`; results go to stdout as a table and as JSON.
 */
import { Board, type ContentWindowRequest } from "@notorious/model";
import { applyContentEdits, createContentDocument, joinContentType } from "@notorious/model";
import { CollaborationClient, portTransport } from "@notorious/collaboration-server";
import {
  CONTENT_THREAD,
  ContentPool,
  startThread,
  THREAD_SPECIFICATIONS,
  type ThreadSpecification,
} from "@notorious/core";
import { newId } from "@notorious/vault";
import { InvalidOperationError } from "@notorious/validation/errors";
import { printLine, printTable } from "../tools/terminal.ts";
import { enforcedFailure, missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { ROWS_TYPE, seededDocument } from "./contentQuery.ts";
import { STALL_DATASET } from "./contentStallType.ts";

joinContentType("tables", STALL_DATASET);
joinContentType("tables", ROWS_TYPE);

const BUDGET_ID = "content.board-stall.query";
const BOARD = "01JB8Q00000000000000000STA";
const WORKER_URL = new URL("./contentStallWorker.ts", import.meta.url);
const PATHS = { vault: ".", searchIndex: "." };

/**
 * How many keystrokes each phase sends.
 */
export const KEYSTROKES = 300;

/**
 * How far apart the keystrokes are sent, a fast typist's pace.
 */
export const KEYSTROKE_GAP_MS = 20;

/**
 * How many cells a dataset the content pool loads holds: a 10,000 by 20 table.
 */
export const DATASET_CELLS = 200_000;

/**
 * How many cells one write sets, the most one write may hold.
 */
export const WRITE_CELLS = 10_000;

/**
 * How many rows the document the window queries sort holds: the most a table holds.
 */
export const QUERY_ROWS = 50_000;

/**
 * The sorted window a view asks for first, as `contentQuery.ts` asks it.
 */
const SORTED_WINDOW: ContentWindowRequest = {
  start: 0,
  count: 120,
  fields: ["name", "size"],
  sort: [{ field: "size", descending: false }],
};

/**
 * Cell edits setting `count` cells from `from`, as one write.
 */
function cellEdits(from: number, count: number, value: string): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    operation: "set",
    root: "cells",
    key: `r${Math.floor((from + index) / 20)}.c${(from + index) % 20}`,
    value,
  }));
}

/**
 * A dataset of `cells` cells, as the vault worker would hand it over.
 */
export function datasetState(cells: number): Uint8Array {
  const document = createContentDocument(STALL_DATASET, 1);
  for (let from = 0; from < cells; from += WRITE_CELLS) {
    applyContentEdits(
      document,
      STALL_DATASET,
      cellEdits(from, Math.min(WRITE_CELLS, cells - from), "v"),
    );
    document.commit("content.edit:stallDataset:person");
  }
  return document.exportSince(null);
}

/**
 * A board of `blocks` notes, opened on a fenced board worker, with a person connected to it.
 */
async function openBoard(blocks: number) {
  const specification = THREAD_SPECIFICATIONS.find((thread) => thread.role === "board");
  if (specification === undefined) throw new InvalidOperationError({ message: "no board thread" });
  const thread = await startThread(specification, PATHS);
  const board = Board.create();
  for (let index = 0; index < blocks; index += 1) {
    const x = (index % 40) * 240;
    const y = Math.floor(index / 40) * 140;
    board.addBlock({ id: `n${index}`, kind: "note", x, y, w: 200, h: 100, text: "note" });
  }
  board.commit("notes");
  // Each batch the board sends the vault is told kept, as the vault worker's journal does.
  const vault = new MessageChannel();
  let kept = 0;
  vault.port1.onmessage = (event) => {
    if (event.data instanceof Uint8Array) vault.port1.postMessage({ kept: kept += 1 });
  };
  const state = board.document.exportSnapshot();
  await thread.channel.call({ type: "collaboration.open", board: BOARD, state }, [vault.port2]);
  const channel = new MessageChannel();
  thread.channel.post({ type: "collaboration.connect" }, [channel.port2]);
  const client = new CollaborationClient(portTransport(channel.port1));
  await client.hello({ kind: "person", name: "Typist" });
  await client.subscribe(BOARD);
  const close = () => {
    client.close();
    vault.port1.close();
    thread.channel.close();
  };
  return { client, close };
}

/**
 * Sends `count` keystrokes `gap` apart and answers each one's time to its answer.
 */
async function type(client: CollaborationClient, count: number, gap: number): Promise<number[]> {
  const times: Promise<number>[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = performance.now();
    const id = `n${index % 1_000}`;
    times.push(
      client.command(BOARD, [{ action: "insert", id, at: 0, text: "x" }]).then((reply) => {
        if (reply.type !== "done") {
          throw new InvalidOperationError({ message: `a keystroke was ${reply.type}` });
        }
        return performance.now() - at;
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, gap));
  }
  return await Promise.all(times);
}

/**
 * Keeps the content pool busy until `stop` holds: a dataset opened, written and closed, again
 * and again. Answers how many rounds ran.
 */
async function loadContent(
  pool: ContentPool,
  state: Uint8Array,
  stop: () => boolean,
): Promise<number> {
  let rounds = 0;
  while (!stop()) {
    const document = newId();
    const board = newId();
    await pool.open(board, { document, type: STALL_DATASET.type, state, installed: 1, floor: 0 });
    const token = await pool.grant(document, board, { id: "agent", agent: true });
    const answer = await pool.edit(
      token,
      document,
      "tables",
      cellEdits(0, WRITE_CELLS, `w${rounds}`),
    );
    if (!answer.ok) throw answer.error;
    await pool.release(board);
    rounds += 1;
  }
  return rounds;
}

/**
 * Keeps the content pool busy with window queries until `stop` holds: a rows document opened on a
 * worker, its first sorted window asked for, which sorts it cold, and the view closed again, over
 * and over. Answers how many windows were answered.
 */
async function queryContent(
  pool: ContentPool,
  state: Uint8Array,
  stop: () => boolean,
): Promise<number> {
  let rounds = 0;
  while (!stop()) {
    const document = newId();
    const board = newId();
    const request = { document, type: ROWS_TYPE.type, state, installed: 1, floor: 0, window: true };
    await pool.open(board, request);
    // The first window ends the round, whatever else the worker sends after it.
    const answered = await new Promise<string>((resolve) => {
      const close = pool.window({ board, document, block: "t1" }, SORTED_WINDOW, (message) => {
        resolve(message.kind);
        close();
      });
    });
    if (answered === "window") rounds += 1;
    await pool.release(board);
  }
  return rounds;
}

/**
 * The measurements of one run.
 */
export interface StallReadings {
  readonly idleP95Ms: number;
  readonly loadedP95Ms: number;
  readonly loadedMaxMs: number;
  readonly contentRounds: number;
  readonly queriedP95Ms: number;
  readonly queriedMaxMs: number;
  readonly queryRounds: number;
}

/**
 * Measures the keystrokes idle, then while the content pool loads and writes, then while it
 * answers cold sorted windows of a document of `rows` rows.
 */
export async function measureStall(
  keystrokes: number = KEYSTROKES,
  cells: number = DATASET_CELLS,
  rows: number = QUERY_ROWS,
): Promise<StallReadings> {
  const state = datasetState(cells);
  const rowsState = seededDocument(rows).exportSince(null);
  const specification: ThreadSpecification = { ...CONTENT_THREAD, module: WORKER_URL };
  const pool = await ContentPool.start(1, () => startThread(specification, PATHS));
  const opened = await openBoard(1_000);
  try {
    // A warm-up, so each phase reads the board as it runs, not its first compile.
    await type(opened.client, 20, KEYSTROKE_GAP_MS);
    const idle = await type(opened.client, keystrokes, KEYSTROKE_GAP_MS);
    let typing = true;
    const content = loadContent(pool, state, () => !typing);
    const loaded = await type(opened.client, keystrokes, KEYSTROKE_GAP_MS);
    typing = false;
    const contentRounds = await content;
    // The same keystrokes again while window queries, not writes, keep the pool busy.
    typing = true;
    const queries = queryContent(pool, rowsState, () => !typing);
    const queried = await type(opened.client, keystrokes, KEYSTROKE_GAP_MS);
    typing = false;
    const queryRounds = await queries;
    return {
      idleP95Ms: roundToTenth(percentile(idle, 95)),
      loadedP95Ms: roundToTenth(percentile(loaded, 95)),
      loadedMaxMs: roundToTenth(Math.max(...loaded)),
      contentRounds,
      queriedP95Ms: roundToTenth(percentile(queried, 95)),
      queriedMaxMs: roundToTenth(Math.max(...queried)),
      queryRounds,
    };
  } finally {
    opened.close();
    pool.close();
  }
}

if (import.meta.main) {
  const readings = await measureStall();
  printTable([
    { measurement: "keystroke p95, content pool idle (ms)", value: readings.idleP95Ms },
    { measurement: "keystroke p95, content pool busy (ms)", value: readings.loadedP95Ms },
    { measurement: "keystroke slowest, content pool busy (ms)", value: readings.loadedMaxMs },
    {
      measurement: "content rounds meanwhile (load, 10,000-cell write, close)",
      value: readings.contentRounds,
    },
    { measurement: "keystroke p95, window queries busy (ms)", value: readings.queriedP95Ms },
    { measurement: "keystroke slowest, window queries busy (ms)", value: readings.queriedMaxMs },
    {
      measurement: "cold sorted windows of 50,000 rows answered meanwhile",
      value: readings.queryRounds,
    },
  ]);
  printLine(JSON.stringify(readings));
  const budgets = await readBudgetsFile();
  const misses = missedBudgets(budgets, [{
    id: BUDGET_ID,
    value: Math.max(readings.loadedP95Ms, readings.queriedP95Ms),
  }]);
  reportMisses(misses);
  if (enforcedFailure(misses, Deno.args)) Deno.exit(1);
}
