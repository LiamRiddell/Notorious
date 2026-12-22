/**
 * @module
 * The keystroke benchmark of a 50,000-row dataset (0.21.0, ADR-0414 §3, ADR-0437): a person types
 * into one cell of a table whose rows live in a dataset document, and the time is measured from the
 * edit handed to the content pool to the patch that carries the changed row to the view's window.
 * The document is opened on a content worker of the pool, fenced as the core fences it, with its
 * 50,000 rows sorted by one field in a window of 120 rows, as a view that is sorted holds it; each
 * keystroke changes a cell of a row in the window, so the plan, the cell write, the query's
 * catch-up, the row's new place in the sort and the patch are all inside the time. It is the
 * core's share of `canvas.keystroke`, which the page's own share, measured by
 * `deno task storybook:perf --table`, adds to; both are held to 16 ms at the 95th percentile.
 *
 * Run with the one command `deno task benchmark:dataset-keystroke [keystrokes]`; results go to
 * stdout as a table and as JSON.
 */
import type { ContentWindowMessage, ContentWindowRequest } from "@notorious/model";
import {
  CONTENT_THREAD,
  ContentPool,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import { newId } from "@notorious/vault";
import { InvalidOperationError, TimeoutError } from "@notorious/validation/errors";
import { printLine, printTable } from "../tools/terminal.ts";
import { enforcedFailure, missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { ROWS_TYPE, seededDocument } from "./contentQuery.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const BUDGET_ID = "canvas.keystroke";
const WORKER_URL = new URL("./contentStallWorker.ts", import.meta.url);
const PATHS = { vault: ".", searchIndex: "." };

/**
 * The rows the dataset holds: the most a table holds.
 */
export const DATASET_ROWS = 50_000;

/**
 * How many keystrokes a run types.
 */
export const KEYSTROKES = 300;

/**
 * How many keystrokes are typed before the measured ones, so the first of the worker is not.
 */
const WARM_UP = 20;

/**
 * How far apart the keystrokes are, a fast typist's pace.
 */
const KEYSTROKE_GAP_MS = 20;

/**
 * How long the window or a patch may take before the run is failed.
 */
const STEP_TIMEOUT_MS = 30_000;

/**
 * The window the view holds: its first 120 rows sorted by one field.
 */
const WINDOW: ContentWindowRequest = {
  start: 0,
  count: 120,
  fields: ["name", "size"],
  sort: [{ field: "size", descending: false }],
};

/**
 * One run's readings.
 */
export interface KeystrokeReadings {
  readonly rows: number;
  readonly keystrokes: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  /**
   * How long opening the document and its first window took, which is not a keystroke.
   */
  readonly openMs: number;
}

/**
 * A queue of the messages a window sends, read one at a time with a time limit.
 */
class Messages {
  readonly #waiting: ((message: ContentWindowMessage) => void)[] = [];
  readonly #held: ContentWindowMessage[] = [];

  /**
   * Takes in a message a window sent.
   */
  push(message: ContentWindowMessage): void {
    const waiting = this.#waiting.shift();
    if (waiting === undefined) this.#held.push(message);
    else waiting(message);
  }

  /**
   * The next message, in the order they were sent; fails the run after `STEP_TIMEOUT_MS`.
   */
  next(): Promise<ContentWindowMessage> {
    const held = this.#held.shift();
    if (held !== undefined) return Promise.resolve(held);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new TimeoutError({ message: "the window sent no message in time" })),
        STEP_TIMEOUT_MS,
      );
      this.#waiting.push((message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
  }
}

/**
 * Whether `message` is a patch, which a keystroke's change comes back as.
 */
function isPatch(message: ContentWindowMessage): boolean {
  return message.kind === "patch";
}

/**
 * Types `count` keystrokes into cells of rows in the window, one every `KEYSTROKE_GAP_MS`, and
 * answers the time each took from its edit to the patch that carried it.
 */
async function type(
  pool: ContentPool,
  token: string,
  document: string,
  messages: Messages,
  visible: readonly string[],
  first: number,
  count: number,
): Promise<number[]> {
  const times: number[] = [];
  // Each keystroke types a text no cell held before, or the cell is unchanged and sends no patch.
  for (let index = first; index < first + count; index++) {
    // Each keystroke sets the name of one of the rows the window shows, as typing into a cell does.
    const row = visible[index % visible.length] ?? "";
    const at = performance.now();
    const answer = await pool.edit(token, document, "tables", [
      { operation: "set", root: "cells", key: `${row}.name`, value: `typed ${index}` },
    ]);
    if (!answer.ok) throw answer.error;
    // Messages that are not patches (none are expected) are passed over.
    let message = await messages.next();
    while (!isPatch(message)) message = await messages.next();
    times.push(performance.now() - at);
    await new Promise((resolve) => setTimeout(resolve, KEYSTROKE_GAP_MS));
  }
  return times;
}

/**
 * Opens a document of `rows` rows on a content worker and its sorted window, types `keystrokes`
 * keystrokes into it and answers the readings.
 */
export async function measureKeystrokes(
  keystrokes: number = KEYSTROKES,
  rows: number = DATASET_ROWS,
): Promise<KeystrokeReadings> {
  const state = seededDocument(rows).exportSince(null);
  const specification: ThreadSpecification = { ...CONTENT_THREAD, module: WORKER_URL };
  const pool = await ContentPool.start(1, () => startThread(specification, PATHS));
  const document = newId();
  const board = newId();
  const messages = new Messages();
  const opening = performance.now();
  try {
    await pool.open(board, {
      document,
      type: ROWS_TYPE.type,
      state,
      installed: 1,
      floor: 0,
      window: true,
    });
    const close = pool.window({ board, document, block: "t1" }, WINDOW, (message) => {
      messages.push(message);
    });
    const first = await messages.next();
    if (first.kind !== "window") {
      throw new InvalidOperationError({ message: `the first message was ${first.kind}` });
    }
    const openMs = performance.now() - opening;
    const visible = first.window.rows.map((row) => row.id);
    if (visible.length === 0) {
      throw new InvalidOperationError({ message: "the first window held no rows" });
    }
    const token = await pool.grant(document, board, { id: "person", agent: false });
    // A warm-up, so the measured keystrokes are not the first of the worker.
    await type(pool, token, document, messages, visible, 0, WARM_UP);
    const times = (await type(pool, token, document, messages, visible, WARM_UP, keystrokes))
      .sort((one, other) => one - other);
    close();
    return {
      rows,
      keystrokes,
      p50Ms: roundToTenth(percentile(times, 50)),
      p95Ms: roundToTenth(percentile(times, 95)),
      maxMs: roundToTenth(percentile(times, 100)),
      openMs: roundToTenth(openMs),
    };
  } finally {
    pool.close();
  }
}

/**
 * The budgets a run misses, in words: its 95th percentile against `canvas.keystroke`.
 */
export function checkBudgets(file: unknown, readings: KeystrokeReadings): string[] {
  return missedBudgets(file, [{ id: BUDGET_ID, value: readings.p95Ms }]);
}

if (import.meta.main) {
  const asked = Number(Deno.args[0] ?? String(KEYSTROKES));
  const readings = await measureKeystrokes(
    Number.isInteger(asked) && asked > 0 ? asked : KEYSTROKES,
  );
  printTable([readings]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...readings }));
  const misses = checkBudgets(await readBudgetsFile(), readings);
  reportMisses(misses);
  if (enforcedFailure(misses, Deno.args)) Deno.exit(1);
}
