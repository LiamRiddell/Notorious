/**
 * @module
 * The first-render benchmark (#1723, ADR-0434, ADR-0414 §10), `deno task benchmark:first-render`.
 * It holds what is built today to the first-render budgets:
 *
 * - `board.first-paint.1k-blocks`, `board.first-paint.10k-blocks.cold` and `.loaded`: the core's
 *   share of a board's first paint from its format 3 index, a board made through the model
 *   (`firstPaintOf`: `boxes` read once, culled to the view, the view's blocks read, the rest as
 *   tiles), cold (the snapshot imported first) and loaded (already imported), p95; and
 *   `board.boxes.read.10k-blocks`, `boxes` read once from a board just imported.
 * - `canvas.zoom-out.200-tables.loads` and `.frame`: 200 pointed tables zoomed out below
 *   `CLOSE_ZOOM` and panned. No load may start, and the page's per-frame work for them (the
 *   content holder's frame and each table's skeleton bars) is held at p99.
 * - `block.skeleton.frames` and `canvas.stream.longest-frame`: a pan across pointed blocks at the
 *   close level while their content streams in, four at a time, each answered a few frames after
 *   it is asked. A frame in which a block in view has neither its skeleton's bars nor its content
 *   is counted, and the longest frame of the streaming's own work is held.
 *
 * The frame budgets measure the content loading's own share of a frame. The scene's drawing joins
 * them once pointed blocks are on the board (the pointer, #1663), and the Storybook probe then
 * measures the drawn frame. The table budgets are held by `deno task benchmark:table-windows`,
 * and the dataset view's by `deno task benchmark:datasets`.
 *
 * `--blocks=<n>` sets the larger board (10,000 by default), `--delay=<ms>` adds that much work to
 * every measured step, so a run shows each budget failing past its limit, and `--enforce` stops
 * with code 1 on a miss.
 */
import "#sticky-kind";
import "#every-plugin-model";
import { Board, CrdtDocument, firstPaintOf, readBoxes, seededRandom } from "@notorious/model";
import { loroOf } from "../packages/model/src/crdt.ts";
// The parts are read from their files, not the packages' entries, which bring the page's DOM types.
import type { ContentLoadRequest } from "../packages/canvas/src/contentLoads.ts";
import { type PointedBlock, PointedContent } from "../packages/canvas/src/pointedContent.ts";
import { skeletonBars } from "../packages/ui/src/skeleton.ts";
import { ArgumentError } from "@notorious/validation/errors";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { MIDDLE_VIEW } from "./contentData.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * How many times each first paint is measured for its p95.
 */
export const PAINT_RUNS = 7;

/**
 * How many frames each pan runs.
 */
export const PAN_FRAMES = 240;

/**
 * How many frames a load waits before its content arrives, as a document actor answering in a few
 * frames would.
 */
export const ANSWER_FRAMES = 3;

/**
 * The budgets another benchmark holds, by id: the table windows' (`table.window.filled`,
 * `table.scroll.50k-rows` and `table.page.memory`), which read a 50,000-row dataset through the
 * page's content host (#1754) and so run apart from the board's first paint.
 */
export const HELD_ELSEWHERE: Readonly<Record<string, string>> = Object.freeze({
  "table.window.filled.cold": "deno task benchmark:table-windows",
  "table.window.filled.warm": "deno task benchmark:table-windows",
  "table.scroll.50k-rows": "deno task benchmark:table-windows",
  "table.page.memory": "deno task benchmark:table-windows",
});

/**
 * What a run measured, each in its budget's unit.
 */
export interface Readings {
  readonly paint1kMs: number;
  readonly paintColdMs: number;
  readonly paintLoadedMs: number;
  /**
   * `boxes` of the larger board read once, cold (ADR-0414 §1: 40 ms at 10,000 blocks).
   */
  readonly boxesReadMs: number;
  readonly zoomOutLoads: number;
  readonly zoomOutFrameMs: number;
  readonly emptySkeletonFrames: number;
  readonly streamLongestMs: number;
}

