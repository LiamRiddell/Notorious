/**
 * @module
 * The ghost drag and auto pan reading of the probe (../scripts/ghostDragProbe.ts, #3444): the
 * pointer's hold point stays inside the board's edge band and sways, the page's answers are read
 * without trust, and a reading counts only when the board held 10,000 blocks, the ghost was drawn over
 * it, the view panned and the refresh rate held still.
 */
import { assert, assertEquals } from "@std/assert";
import { EDGE_BAND } from "../../packages/app/src/railEdgePan.ts";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  DRAG_BOXES,
  dragBoxes,
  EDGE_INSET,
  GHOST_DRAG_BUDGET,
  GHOST_DRAG_MINIMUM_BLOCKS,
  GHOST_STATE,
  type GhostDragMeasurement,
  ghostDragReport,
  ghostState,
  holdPoint,
  refusalOf,
} from "../scripts/ghostDragProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(
    new URL("../../benchmarks/budgets.json", import.meta.url),
  ),
);

/**
 * The probe's screen.
 */
const VIEWPORT = { width: 1280, height: 800 };

/**
 * The statistics of a run at `lowestFps`.
 */
function frames(lowestFps: number) {
  return {
    frames: 180,
    durationMs: 3_000,
    meanFps: 60,
    lowestFps,
    p95FrameMs: 17,
    p99FrameMs: 18,
    longestFrameMs: 20,
  };
}

/**
 * A drag that counts: 10,000 blocks, a ghost over the board, a pan of 2,400 pixels, a steady rate.
 */
function counted(lowestFps: number): GhostDragMeasurement {
  return {
    blocks: 10_000,
    ghostOverBoard: true,
    frames: frames(lowestFps),
    travel: { panPixels: 2_400, zoomFactor: 1, samples: 180 },
    rate: {
      startHz: 60,
      endHz: 60,
      startRenderer: "ANGLE (Direct3D11)",
      endRenderer: "ANGLE (Direct3D11)",
    },
  };
}

/**
 * Whether the report of `run` passes.
 */
function passes(
  run: GhostDragMeasurement,
  budgets: unknown = BUDGETS,
): boolean {
  const budget = ghostDragReport(budgets, run, VIEWPORT)["budget"];
  return typeof budget === "object" && budget !== null &&
    Reflect.get(budget, "passes") === true;
}

Deno.test("ghost drag probe: it is held to the largest board's budget, 60 fps at least, at 10,000 blocks", () => {
  assertEquals(GHOST_DRAG_BUDGET, "canvas.pan-zoom.fps");
  assertEquals(budgetOf(BUDGETS, GHOST_DRAG_BUDGET)?.limit, 60);
  assertEquals(budgetOf(BUDGETS, GHOST_DRAG_BUDGET)?.kind, "min");
  assertEquals(GHOST_DRAG_MINIMUM_BLOCKS, 10_000);
  assert(
    GHOST_STATE.includes("data-rail-ghost") &&
      DRAG_BOXES.includes("data-tool='sticky'"),
  );
});

Deno.test("ghost drag probe: the hold point stays inside the band at every moment and sways", () => {
  const box = { right: 1_280, top: 0, bottom: 800 };
  const points = [0, 125, 250, 500, 750, 1_000, 2_999].map((time) => holdPoint(box, time));
  for (const point of points) {
    assert(
      point.x >= box.right - EDGE_BAND && point.x <= box.right,
      `x ${point.x} is in the band`,
    );
    assert(
      point.y > box.top && point.y < box.bottom,
      `y ${point.y} is on the board`,
    );
  }
  assertEquals(points[0], { x: 1_280 - EDGE_INSET, y: 400 });
  assert(
    new Set(points.map((point) => point.y)).size > 3,
    "the pointer moves up and down",
  );
});

Deno.test("ghost drag probe: the hold point refuses an inset outside the band and hostile times", () => {
  const box = { right: 1_000, top: 0, bottom: 600 };
  assertEquals(holdPoint(box, 0, 500).x, 1_000 - EDGE_BAND);
  assertEquals(holdPoint(box, 0, -5).x, 1_000);
  for (const time of NUMERIC_EDGES) {
    const point = holdPoint(box, time);
    assert(
      Number.isFinite(point.x) && Number.isFinite(point.y),
      `time ${time}`,
    );
  }
  const flat = holdPoint({ right: 100, top: 50, bottom: 50 }, 250);
  assertEquals(flat.y, 50);
});

Deno.test("ghost drag probe: the page's answers are read without trust", () => {
  // The page's state answer: a well-formed one is kept, anything else reads as no ghost, no blocks.
  assertEquals(ghostState({ over: "board", blocks: 10_000 }), {
    over: "board",
    blocks: 10_000,
  });
  const refused: unknown[] = [
    undefined,
    null,
    "state",
    [],
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
    ...TEXT_EDGES.map((text) => ({ over: 7, blocks: text })),
  ];
  for (const value of refused) {
    assertEquals(ghostState(value), { over: null, blocks: 0 });
  }
  assertEquals(ghostState({ over: "board", blocks: Number.NaN }).blocks, 0);
  assertEquals(ghostState({ over: "board", blocks: -3 }).blocks, 0);

  // The drag's rectangles: a good answer is kept; missing, non-finite and upside down ones are not.
  const good = {
    from: { x: 20, y: 90 },
    board: { left: 0, right: 1_280, top: 0, bottom: 800 },
  };
  assertEquals(dragBoxes(good), good);
  const bad: unknown[] = [
    undefined,
    null,
    "boxes",
    {},
    { ...good, from: null },
    { ...good, board: { ...good.board, right: 0 } },
    { ...good, board: { ...good.board, bottom: -1 } },
    ...NUMERIC_EDGES.filter((value) => !Number.isFinite(value)).map((
      value,
    ) => ({
      ...good,
      from: { x: value, y: 1 },
    })),
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: good })),
  ];
  for (const value of bad) assertEquals(dragBoxes(value), null);
});

Deno.test("ghost drag probe: a drag passes at 60 fps and fails below it", () => {
  assert(passes(counted(144)));
  assert(passes(counted(60)), "the limit itself holds");
  assert(!passes(counted(59.9)), "a second under the limit");
  assert(!passes(counted(0)));
});

Deno.test("ghost drag probe: a drag that did not happen is refused and never passes", () => {
  const good = counted(144);
  assertEquals(refusalOf(good, VIEWPORT), null);
  const refused: GhostDragMeasurement[] = [
    { ...good, blocks: 9_999 },
    { ...good, ghostOverBoard: false },
    { ...good, frames: undefined },
    { ...good, travel: null },
    { ...good, travel: { panPixels: 10, zoomFactor: 1, samples: 180 } },
    { ...good, rate: { ...good.rate, endHz: 120 } },
    { ...good, rate: { ...good.rate, startRenderer: null } },
  ];
  for (const run of refused) {
    assert(refusalOf(run, VIEWPORT) !== null);
    assert(!passes(run));
  }
});

Deno.test("ghost drag probe: a missing budget or a viewport that is no size never passes", () => {
  for (
    const budgets of [undefined, null, {}, { budgets: [] }, {
      budgets: [{ id: "x" }],
    }]
  ) {
    const budget = ghostDragReport(budgets, counted(144), VIEWPORT)["budget"];
    assert(
      typeof budget === "object" && budget !== null && Reflect.get(budget, "passes") === false,
    );
  }
  assert(refusalOf(counted(144), { width: Number.NaN, height: 800 }) !== null);
  assert(refusalOf(counted(144), { width: 0, height: 0 }) !== null);
});
