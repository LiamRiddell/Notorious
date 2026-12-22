/// <reference lib="dom" />
/**
 * @module
 * The connector routing benchmark (#52). Two measurements of one frame of a gesture, the routes
 * worked out again for the blocks it moves (`ConnectorRoutes`), on a 10,000-block board:
 *
 * - `canvas.connectors.drag-200-of-10k`: 200 blocks dragged, with 400 connectors ending on them
 *   among 2,400 on the board, each frame routing those 400 again. Held to 4 ms, a quarter of a
 *   frame, so the drag stays at 60 frames a second with the board drawn.
 * - `canvas.connectors.hub-10k`: a block at the hub of 10,000 connectors dragged, each frame
 *   routing all 10,000 again. Held to 16 ms, one frame.
 * - `canvas.connectors.dashes-10k` (#96): the dashes and dots of 10,000 lines between
 *   neighboring blocks cut again at a new width, as a zoom step far out cuts them (a hundred of
 *   them run the length of a row, thousands of dashes each). Held to 16 ms, one frame.
 * - `canvas.connectors.elbowed-1000` (#57): 1,000 elbowed connectors routed again at right angles
 *   as the 1,000 blocks they start on are dragged, each frame. Held to 4 ms, a quarter of a frame.
 * - `canvas.connectors.curved-1000` (#85): the same 1,000 connectors curved, each frame working out
 *   the Bezier and cutting it into the pieces the canvas draws. Held to 4 ms, a quarter of a frame.
 * - `canvas.connectors.pan-10k` (#42): one frame of a pan at 100% over 10,000 blocks joined by
 *   10,000 connectors: the connectors on screen chosen from the grid of their paths, the Pixi
 *   tiles culled to the view, and the tiles that came on screen drawn. Held to 2 ms.
 * - `canvas.connectors.zoom-step-10k` (#42): one zoom step at 100% on the same board, every one of
 *   the 10,000 paths handed over again at a new width and the tiles on screen drawn again; the
 *   tiles off screen wait until they show. Held to 16 ms, one frame.
 *
 * Run with `deno task benchmark:connectors [rounds]`.
 */
import type { OutlinedBlock, PathEnd } from "@notorious/model/blocks";
import { DEFAULT_CAPS, lineRuns } from "@notorious/model/blocks";
import {
  ConnectorRoutes,
  type PathLook,
  type RoutedConnector,
} from "../packages/canvas/src/connectorRoutes.ts";
import {
  ConnectorStrokes,
  cullArea,
  type StrokeLook,
} from "../packages/canvas/src/connectorStrokes.ts";
import { RectGrid } from "../packages/canvas/src/rectGrid.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

const DRAG_BUDGET_ID = "canvas.connectors.drag-200-of-10k";
const HUB_BUDGET_ID = "canvas.connectors.hub-10k";
const DASHED_BUDGET_ID = "canvas.connectors.dashes-10k";
const ELBOWED_BUDGET_ID = "canvas.connectors.elbowed-1000";
const CURVED_BUDGET_ID = "canvas.connectors.curved-1000";
const PAN_BUDGET_ID = "canvas.connectors.pan-10k";
const ZOOM_STEP_BUDGET_ID = "canvas.connectors.zoom-step-10k";

/**
 * How many blocks the board holds, how many a drag moves, and the connectors on the board.
 */
const BLOCKS = 10_000;
const DRAGGED = 200;
const LOOSE_CONNECTORS = 2_000;
const HUB_CONNECTORS = 10_000;

/**
 * The width the connectors are drawn at, in board units.
 */
const WIDTH = 2;

/**
 * One measured run.
 */
export interface ConnectorResult {
  readonly rounds: number;
  readonly dragP95Ms: number;
  readonly hubP95Ms: number;
  readonly dashedP95Ms: number;
  readonly elbowedP95Ms: number;
  readonly curvedP95Ms: number;
  readonly panP95Ms: number;
  readonly zoomStepP95Ms: number;
}