/**
 * Holds `milliseconds` of the thread, standing in for work a fault injects.
 */
export function busy(milliseconds: number): number {
  const end = performance.now() + Math.max(0, milliseconds);
  // The delay is work on the thread, as a slow step is, not a wait the thread could leave.
  let spins = 0;
  while (performance.now() < end) spins += 1;
  return spins;
}

/**
 * How many of a board's blocks are pointed tables: one in fifty, so the release's goal, a
 * 10,000-block board with 200 pointed blocks, is the larger board.
 */
export function pointedBlocksIn(blocks: number): number {
  return Math.floor(blocks / 50);
}

/**
 * An asset id for the pointed table at `index`: 26 characters of Crockford base 32.
 */
function assetOf(index: number): string {
  return `A${index.toString(32).toUpperCase().padStart(25, "0")}`.replaceAll("I", "1")
    .replaceAll("L", "1").replaceAll("O", "0").replaceAll("U", "V");
}

/**
 * A board of `blocks` notes and stickies made through the model, as the app makes them, spread
 * over 20,000 by 20,000 board units, as its document's snapshot, with `pointed` of them tables
 * that point at a dataset document (a block's whole record is its box, kind and pointer; the
 * datasets themselves are the vault's and a first paint never reads them).
 */
export function boardSnapshot(blocks: number, pointed = pointedBlocksIn(blocks)): Uint8Array {
  const random = seededRandom(1723);
  const board = Board.create();
  // Every `gap`th block is a pointed table, so the pointed blocks spread over the whole board.
  const gap = pointed > 0 && blocks >= pointed ? Math.floor(blocks / pointed) : 0;
  for (let index = 0; index < blocks; index++) {
    const table = gap > 0 && index % gap === 0 && index / gap < pointed;
    board.addBlock({
      id: `b${index.toString(36).padStart(8, "0")}`,
      kind: table ? "table" : index % 3 === 0 ? "sticky" : "note",
      x: Math.floor(random() * 20_000),
      y: Math.floor(random() * 20_000),
      w: table ? 320 : 200,
      h: table ? 240 : 120,
      ...(table ? { content: { asset: assetOf(index) } } : {
        text: "the quick brown fox jumps over the lazy dog",
      }),
    });
    if ((index + 1) % 500 === 0) board.commit("blocks");
  }
  board.commit("blocks");
  return board.document.exportSnapshot();
}

/**
 * The p95 of the cold and the loaded first paint of a `blocks`-block board, with `delayMs` added
 * to each paint, and of `boxes` read once cold: the snapshot imported, `boxes` read whole, culled
 * to the view, the view's blocks read and the rest handed on as tiles (`firstPaintOf`).
 */
export function measureFirstPaint(
  blocks: number,
  delayMs = 0,
  runs = PAINT_RUNS,
): {
  readonly coldMs: number;
  readonly loadedMs: number;
  readonly boxesMs: number;
  readonly inView: number;
} {
  const bytes = boardSnapshot(blocks);
  const cold: number[] = [];
  const loaded: number[] = [];
  const boxes: number[] = [];
  let inView = 0;
  for (let run = 0; run < runs; run++) {
    // Cold: the board opened from its snapshot, then painted; loaded: painted again.
    const started = performance.now();
    const document = CrdtDocument.create();
    document.import(bytes);
    const board = Board.open(document);
    inView = firstPaintOf(board, MIDDLE_VIEW).blocks.length;
    busy(delayMs);
    cold.push(performance.now() - started);
    const again = performance.now();
    firstPaintOf(board, MIDDLE_VIEW);
    busy(delayMs);
    loaded.push(performance.now() - again);
    // `boxes` alone, read once from a board just imported.
    const fresh = CrdtDocument.create();
    fresh.import(bytes);
    const read = performance.now();
    readBoxes(loroOf(fresh));
    boxes.push(performance.now() - read);
  }
  const p95 = (times: number[]) => percentile([...times].sort((left, right) => left - right), 95);
  return {
    coldMs: roundToTenth(p95(cold)),
    loadedMs: roundToTenth(p95(loaded)),
    boxesMs: roundToTenth(p95(boxes)),
    inView,
  };
}

