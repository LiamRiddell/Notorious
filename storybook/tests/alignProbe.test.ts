/**
 * @module
 * The align probe's report (#1737, ../scripts/alignProbe.ts): a reading counts only when the change
 * really lined 2,000 blocks up on one edge, the lowest frame rate meets `canvas.pan-zoom.fps`, and a
 * page that answers nothing, too few blocks, a board not on one edge, or a budget that is missing
 * never passes.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  ALIGN_BLOCKS,
  ALIGN_STORY,
  aligned,
  type AlignOutcome,
  alignPasses,
  alignReport,
  LEAST_MOVED,
  writeAlignReport,
} from "../scripts/alignProbe.ts";
import { budgetOf, type FrameStatistics } from "../scripts/frameStatistics.ts";
import { PROBE_BUDGET } from "../scripts/performanceProbe/probeSetup.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

/**
 * Frame statistics of a run at `fps`.
 */
function frames(fps: number): FrameStatistics {
  return {
    frames: fps * 2,
    durationMs: 2_000,
    meanFps: fps,
    lowestFps: fps,
    p95FrameMs: 1_000 / fps,
    p99FrameMs: 1_000 / fps,
    longestFrameMs: 1_000 / fps,
  };
}

/**
 * What a whole align reads.
 */
const WHOLE: AlignOutcome = { blocks: ALIGN_BLOCKS, moved: 1_955, edges: 1 };

/**
 * The limit of the budget the glide is held to.
 */
const LIMIT = budgetOf(BUDGETS, PROBE_BUDGET)?.limit ?? Number.NaN;

Deno.test("align probe: the story is the board of 2,000 blocks and the budget the pan and zoom one", () => {
  assertEquals(ALIGN_STORY, "canvas-board--align-board");
  assertEquals(PROBE_BUDGET, "canvas.pan-zoom.fps");
  assert(Number.isFinite(LIMIT) && LIMIT >= 60, "the budget is 60 frames a second or more");
});

Deno.test("align probe: a whole align at the budget's rate passes, below it does not", () => {
  const good = alignReport(BUDGETS, { frames: frames(LIMIT), outcome: WHOLE });
  assertEquals(good["lowestFps"], LIMIT);
  assertEquals(alignPasses({ align: good }), true);
  const slow = alignReport(BUDGETS, { frames: frames(LIMIT - 1), outcome: WHOLE });
  assertEquals(alignPasses({ align: slow }), false);
});

Deno.test("align probe: an align that moved too few blocks, or not onto one edge, counts for nothing", () => {
  for (
    const outcome of [
      { ...WHOLE, moved: LEAST_MOVED - 1 },
      { ...WHOLE, edges: 2 },
      { ...WHOLE, edges: 0 },
      { ...WHOLE, blocks: ALIGN_BLOCKS - 1 },
    ]
  ) {
    assertEquals(aligned({ frames: frames(144), outcome }), false);
    assertEquals(
      alignPasses({ align: alignReport(BUDGETS, { frames: frames(144), outcome }) }),
      false,
    );
  }
});

Deno.test("align probe: a page that answered nothing, or no frames, never passes", () => {
  assertEquals(
    alignPasses({ align: alignReport(BUDGETS, { frames: frames(144), outcome: null }) }),
    false,
  );
  const none = alignReport(BUDGETS, { frames: undefined, outcome: WHOLE });
  assertEquals(none["frames"], null);
  assertEquals(alignPasses({ align: none }), false);
});

Deno.test("align probe: a frame rate that is no number never passes", () => {
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge) && edge >= LIMIT) continue;
    const reading = { frames: { ...frames(144), lowestFps: edge }, outcome: WHOLE };
    assertEquals(alignPasses({ align: alignReport(BUDGETS, reading) }), false);
  }
});

Deno.test("align probe: a missing budget never passes, and a report with no reading is a miss", () => {
  const report = alignReport({ budgets: [] }, { frames: frames(144), outcome: WHOLE });
  assertEquals(report["budget"], null);
  assertEquals(alignPasses({ align: report }), false);
  for (const result of [{}, { align: null }, { align: {} }, { align: { budget: null } }]) {
    assertEquals(alignPasses(result), false);
  }
});

Deno.test("align probe: a report goes under the repository's root, making a folder that is not there", async () => {
  const folder = new URL("../../dist/performance/alignProbeTest/", import.meta.url);
  await Deno.remove(folder, { recursive: true }).catch((error: unknown) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
  try {
    await writeAlignReport("dist/performance/alignProbeTest/nested/reading.json", { align: 1 });
    const written: unknown = JSON.parse(
      await Deno.readTextFile(new URL("nested/reading.json", folder)),
    );
    assertEquals(written, { align: 1 });
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
