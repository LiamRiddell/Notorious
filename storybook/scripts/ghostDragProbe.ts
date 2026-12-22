/**
 * @module
 * The ghost drag and the auto pan at 10,000 blocks (#3444, from #1739, design specification 4.22):
 * a block dragged from the tool rail is carried into the board's 48 pixel edge band, held there for
 * the length of a pan run while the ghost follows the pointer and the view pans toward the edge, and
 * the lowest frame rate of that run is held to `canvas.pan-zoom.fps`. This module holds the
 * arithmetic and the page scripts; `ghostDragRun.ts` drives the page.
 *
 * A reading counts only when the drag really happened: the board holds 10,000 blocks, the ghost was
 * drawn over the board while the pointer was in the band, the view traveled far enough to be a pan,
 * and the refresh rate and the renderer held still. A run that dragged nothing measured an idle page
 * and never passes.
 */
import { EDGE_BAND } from "../../packages/app/src/railEdgePan.ts";
import { type CameraTravel, travelCounts } from "./cameraTravel.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import { type RateReading, rateReport, rateSteady } from "./refreshRate.ts";

/**
 * The entry of the board in the report.
 */
export const GHOST_DRAG_ENTRY = "ghostDrag";

/**
 * The budget the reading is held to.
 */
export const GHOST_DRAG_BUDGET = "canvas.pan-zoom.fps";

/**
 * The story of the board: 10,000 blocks with the tool rail drawn.
 */
export const GHOST_DRAG_STORY = "canvas-board--largest-ghost-drag-board";

/**
 * The fewest blocks a reading counts at.
 */
export const GHOST_DRAG_MINIMUM_BLOCKS = 10_000;

/**
 * How far inside the board's end edge the pointer is held, in pixels: inside the band, so the view
 * pans at most of its speed.
 */
export const EDGE_INSET = 8;

/**
 * How long the pointer is held in the band, in milliseconds: the length of a pan run.
 */
export const GHOST_DRAG_MS = 3_000;

/**
 * How far the pointer moves up and down while it is held, in pixels, so the ghost is moved every
 * frame and not only carried by the pan.
 */
export const GHOST_SWAY = 120;

/**
 * The pointer's page point after `elapsedMs` of the hold: `inset` pixels inside the board's end edge,
 * swaying up and down around the board's middle so the ghost moves with the view. A box that is not
 * a rectangle, or a time that is no time, gives the middle of the edge.
 */
export function holdPoint(
  box: {
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  },
  elapsedMs: number,
  inset = EDGE_INSET,
): { readonly x: number; readonly y: number } {
  const middle = (box.top + box.bottom) / 2;
  const sway = Number.isFinite(elapsedMs) && elapsedMs > 0
    ? Math.sin((elapsedMs / 1_000) * Math.PI * 2) *
      Math.min(GHOST_SWAY, (box.bottom - box.top) / 4)
    : 0;
  const safe = Math.min(Math.max(0, inset), EDGE_BAND);
  return {
    x: box.right - safe,
    y: Number.isFinite(middle + sway) ? middle + sway : 0,
  };
}

/**
 * The script that answers what the page shows of the drag: whether a ghost is drawn over the board,
 * and how many blocks the board holds.
 */
export const GHOST_STATE = `(() => {
  const ghost = document.querySelector("[data-rail-ghost]");
  const harness = globalThis.notoriousStoryHarness;
  return {
    over: ghost?.dataset.ghostOver ?? null,
    blocks: harness === undefined ? 0 : harness.blocks().length,
  };
})()`;

/**
 * The script that answers the page rectangles the drag needs: the rail's sticky slot (its middle)
 * and the board.
 */
export const DRAG_BOXES = `(() => {
  const slot = document.querySelector("[data-slot='tool-rail'] .nui-tool-rail__tools button[data-tool='sticky']");
  const canvas = globalThis.notoriousStoryHarness?.canvas;
  if (!slot || !canvas) return null;
  const from = slot.getBoundingClientRect();
  const board = canvas.getBoundingClientRect();
  return { from: { x: from.left + from.width / 2, y: from.top + from.height / 2 },
    board: { left: board.left, right: board.right, top: board.top, bottom: board.bottom } };
})()`;

/**
 * The rectangles of the drag: where the press lands and the board's edges on the page.
 */
export interface DragBoxes {
  readonly from: { readonly x: number; readonly y: number };
  readonly board: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
}