/**
 * `count` pointed tables of 320 by 240 laid out on a grid `spacing` apart.
 */
export function pointedTables(count: number, spacing = 400): PointedBlock[] {
  const across = Math.max(1, Math.ceil(Math.sqrt(count)));
  const tables: PointedBlock[] = [];
  for (let index = 0; index < count; index++) {
    tables.push({
      id: `t${index}`,
      x: (index % across) * spacing,
      y: Math.floor(index / across) * spacing,
      w: 320,
      h: 240,
      selected: false,
      editing: false,
      pinned: false,
    });
  }
  return tables;
}

/**
 * One frame of the page's content work: the holder's frame, then the skeleton's bars of every
 * block in view whose content is not in. Answers how many blocks in view had nothing to draw.
 */
function contentFrame(
  content: PointedContent<string>,
  view: { x: number; y: number; w: number; h: number },
  zoom: number,
  frame: number,
  blocks: readonly PointedBlock[],
): number {
  content.frame(view, zoom, frame, blocks);
  let empty = 0;
  for (const block of blocks) {
    const meets = block.x < view.x + view.w && block.x + block.w > view.x &&
      block.y < view.y + view.h && block.y + block.h > view.y;
    if (!meets || content.state(block.id).kind === "loaded") continue;
    const bars = skeletonBars({ shape: "rows", width: block.w, height: block.h, count: 12 });
    if (bars.length === 0) empty += 1;
  }
  return empty;
}

/**
 * A pan of `frames` frames across 200 pointed tables at zoom 0.2, below `CLOSE_ZOOM`: how many
 * loads were asked for, and the p99 of the content work a frame, with `delayMs` added to each.
 */
export function measureZoomOut(
  delayMs = 0,
  frames = PAN_FRAMES,
): { readonly loads: number; readonly frameP99Ms: number } {
  let loads = 0;
  const content = new PointedContent<string>({
    timers: { after: () => () => {} },
    load: () => {
      loads += 1;
      return new Promise<string>(() => {});
    },
  });
  const tables = pointedTables(200);
  const times: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    const started = performance.now();
    const view = { x: frame * 20, y: 0, w: 9600, h: 5400 };
    contentFrame(content, view, 0.2, frame, tables);
    busy(delayMs);
    times.push(performance.now() - started);
  }
  content.dispose();
  return {
    loads,
    frameP99Ms: roundToTenth(percentile(times.sort((left, right) => left - right), 99)),
  };
}

/**
 * A pan at the close level across pointed blocks whose content arrives `ANSWER_FRAMES` frames
 * after it is asked: the frames in which a block in view had nothing to draw, and the longest
 * frame of the content work, with `delayMs` added to each.
 */
export async function measureStreaming(
  delayMs = 0,
  frames = PAN_FRAMES,
): Promise<{ readonly emptyFrames: number; readonly longestMs: number; readonly filled: number }> {
  const waiting: { readonly request: ContentLoadRequest; readonly due: number }[] = [];
  let frame = 0;
  const answers = new Map<string, (value: string) => void>();
  const content = new PointedContent<string>({
    timers: { after: () => () => {} },
    load: (request) =>
      new Promise<string>((answer) => {
        waiting.push({ request, due: frame + ANSWER_FRAMES });
        answers.set(request.id, answer);
      }),
  });
  const blocks = pointedTables(200, 500);
  let emptyFrames = 0;
  let longest = 0;
  for (frame = 0; frame < frames; frame++) {
    // The answers due this frame arrive before it is drawn.
    for (const due of waiting.filter((each) => each.due <= frame)) {
      waiting.splice(waiting.indexOf(due), 1);
      if (!due.request.signal.aborted) answers.get(due.request.id)?.("rows");
    }
    await Promise.resolve();
    const started = performance.now();
    const view = { x: frame * 25, y: 0, w: 1920, h: 1080 };
    if (contentFrame(content, view, 1, frame, blocks) > 0) emptyFrames += 1;
    busy(delayMs);
    longest = Math.max(longest, performance.now() - started);
  }
  const filled = content.held();
  content.dispose();
  return { emptyFrames, longestMs: roundToTenth(longest), filled };
}

