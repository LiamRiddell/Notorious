/**
 * @module
 * The table windows benchmark (#1723): each measurement runs small and reads what it should, the
 * scroller never holds more than the windows in view and the one ahead, and each budget fails
 * when an injected delay pushes its reading past the limit. Hostile: a transport that refuses
 * every window and a reading that is not a number.
 */
import { assert, assertEquals } from "@std/assert";
import { ContentQueryEngine, CrdtDocument } from "@notorious/model";
import { DATASET } from "@notorious/plugin-tables/model";
import { ContentWindowScroller } from "@notorious/plugins";
import { readBudgetsFile } from "../budgetCheck.ts";
import {
  checkBudgets,
  engineTransport,
  heldByScroller,
  MAX_HELD_WINDOWS,
  measureFirstWindow,
  measureScroll,
  type Observations,
  type Readings,
  tableSnapshot,
  VIEW_FIELDS,
  WINDOW_ROWS,
} from "../tableWindows.ts";

/**
 * Readings that meet every budget.
 */
const QUIET: Readings = {
  windowColdMs: 20,
  windowWarmMs: 1,
  scrollLongestMs: 1,
  pageMemoryMb: 0,
};

/**
 * What a clean run saw.
 */
const CLEAN: Observations = { engineLongestMs: 5, mostWindowsHeld: 3, failed: 0 };

Deno.test("table windows: the first window arrives whole, cold and warm", async () => {
  const snapshot = tableSnapshot(2_000);
  const first = await measureFirstWindow(snapshot, 2, 0);
  assertEquals(first.failed, 0);
  assert(Number.isFinite(first.coldMs) && Number.isFinite(first.warmMs));
});

Deno.test("table windows: a scroll draws every window and holds only those in view and one ahead", async () => {
  const snapshot = tableSnapshot(2_000);
  const scroll = await measureScroll(snapshot, 2_000, 10, 0);
  assertEquals(scroll.failed, 0);
  assert(scroll.mostWindowsHeld >= 1 && scroll.mostWindowsHeld <= MAX_HELD_WINDOWS);
});

Deno.test("table windows: the scroller's rows are read through the content host in the view's order", async () => {
  const snapshot = tableSnapshot(1_000);
  const document = CrdtDocument.create();
  document.import(snapshot);
  const engine = new ContentQueryEngine(document, DATASET);
  const scroller = new ContentWindowScroller(
    engineTransport(engine, 0, [], []),
    { fields: VIEW_FIELDS },
    { windowSize: WINDOW_ROWS },
  );
  scroller.show(0, 30);
  for (let turn = 0; turn < 100 && scroller.inFlight > 0; turn++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  assertEquals(scroller.total, 1_000);
  assert(scroller.row(0) !== undefined && scroller.row(29) !== undefined);
  assertEquals(scroller.row(0)?.values.length, VIEW_FIELDS.length);
  scroller.dispose();
  engine.dispose();
});

Deno.test("table windows: what the scroller holds is flat in the row count", async () => {
  const small = await heldByScroller(tableSnapshot(1_000), 1_000);
  const large = await heldByScroller(tableSnapshot(4_000), 4_000);
  assert(Number.isFinite(small) && Number.isFinite(large));
  // Without the collector exposed (`--v8-flags=--expose-gc`, which the task sets) the heap reads
  // are not exact, so only a run that has it holds the difference to the budget.
  if (typeof Reflect.get(globalThis, "gc") === "function") {
    assert(large - small < 5, `${large} MB against ${small} MB`);
  }
});

Deno.test("table windows: quiet readings meet every budget", async () => {
  assertEquals(checkBudgets(await readBudgetsFile(), QUIET, CLEAN), []);
});

Deno.test("table windows: each budget fails when an injected delay pushes it past", async () => {
  const file = await readBudgetsFile();
  const snapshot = tableSnapshot(1_000);
  // 40 ms of work is added to each page step and to the first window's arrival.
  const first = await measureFirstWindow(snapshot, 1, 120);
  const scroll = await measureScroll(snapshot, 1_000, 2, 40);
  const misses = checkBudgets(file, {
    windowColdMs: first.coldMs,
    windowWarmMs: first.warmMs,
    scrollLongestMs: scroll.pageLongestMs,
    // A leak cannot be pushed by time, so the memory is put in by hand.
    pageMemoryMb: 6,
  }, CLEAN);
  for (
    const id of [
      "table.window.filled.cold",
      "table.window.filled.warm",
      "table.scroll.50k-rows",
      "table.page.memory",
    ]
  ) {
    assert(misses.some((miss) => miss.startsWith(`${id}:`)), `${id} fails past its limit`);
  }
});

Deno.test("table windows: a window never drawn and a scroller that hoards windows are misses", async () => {
  const file = await readBudgetsFile();
  assert(
    checkBudgets(file, QUIET, { ...CLEAN, failed: 2 }).some((miss) => miss.includes("not drawn")),
  );
  assert(
    checkBudgets(file, QUIET, { ...CLEAN, mostWindowsHeld: MAX_HELD_WINDOWS + 1 }).some((miss) =>
      miss.includes("more than")
    ),
  );
});

Deno.test("table windows: a reading that is not a number is a miss, never a pass", async () => {
  const misses = checkBudgets(
    await readBudgetsFile(),
    { ...QUIET, scrollLongestMs: Number.NaN },
    CLEAN,
  );
  assert(misses.some((miss) => miss.includes("table.scroll.50k-rows")));
});
