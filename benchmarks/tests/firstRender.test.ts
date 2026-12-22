/**
 * @module
 * The first-render benchmark (#1723): each measurement runs small and reads what it should, and
 * each budget fails when an injected delay pushes its reading past the limit. Hostile: options
 * that are not numbers, negative or huge.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { Board, CrdtDocument } from "@notorious/model";
import { readBudgetsFile } from "../budgetCheck.ts";
import {
  boardSnapshot,
  checkBudgets,
  HELD_ELSEWHERE,
  measureFirstPaint,
  measureStreaming,
  measureZoomOut,
  numberOption,
  pointedBlocksIn,
  pointedTables,
  type Readings,
} from "../firstRender.ts";

/**
 * Readings that meet every budget.
 */
const QUIET: Readings = {
  paint1kMs: 5,
  paintColdMs: 30,
  paintLoadedMs: 10,
  boxesReadMs: 5,
  zoomOutLoads: 0,
  zoomOutFrameMs: 1,
  emptySkeletonFrames: 0,
  streamLongestMs: 1,
};

Deno.test("first render: a first paint reads the view's blocks, cold and loaded", () => {
  const paint = measureFirstPaint(1_000, 0, 2);
  assert(paint.inView > 0);
  assert(Number.isFinite(paint.coldMs) && Number.isFinite(paint.loadedMs));
  assert(Number.isFinite(paint.boxesMs));
});

Deno.test("first render: 200 tables zoomed out load nothing", () => {
  assertEquals(measureZoomOut(0, 30).loads, 0);
});

Deno.test("first render: streaming fills blocks and no frame draws a block empty", async () => {
  const streaming = await measureStreaming(0, 60);
  assertEquals(streaming.emptyFrames, 0);
  assert(streaming.filled > 0);
});

Deno.test("first render: quiet readings meet every budget", async () => {
  assertEquals(checkBudgets(await readBudgetsFile(), QUIET), []);
});

Deno.test("first render: each budget fails when an injected delay pushes it past", async () => {
  const file = await readBudgetsFile();
  // Each measurement is run short with 20 ms of work added to every frame, and 420 to a paint.
  const zoomOut = measureZoomOut(20, 5);
  const streaming = await measureStreaming(20, 5);
  const paint = measureFirstPaint(1_000, 420, 1);
  // The counts cannot be pushed by time, so a block drawn empty and a load are put in by hand.
  const misses = checkBudgets(file, {
    paint1kMs: paint.coldMs,
    paintColdMs: paint.coldMs,
    paintLoadedMs: paint.loadedMs,
    boxesReadMs: paint.coldMs,
    zoomOutLoads: 1,
    zoomOutFrameMs: zoomOut.frameP99Ms,
    emptySkeletonFrames: 1,
    streamLongestMs: streaming.longestMs,
  });
  for (
    const id of [
      "board.first-paint.1k-blocks",
      "board.first-paint.10k-blocks.cold",
      "board.first-paint.10k-blocks.loaded",
      "board.boxes.read.10k-blocks",
      "canvas.zoom-out.200-tables.loads",
      "canvas.zoom-out.200-tables.frame",
      "block.skeleton.frames",
      "canvas.stream.longest-frame",
    ]
  ) {
    assert(misses.some((miss) => miss.startsWith(`${id}:`)), `${id} fails past its limit`);
  }
});

Deno.test("first render: a reading that is not a number is a miss, never a pass", async () => {
  const misses = checkBudgets(await readBudgetsFile(), { ...QUIET, paintColdMs: Number.NaN });
  assert(misses.some((miss) => miss.includes("board.first-paint.10k-blocks.cold")));
});

Deno.test("first render: every budget held elsewhere is in the budgets file", async () => {
  const file = JSON.stringify(await readBudgetsFile());
  for (const id of Object.keys(HELD_ELSEWHERE)) assert(file.includes(`"${id}"`), id);
});

Deno.test("first render: options that are not numbers from 0 to 1,000,000 are refused", () => {
  assertEquals(numberOption(["--blocks=5000"], "blocks", 10), 5000);
  assertEquals(numberOption([], "blocks", 10), 10);
  for (const bad of ["--blocks=x", "--blocks=-1", "--blocks=1e9", "--blocks=Infinity"]) {
    assertThrows(() => numberOption([bad], "blocks", 10), ArgumentError);
  }
  assertEquals(pointedTables(0), []);
});

Deno.test("first render: the larger board carries one pointed table in fifty, each with its pointer", () => {
  assertEquals(pointedBlocksIn(10_000), 200);
  assertEquals(pointedBlocksIn(10), 0);
  const document = CrdtDocument.create();
  document.import(boardSnapshot(1_000));
  const blocks = [...Board.open(document).blocks().values()];
  const pointed = blocks.filter((block) => block.content !== undefined);
  assertEquals(blocks.length, 1_000);
  assertEquals(pointed.length, 20);
  assert(pointed.every((block) => block.kind === "table"));
  assertEquals(boardSnapshot(100, 0).byteLength > 0, true);
});