/**
 * The budgets the readings miss.
 */
export function checkBudgets(file: unknown, readings: Readings): string[] {
  return missedBudgets(file, [
    { id: "board.first-paint.1k-blocks", value: readings.paint1kMs },
    { id: "board.first-paint.10k-blocks.cold", value: readings.paintColdMs },
    { id: "board.first-paint.10k-blocks.loaded", value: readings.paintLoadedMs },
    { id: "board.boxes.read.10k-blocks", value: readings.boxesReadMs },
    { id: "canvas.zoom-out.200-tables.loads", value: readings.zoomOutLoads },
    { id: "canvas.zoom-out.200-tables.frame", value: readings.zoomOutFrameMs },
    { id: "block.skeleton.frames", value: readings.emptySkeletonFrames },
    { id: "canvas.stream.longest-frame", value: readings.streamLongestMs },
  ]);
}

/**
 * The value of `--name=<number>` in `args`, or `fallback`; refused when it is not a number at
 * or above zero.
 */
export function numberOption(args: readonly string[], name: string, fallback: number): number {
  const given = args.find((arg) => arg.startsWith(`--${name}=`));
  if (given === undefined) return fallback;
  const value = Number(given.slice(name.length + 3));
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new ArgumentError({ message: `--${name} must be a number from 0 to 1,000,000` });
  }
  return value;
}

/**
 * Runs every measurement and answers the readings.
 */
export async function run(blocks: number, delayMs: number): Promise<Readings> {
  const small = measureFirstPaint(1_000, delayMs);
  const large = measureFirstPaint(blocks, delayMs);
  const zoomOut = measureZoomOut(delayMs);
  const streaming = await measureStreaming(delayMs);
  // The tables print every figure; the readings are what the budgets hold.
  printTable([
    {
      scenario: "first paint, 1,000 blocks",
      coldMs: small.coldMs,
      loadedMs: small.loadedMs,
      boxesMs: small.boxesMs,
    },
    {
      scenario: `first paint, ${blocks.toLocaleString("en-US")} blocks`,
      coldMs: large.coldMs,
      loadedMs: large.loadedMs,
      boxesMs: large.boxesMs,
    },
  ]);
  printTable([{
    zoomOutLoads: zoomOut.loads,
    zoomOutFrameP99Ms: zoomOut.frameP99Ms,
    streamEmptyFrames: streaming.emptyFrames,
    streamLongestMs: streaming.longestMs,
    streamFilled: streaming.filled,
  }]);
  return {
    paint1kMs: small.coldMs,
    paintColdMs: large.coldMs,
    paintLoadedMs: large.loadedMs,
    boxesReadMs: large.boxesMs,
    zoomOutLoads: zoomOut.loads,
    zoomOutFrameMs: zoomOut.frameP99Ms,
    emptySkeletonFrames: streaming.emptyFrames,
    streamLongestMs: streaming.longestMs,
  };
}

if (import.meta.main) {
  const blocks = numberOption(Deno.args, "blocks", 10_000);
  const delayMs = numberOption(Deno.args, "delay", 0);
  const readings = await run(blocks, delayMs);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, readings }));
  const misses = checkBudgets(await readBudgetsFile(), readings);
  for (const [id, held] of Object.entries(HELD_ELSEWHERE)) printLine(`held by ${held}: ${id}`);
  if (Deno.args.includes("--enforce")) reportMisses(misses);
  else for (const miss of misses) printLine(`over budget: ${miss}`);
}