/**
 * A board of BLOCKS cards on a grid, by id, and the ends of a connector read from it.
 */
function gridBoard() {
  const blocks = new Map<string, OutlinedBlock>();
  for (let at = 0; at < BLOCKS; at++) {
    blocks.set(`b${at}`, {
      kind: at % 3 === 0 ? "sticky" : "note",
      x: (at % 100) * 300,
      y: Math.floor(at / 100) * 300,
      w: 260,
      h: 220,
    });
  }
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "auto" }, { block: to, anchor: "right" }];
  };
  return { blocks, endsOf };
}

/**
 * Moves blocks `ids` by `step` units along x.
 */
function moveBy(blocks: Map<string, OutlinedBlock>, ids: readonly string[], step: number): void {
  for (const id of ids) {
    const block = blocks.get(id);
    if (block !== undefined) blocks.set(id, { ...block, x: block.x + step });
  }
}

/**
 * The time of each of `rounds` frames of dragging DRAGGED blocks, routing their connectors.
 */
export function measureDrag(rounds: number): number[] {
  const { blocks, endsOf } = gridBoard();
  const routes = new ConnectorRoutes<RoutedConnector>();
  const connectors: RoutedConnector[] = [];
  // Connectors between neighbors across the board, then two on each dragged block.
  for (let at = 0; at < LOOSE_CONNECTORS; at++) {
    const from = (at * 37) % BLOCKS;
    connectors.push({ id: `l${at}`, from: `b${from}`, to: `b${(from + 1) % BLOCKS}` });
  }
  const dragged = Array.from({ length: DRAGGED }, (_, at) => `b${at * 50}`);
  dragged.forEach((id, at) => {
    connectors.push({ id: `d${at}a`, from: id, to: `b${(at * 50 + 101) % BLOCKS}` });
    connectors.push({ id: `d${at}b`, from: `b${(at * 50 + 99) % BLOCKS}`, to: id });
  });
  routes.load(connectors);
  routes.routeAll(endsOf, WIDTH);
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    moveBy(blocks, dragged, 3);
    const started = performance.now();
    routes.route(routes.touching(dragged), endsOf, WIDTH);
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * The time of each of `rounds` frames of dragging a block at the hub of HUB_CONNECTORS.
 */
export function measureHub(rounds: number): number[] {
  const { blocks, endsOf } = gridBoard();
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load(
    Array.from({ length: HUB_CONNECTORS }, (_, at) => ({
      id: `h${at}`,
      from: "b5050",
      to: `b${at === 5050 ? 0 : at}`,
    })),
  );
  routes.routeAll(endsOf, WIDTH);
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    moveBy(blocks, ["b5050"], 3);
    const started = performance.now();
    routes.route(routes.touching(["b5050"]), endsOf, WIDTH);
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * How many dashed and dotted lines the dashes measurement cuts.
 */
const DASHED_CONNECTORS = 10_000;

/**
 * The time of each of `rounds` frames cutting the dashes of DASHED_CONNECTORS lines again, half
 * dashed and half dotted, each between a block and its neighbor, at a width that changes each
 * round as a zoom step far out changes it: what dashes add to a frame that routes every line.
 */
export function measureDashed(rounds: number): number[] {
  const { endsOf } = gridBoard();
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load(
    Array.from({ length: DASHED_CONNECTORS }, (_, at) => ({
      id: `s${at}`,
      from: `b${at}`,
      to: `b${(at + 1) % BLOCKS}`,
    })),
  );
  routes.routeAll(endsOf, WIDTH);
  const lines = [...routes.paths.entries()].map(([id, path]) => ({
    points: [path.lineStart, path.lineEnd],
    stroke: id.endsWith("0") ? "dotted" as const : "dashed" as const,
  }));
  const times: number[] = [];
  let runs = 0;
  for (let round = 0; round < rounds; round++) {
    const width = WIDTH + (round % 8) * 0.25;
    const started = performance.now();
    for (const line of lines) runs += lineRuns(line.points, width, line.stroke).length;
    times.push(performance.now() - started);
  }
  // Read, so no engine can leave the work out.
  if (runs < 0) throw new InvalidOperationError({ message: "no runs" });
  return times;
}

/**
 * How many elbowed connectors the elbowed measurement routes each frame.
 */
const ELBOWED_CONNECTORS = 1_000;

/**
 * An elbowed connector's look.
 */
const ELBOWED: PathLook = Object.freeze({ ...DEFAULT_CAPS, width: WIDTH, shape: "elbowed" });

/**
 * The time of each of `rounds` frames dragging ELBOWED_CONNECTORS blocks, each joined to a block
 * a row and a column away by an elbowed connector, routing every one again at right angles.
 */
export function measureElbowed(rounds: number): number[] {
  return measureShaped(rounds, ELBOWED);
}

/**
 * A curved connector's look.
 */
const CURVED: PathLook = Object.freeze({ ...DEFAULT_CAPS, width: WIDTH, shape: "curved" });

/**
 * The time of each of `rounds` frames dragging the same blocks as the elbowed measurement, their
 * connectors curved (#85): each frame works out every Bezier and cuts it into its line.
 */
export function measureCurved(rounds: number): number[] {
  return measureShaped(rounds, CURVED);
}

/**
 * The time of each of `rounds` frames of dragging ELBOWED_CONNECTORS blocks, their connectors
 * routed again in `shaped`'s shape.
 */
function measureShaped(rounds: number, shaped: PathLook): number[] {
  const { blocks, endsOf } = gridBoard();
  const routes = new ConnectorRoutes<RoutedConnector>();
  const dragged = Array.from({ length: ELBOWED_CONNECTORS }, (_, at) => `b${at * 7}`);
  routes.load(
    dragged.map((id, at) => ({ id: `e${at}`, from: id, to: `b${(at * 7 + 101) % BLOCKS}` })),
  );
  const look = () => shaped;
  routes.routeAll(endsOf, look);
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    moveBy(blocks, dragged, 3);
    const started = performance.now();
    routes.route(routes.touching(dragged), endsOf, look);
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * How many connectors join the culled board's blocks, and the screen it is seen on at 100%.
 */
const CULLED_CONNECTORS = 10_000;
const SCREEN = { w: 1920, h: 1080 };

/**
 * How the culled board's lines are drawn at 100%: at their width, with arrowheads.
 */
const CLOSE_LOOK: StrokeLook = Object.freeze({
  width: WIDTH,
  pixel: false,
  arrows: true,
  color: 0x333333,
});

/**
 * The grid board with CULLED_CONNECTORS connectors, each block joined to the next in its row and
 * the last of a row to the first of the next, routed at `width`; the paths by id.
 */
function joinedPaths(width: number) {
  const { endsOf } = gridBoard();
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load(
    Array.from({ length: CULLED_CONNECTORS }, (_, at) => ({
      id: `j${at}`,
      from: `b${at}`,
      to: `b${(at + 1) % BLOCKS}`,
    })),
  );
  routes.routeAll(endsOf, width);
  return new Map(routes.paths);
}

/**
 * The view at 100% whose top left is `x`, `y`.
 */
function viewAt(x: number, y: number) {
  return cullArea({ x, y, ...SCREEN }, 1);
}

/**
 * The time of each of `rounds` frames of a pan at 100% across the joined board: the connectors on
 * screen chosen from the grid (the canvas over the kit's cards draws those), the tiles culled to
 * the view, and the tiles that came on screen drawn.
 */
export function measurePan(rounds: number): number[] {
  const grid = new RectGrid();
  const strokes = new ConnectorStrokes();
  for (const [id, path] of joinedPaths(WIDTH)) {
    grid.set(id, path.bounds);
    strokes.set(id, path);
  }
  strokes.cull(viewAt(0, 0));
  strokes.paint(CLOSE_LOOK);
  const times: number[] = [];
  let chosen = 0;
  for (let round = 0; round < rounds; round++) {
    // Diagonally across the board, 60 units a frame, back to the start at its far side.
    const step = (round * 60) % 24_000;
    const view = viewAt(step, step);
    const started = performance.now();
    chosen += grid.inOrder(view).length;
    strokes.cull(view);
    strokes.paint(CLOSE_LOOK);
    times.push(performance.now() - started);
  }
  // Read, so no engine can leave the work out.
  if (chosen < 0) throw new InvalidOperationError({ message: "nothing chosen" });
  return times;
}

/**
 * The time of each of `rounds` zoom steps at 100% on the joined board: every path handed over at
 * a new width, the tiles culled to the view, and those on screen drawn again.
 */
export function measureZoomStep(rounds: number): number[] {
  const widths = [joinedPaths(WIDTH), joinedPaths(WIDTH * 1.25)];
  const strokes = new ConnectorStrokes();
  const view = viewAt(9_000, 9_000);
  strokes.cull(view);
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const at = round % 2;
    const paths = widths[at] ?? new Map();
    const look = { ...CLOSE_LOOK, width: at === 0 ? WIDTH : WIDTH * 1.25 };
    const started = performance.now();
    for (const [id, path] of paths) strokes.set(id, path);
    strokes.cull(view);
    strokes.paint(look);
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * Runs the measurements `rounds` times, after as many rounds again to warm the code.
 */
export function run(rounds = 120): ConnectorResult {
  // Each measurement is run once to warm the code, then again for the numbers.
  measureDrag(rounds);
  measureHub(Math.min(rounds, 20));
  const drag = measureDrag(rounds).sort((left, right) => left - right);
  const hub = measureHub(rounds).sort((left, right) => left - right);
  measureDashed(Math.min(rounds, 20));
  const dashed = measureDashed(rounds).sort((left, right) => left - right);
  measureElbowed(Math.min(rounds, 20));
  const elbowed = measureElbowed(rounds).sort((left, right) => left - right);
  measureCurved(Math.min(rounds, 20));
  const curved = measureCurved(rounds).sort((left, right) => left - right);
  measurePan(Math.min(rounds, 20));
  const panned = measurePan(rounds).sort((left, right) => left - right);
  measureZoomStep(Math.min(rounds, 20));
  const stepped = measureZoomStep(rounds).sort((left, right) => left - right);
  return {
    rounds,
    dragP95Ms: roundToTenth(percentile(drag, 95)),
    hubP95Ms: roundToTenth(percentile(hub, 95)),
    dashedP95Ms: roundToTenth(percentile(dashed, 95)),
    elbowedP95Ms: roundToTenth(percentile(elbowed, 95)),
    curvedP95Ms: roundToTenth(percentile(curved, 95)),
    panP95Ms: roundToTenth(percentile(panned, 95)),
    zoomStepP95Ms: roundToTenth(percentile(stepped, 95)),
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: ConnectorResult): string[] {
  return missedBudgets(file, [
    { id: DRAG_BUDGET_ID, value: result.dragP95Ms, unmeasured: "no drag was measured" },
    { id: HUB_BUDGET_ID, value: result.hubP95Ms, unmeasured: "no hub drag was measured" },
    { id: DASHED_BUDGET_ID, value: result.dashedP95Ms, unmeasured: "no dashes were cut" },
    { id: ELBOWED_BUDGET_ID, value: result.elbowedP95Ms, unmeasured: "no elbows were routed" },
    { id: CURVED_BUDGET_ID, value: result.curvedP95Ms, unmeasured: "no curves were routed" },
    { id: PAN_BUDGET_ID, value: result.panP95Ms, unmeasured: "no pan was measured" },
    {
      id: ZOOM_STEP_BUDGET_ID,
      value: result.zoomStepP95Ms,
      unmeasured: "no zoom step was measured",
    },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "120");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 120);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
