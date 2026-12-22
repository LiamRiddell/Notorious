/**
 * @module
 * The table windows benchmark (#1723, ADR-0414 §9, ADR-0434), `deno task benchmark:table-windows`.
 * A dataset of 50,000 rows (1,000,000 cells, the document's cap) is read the way a pointed table's
 * view reads it: through the page's own `ContentHost` and `ContentWindowScroller` over a transport
 * that answers from the content worker's query engine.
 *
 * - `table.window.filled.cold` and `.warm`: a pointed table's first window (what
 *   `windowedRowsLoad` asks for: 60 rows, six fields, in the view's order, through the same
 *   `createContentHost`; the app's file is not imported since it brings the page's DOM types) from the load being asked to the window being in the
 *   host, on a document just opened from its snapshot and again once the engine has read its rows,
 *   p95.
 * - `table.scroll.50k-rows`: the scroller shows the table one window at a time from the first row
 *   to the last, then jumps to a hundred places. The longest slice the page runs on its own
 *   thread (`show` and each window's arrival folded into the host and told to the listeners) is
 *   held; the engine's answer runs in the content worker, so it is printed beside it, not held.
 *   The windows held never exceed the ones in view and the one ahead.
 * - `table.page.memory`: what the scroller holds once it has shown the whole of a table of 50,000
 *   rows, less what it holds for one of 5,000 rows: flat in the row count (needs `--expose-gc`,
 *   which the task sets).
 *
 * `--delay=<ms>` adds that much work to every measured step so a run shows each budget failing
 * past its limit, `--rows=<n>` sets the larger table, and `--enforce` stops with code 1 on a miss.
 */