/**
 * A page's answer to DRAG_BOXES read without trust: every number finite and the board a real
 * rectangle, or null.
 */
export function dragBoxes(value: unknown): DragBoxes | null {
  // Each field is read as a number or as NaN, so one bad field refuses the whole answer below.
  const number = (holder: unknown, name: string): number => {
    if (typeof holder !== "object" || holder === null) return Number.NaN;
    const field: unknown = Reflect.get(holder, name);
    return typeof field === "number" ? field : Number.NaN;
  };
  const from: unknown = typeof value === "object" && value !== null
    ? Reflect.get(value, "from")
    : undefined;
  const board: unknown = typeof value === "object" && value !== null
    ? Reflect.get(value, "board")
    : undefined;
  const boxes = {
    from: { x: number(from, "x"), y: number(from, "y") },
    board: {
      left: number(board, "left"),
      right: number(board, "right"),
      top: number(board, "top"),
      bottom: number(board, "bottom"),
    },
  };
  const numbers = [...Object.values(boxes.from), ...Object.values(boxes.board)];
  if (!numbers.every(Number.isFinite)) return null;
  if (
    !(boxes.board.right > boxes.board.left) ||
    !(boxes.board.bottom > boxes.board.top)
  ) {
    return null;
  }
  return boxes;
}

/**
 * What one drag measured: the frames while the pointer was held in the band, the view's travel, the
 * blocks the board held, whether the ghost was over the board at the end of the hold, and the setup
 * the reading was taken in.
 */
export interface GhostDragMeasurement {
  readonly blocks: number;
  readonly ghostOverBoard: boolean;
  readonly frames: FrameStatistics | undefined;
  readonly travel: CameraTravel | null;
  readonly rate: RateReading;
}

/**
 * A page's answer to GHOST_STATE read without trust: the ghost's place or null, and the block count
 * (0 when it is not a count).
 */
export function ghostState(
  value: unknown,
): { readonly over: string | null; readonly blocks: number } {
  if (typeof value !== "object" || value === null) {
    return { over: null, blocks: 0 };
  }
  const over: unknown = Reflect.get(value, "over");
  const blocks: unknown = Reflect.get(value, "blocks");
  return {
    over: typeof over === "string" ? over : null,
    blocks: typeof blocks === "number" && Number.isFinite(blocks) && blocks > 0 ? blocks : 0,
  };
}

/**
 * Why a drag does not count as a reading, or null when it does.
 */
export function refusalOf(run: GhostDragMeasurement, viewport: {
  readonly width: number;
  readonly height: number;
}): string | null {
  if (!(run.blocks >= GHOST_DRAG_MINIMUM_BLOCKS)) {
    return `the board holds ${run.blocks} blocks, not ${GHOST_DRAG_MINIMUM_BLOCKS}`;
  }
  if (!run.ghostOverBoard) {
    return "no ghost was drawn over the board while the pointer was held";
  }
  if (run.frames === undefined) return "fewer than two frames were drawn";
  if (!travelCounts(run.travel, false, viewport)) {
    return "the view did not pan toward the edge";
  }
  if (!rateSteady(run.rate)) {
    return "the refresh rate or the renderer moved during the run";
  }
  return null;
}

/**
 * The report of one drag against the budget: the lowest frame rate in any second of the hold, the
 * limit and whether it passes. A refused drag reads nothing and never passes.
 */
export function ghostDragReport(
  budgets: unknown,
  run: GhostDragMeasurement,
  viewport: { readonly width: number; readonly height: number },
): Record<string, unknown> {
  const budget = budgetOf(budgets, GHOST_DRAG_BUDGET);
  const refused = refusalOf(run, viewport);
  const reading = refused === null && run.frames !== undefined ? run.frames.lowestFps : Number.NaN;
  const passes = refused === null && budget !== undefined &&
    Number.isFinite(reading) &&
    reading >= budget.limit;
  return {
    story: GHOST_DRAG_STORY,
    blocks: run.blocks,
    refused,
    frames: run.frames ?? null,
    travel: run.travel,
    setup: rateReport(run.rate),
    budget: {
      id: GHOST_DRAG_BUDGET,
      limit: budget?.limit ?? null,
      kind: budget?.kind ?? null,
      reading: Number.isFinite(reading) ? reading : null,
      passes,
    },
  };
}
