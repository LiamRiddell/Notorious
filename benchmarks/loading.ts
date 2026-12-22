/**
 * @module
 * The loading benchmark (#160, ADR-0253): ordering a 10,000-block board for its first load, which
 * is the work done before the first block is drawn. `loadOrder` splits the board into what meets
 * the view (and the frames holding it) and the rest by distance from the view's middle. Held to
 * `canvas.load.order.10k-blocks`, one frame (16 ms) at the 95th percentile, so the first frame of
 * a large board's open is never held up by the plan. The slice of blocks put on the board a frame
 * is the scene's (`STAGE_SLICE`), measured in the browser with the other canvas scenarios.
 *
 * It also holds the core's share of showing a board's cached preview within 100 ms of the open
 * (ADR-0264): reading a 256 KB preview file from the app data folder, checking it and encoding it
 * for the page (`canvas.load.preview.read`), at the 95th percentile.
 *
 * Run with `deno task benchmark:loading [rounds]`.
 */
import { encodeBase64 } from "@std/encoding";
import { join } from "@std/path";
import { loadOrder, type Placed } from "../packages/canvas/src/loadOrder.ts";
import { BoardPreviews, FolderPreviewStore } from "../packages/core/src/boardPreview.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";

const ORDER_BUDGET_ID = "canvas.load.order.10k-blocks";
const PREVIEW_BUDGET_ID = "canvas.load.preview.read";

/**
 * The size of the preview file read, in bytes: a busy board's 640 pixel picture.
 */
const PREVIEW_BYTES = 256 * 1024;

/**
 * How many blocks the board holds, laid out in a grid with every tenth block in a frame.
 */
const BLOCKS = 10_000;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 3;

/**
 * One measured run.
 */
export interface LoadingResult {
  readonly blocks: number;
  readonly rounds: number;
  readonly orderP50Ms: number;
  readonly orderP95Ms: number;
  /**
   * Reading and checking a preview file, the median and the 95th percentile.
   */
  readonly previewP50Ms: number;
  readonly previewP95Ms: number;
  /**
   * How many blocks the first stage held, so a run that put everything in it is seen.
   */
  readonly firstStage: number;
}

/**
 * A board of `blocks` in a 100-wide grid, one in ten held by the frame before it.
 */
export function gridBoard(blocks: number): Placed[] {
  return Array.from({ length: blocks }, (_, at) => ({
    id: `b${at}`,
    x: (at % 100) * 300,
    y: Math.floor(at / 100) * 300,
    w: 260,
    h: 220,
    parent: at % 10 === 0 || at < 1 ? null : `b${at - (at % 10)}`,
  }));
}

/**
 * The times of `rounds` orderings of a board of `blocks` for a view at its top left, and the size of
 * the first stage.
 */
export function measureOrder(
  rounds: number,
  blocks = BLOCKS,
): { readonly times: number[]; readonly firstStage: number } {
  const board = gridBoard(blocks);
  const view = { x: 0, y: 0, w: 1_920, h: 1_080 };
  const times: number[] = [];
  let firstStage = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const started = performance.now();
    const order = loadOrder(board, view);
    const took = performance.now() - started;
    firstStage = order.first.length;
    if (round >= 0) times.push(took);
  }
  return { times, firstStage };
}

/**
 * A PNG of 640 by 384 pixels as the core reads it: the header, and filler to `PREVIEW_BYTES`.
 */
function previewPng(): Uint8Array {
  const bytes = new Uint8Array(PREVIEW_BYTES);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, 640);
  new DataView(bytes.buffer).setUint32(20, 384);
  return bytes;
}

/**
 * The times of `rounds` reads of a saved preview from a folder on disk, as the core answers the
 * page: the file read, its header and picture checked, the picture encoded.
 */
export async function measurePreviewRead(rounds: number): Promise<number[]> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-preview-bench-" });
  const vault = "01JB8Q00000000000000000V1T";
  const board = "01JB8Q00000000000000000BRD";
  try {
    // A preview kept in a folder on disk, as the core keeps one.
    const previews = new BoardPreviews(new FolderPreviewStore(join(folder, "previews")));
    const saved = await previews.save(vault, board, {
      look: "light",
      seq: 1,
      area: { x: 0, y: 0, w: 6_400, h: 3_840 },
      width: 640,
      height: 384,
      data: encodeBase64(previewPng()),
    });
    if (!saved) {
      throw new InvalidOperationError({ message: "the benchmark's preview was not kept" });
    }
    // Warm-up rounds run first and are not counted.
    const times: number[] = [];
    for (let round = -WARM_ROUNDS; round < rounds; round++) {
      const started = performance.now();
      const view = await previews.view(vault, board, "light");
      const took = performance.now() - started;
      if (view === null) {
        throw new NotFoundError({ message: "the benchmark's preview was not read" });
      }
      if (round >= 0) times.push(took);
    }
    return times;
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * Runs the measurement `rounds` times.
 */
export async function run(rounds = 30, blocks = BLOCKS): Promise<LoadingResult> {
  const measured = measureOrder(rounds, blocks);
  const read = (await measurePreviewRead(rounds)).sort((left, right) => left - right);
  const sorted = [...measured.times].sort((left, right) => left - right);
  return {
    blocks,
    rounds,
    orderP50Ms: roundToTenth(percentile(sorted, 50)),
    orderP95Ms: roundToTenth(percentile(sorted, 95)),
    previewP50Ms: roundToTenth(percentile(read, 50)),
    previewP95Ms: roundToTenth(percentile(read, 95)),
    firstStage: measured.firstStage,
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed, and one when the first stage
 * held the whole board (the view was not used).
 */
export function checkBudget(file: unknown, result: LoadingResult): string[] {
  const missed = missedBudgets(file, [
    { id: ORDER_BUDGET_ID, value: result.orderP95Ms, unmeasured: "no ordering was measured" },
    {
      id: PREVIEW_BUDGET_ID,
      value: result.previewP95Ms,
      unmeasured: "no preview was read",
    },
  ]);
  return result.firstStage < result.blocks
    ? missed
    : [...missed, `${ORDER_BUDGET_ID}: the first stage held the whole board`];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "30");
  const result = await run(Number.isFinite(rounds) && rounds > 0 ? rounds : 30);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