import "#sticky-kind";
import {
  ContentQueryEngine,
  CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { DATASET } from "@notorious/plugin-tables/model";
import {
  type ContentHostState,
  type ContentWindowMessage,
  type ContentWindowOpen,
  ContentWindowScroller,
  createContentHost,
} from "@notorious/plugins";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { fillDataset } from "./datasets.ts";
import { busy, numberOption } from "./firstRender.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * The columns each row has: 50,000 rows of them are the 1,000,000 cells a document holds.
 */
export const COLUMNS = 20;

/**
 * The six fields a table's view draws.
 */
export const VIEW_FIELDS: string[] = ["c0", "c1", "c2", "c3", "c4", "c5"];

/**
 * How many rows the view shows at once while scrolling.
 */
const VISIBLE_ROWS = 30;

/**
 * The rows a scroller's window holds in this benchmark.
 */
export const WINDOW_ROWS = 100;

/**
 * The most windows a scroller may hold: the ones the visible rows and their overscan fall in, and
 * the one ahead in the scroll direction.
 */
export const MAX_HELD_WINDOWS = 4;

/**
 * The rows a pointed table's first window holds (`FIRST_WINDOW_ROWS` of `windowedRows.ts`).
 */
export const FIRST_WINDOW_ROWS = 60;

/**
 * What a run measured, each in its budget's unit.
 */
export interface Readings {
  readonly windowColdMs: number;
  readonly windowWarmMs: number;
  readonly scrollLongestMs: number;
  readonly pageMemoryMb: number;
}

/**
 * What a run also saw, printed and checked but not held to a budget.
 */
export interface Observations {
  readonly engineLongestMs: number;
  readonly mostWindowsHeld: number;
  readonly failed: number;
}

/**
 * What a scroll saw: the longest slice the page ran, with what else was observed.
 */
export interface ScrollReading extends Observations {
  readonly pageLongestMs: number;
}

/**
 * The snapshot of a dataset of `rows` rows by `COLUMNS` columns.
 */
export function tableSnapshot(rows: number): Uint8Array {
  joinContentType("tables", DATASET);
  const document = createContentDocument(DATASET, 1);
  fillDataset(document, rows, COLUMNS);
  return document.exportSnapshot();
}

/**
 * A document opened from `snapshot` as a content worker opens it.
 */
function opened(snapshot: Uint8Array): CrdtDocument {
  const document = CrdtDocument.create();
  document.import(snapshot);
  return document;
}

/**
 * The page's transport over `engine`: each request is answered by the engine, which the content
 * worker runs, and the message is delivered the way the core hands it to the page. `delayMs` is
 * added to the page's work on each arrival, and `slices` receives how long each arrival ran on
 * the page's thread and `engineMs` how long the engine took.
 */
export function engineTransport(
  engine: ContentQueryEngine,
  delayMs: number,
  slices: number[],
  engineMs: number[],
): ContentWindowOpen {
  let sequence = 0;
  return (request, listener) => {
    let open = true;
    sequence += 1;
    const mine = sequence;
    // The engine runs in the content worker, so its work starts after the page's call returns.
    void Promise.resolve().then(async () => {
      const started = performance.now();
      const answer = await engine.answer(request);
      engineMs.push(performance.now() - started);
      if (!open) return;
      const message: ContentWindowMessage = answer.ok
        ? {
          kind: "window",
          window: {
            sequence: mine,
            start: request.start,
            total: answer.total,
            fields: request.fields,
            rows: answer.rows,
          },
        }
        : { kind: "refused", reason: answer.reason };
      const arrived = performance.now();
      busy(delayMs);
      listener(message);
      slices.push(performance.now() - arrived);
    });
    return () => {
      open = false;
    };
  };
}

/**
 * Resolves once every window the scroller holds has arrived, as the view would draw them.
 */
async function arrived(scroller: ContentWindowScroller): Promise<void> {
  for (let turn = 0; turn < 1_000 && scroller.inFlight > 0; turn++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Times a pointed table's first window cold on a document just opened and warm on the same
 * engine, `rounds` times each, through the host a pointed table's load makes.
 */
export async function measureFirstWindow(
  snapshot: Uint8Array,
  rounds: number,
  delayMs: number,
): Promise<{ readonly coldMs: number; readonly warmMs: number; readonly failed: number }> {
  const colds: number[] = [];
  const warms: number[] = [];
  let failed = 0;
  for (let round = -1; round < rounds; round++) {
    const engine = new ContentQueryEngine(opened(snapshot), DATASET);
    for (const kept of [colds, warms]) {
      const host = createContentHost(engineTransport(engine, delayMs, [], []));
      const started = performance.now();
      const state = await new Promise<ContentHostState>((resolve) => {
        host.subscribe({ fields: VIEW_FIELDS, start: 0, count: FIRST_WINDOW_ROWS }, (next) => {
          if (next.status !== "waiting") resolve(next);
        });
      });
      const took = performance.now() - started;
      if (state.status !== "ready" || state.window.rows.length === 0) failed += 1;
      host.close();
      if (round >= 0) kept.push(took);
    }
    engine.dispose();
  }
  const at = (values: number[]) =>
    roundToTenth(percentile([...values].sort((left, right) => left - right), 95));
  return { coldMs: at(colds), warmMs: at(warms), failed };
}

/**
 * Scrolls a scroller over `rows` rows one window at a time, then to `jumps` places, and answers
 * the longest slice the page ran, the longest the engine took, and the most windows held at once.
 */
export async function measureScroll(
  snapshot: Uint8Array,
  rows: number,
  jumps: number,
  delayMs: number,
): Promise<ScrollReading> {
  // The engine answers as the content worker does; the scroller is the page's, over its transport.
  const engine = new ContentQueryEngine(opened(snapshot), DATASET);
  const slices: number[] = [];
  const engineMs: number[] = [];
  const scroller = new ContentWindowScroller(
    engineTransport(engine, delayMs, slices, engineMs),
    { fields: VIEW_FIELDS },
    { windowSize: WINDOW_ROWS },
  );
  let longest = 0;
  let mostHeld = 0;
  let failed = 0;
  const showAt = async (first: number) => {
    const started = performance.now();
    scroller.show(first, VISIBLE_ROWS);
    busy(delayMs);
    longest = Math.max(longest, performance.now() - started);
    mostHeld = Math.max(mostHeld, scroller.windows.length);
    await arrived(scroller);
    if (scroller.row(first) === undefined) failed += 1;
  };
  for (let first = 0; first < rows; first += WINDOW_ROWS) await showAt(first);
  for (let jump = 0; jump < jumps; jump++) {
    await showAt(Math.floor(Math.random() * (rows - VISIBLE_ROWS)));
  }
  scroller.dispose();
  engine.dispose();
  return {
    pageLongestMs: roundToTenth(Math.max(longest, ...slices)),
    engineLongestMs: roundToTenth(Math.max(0, ...engineMs)),
    mostWindowsHeld: mostHeld,
    failed,
  };
}

/**
 * Collects garbage when the runtime was started with `--expose-gc`.
 */
function collect(): void {
  const collector: unknown = Reflect.get(globalThis, "gc");
  if (typeof collector === "function") Reflect.apply(collector, globalThis, []);
}

/**
 * The bytes the run holds: its heap and the buffers outside it.
 */
function heldBytes(): number {
  collect();
  collect();
  const { heapUsed, external } = Deno.memoryUsage();
  return heapUsed + external;
}

/**
 * What a scroller holds, in megabytes, once it has shown the whole of a table of `rows` rows: the
 * heap with its windows in place less the heap once it lets them go, the engine and document
 * (the content worker's) held throughout.
 */
export async function heldByScroller(snapshot: Uint8Array, rows: number): Promise<number> {
  const engine = new ContentQueryEngine(opened(snapshot), DATASET);
  const scroller = new ContentWindowScroller(
    engineTransport(engine, 0, [], []),
    { fields: VIEW_FIELDS },
    { windowSize: WINDOW_ROWS },
  );
  for (let first = 0; first < rows; first += WINDOW_ROWS) {
    scroller.show(first, VISIBLE_ROWS);
    await arrived(scroller);
  }
  const holding = heldBytes();
  scroller.dispose();
  const released = heldBytes();
  engine.dispose();
  return Math.max(0, holding - released) / 1_048_576;
}

/**
 * How much more the page holds for the table of `rows` rows than for one a tenth of its size.
 */
export async function measureMemory(rows: number): Promise<number> {
  const smallRows = Math.max(1_000, Math.floor(rows / 10));
  const small = tableSnapshot(smallRows);
  const large = tableSnapshot(rows);
  // Three readings of each, the least kept: the collector's timing adds, never takes away.
  const smalls: number[] = [];
  const larges: number[] = [];
  for (let reading = 0; reading < 3; reading++) {
    smalls.push(await heldByScroller(small, smallRows));
    larges.push(await heldByScroller(large, rows));
  }
  return roundToTenth(Math.max(0, Math.min(...larges) - Math.min(...smalls)));
}

/**
 * The budgets the readings miss, and a window the scroller never drew or a scroller that held
 * more windows than the ones in view and the one ahead.
 */
export function checkBudgets(
  file: unknown,
  readings: Readings,
  observed: Observations,
): string[] {
  const misses = missedBudgets(file, [
    { id: "table.window.filled.cold", value: readings.windowColdMs },
    { id: "table.window.filled.warm", value: readings.windowWarmMs },
    { id: "table.scroll.50k-rows", value: readings.scrollLongestMs },
    { id: "table.page.memory", value: readings.pageMemoryMb },
  ]);
  if (observed.failed > 0) misses.push(`${observed.failed} windows were not drawn`);
  if (observed.mostWindowsHeld > MAX_HELD_WINDOWS) {
    misses.push(
      `the scroller held ${observed.mostWindowsHeld} windows, more than ${MAX_HELD_WINDOWS}`,
    );
  }
  return misses;
}

/**
 * Runs every measurement and answers the readings and what else was seen.
 */
export async function run(
  rows: number,
  delayMs: number,
  rounds = 10,
  jumps = 100,
): Promise<{ readonly readings: Readings; readonly observed: Observations }> {
  // One snapshot serves the first window, the scroll and (in a tenth of its size) the memory.
  const snapshot = tableSnapshot(rows);
  const first = await measureFirstWindow(snapshot, rounds, delayMs);
  const scroll = await measureScroll(snapshot, rows, jumps, delayMs);
  const pageMemoryMb = await measureMemory(rows);
  printTable([{
    rows,
    snapshotMb: roundToTenth(snapshot.byteLength / 1_048_576),
    firstWindowColdP95Ms: first.coldMs,
    firstWindowWarmP95Ms: first.warmMs,
    scrollPageLongestMs: scroll.pageLongestMs,
    engineLongestMs: scroll.engineLongestMs,
    mostWindowsHeld: scroll.mostWindowsHeld,
    pageMemoryMb,
  }]);
  return {
    readings: {
      windowColdMs: first.coldMs,
      windowWarmMs: first.warmMs,
      scrollLongestMs: scroll.pageLongestMs,
      pageMemoryMb,
    },
    observed: {
      engineLongestMs: scroll.engineLongestMs,
      mostWindowsHeld: scroll.mostWindowsHeld,
      failed: scroll.failed + first.failed,
    },
  };
}

if (import.meta.main) {
  const rows = numberOption(Deno.args, "rows", 50_000);
  const delayMs = numberOption(Deno.args, "delay", 0);
  const { readings, observed } = await run(rows, delayMs);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, readings, observed }));
  const misses = checkBudgets(await readBudgetsFile(), readings, observed);
  if (Deno.args.includes("--enforce")) reportMisses(misses);
  else for (const miss of misses) printLine(`over budget: ${miss}`);
}
