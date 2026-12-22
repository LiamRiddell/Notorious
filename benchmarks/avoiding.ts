/// <reference lib="dom" />
/**
 * @module
 * The benchmark for connectors that go around blocks (#522, ADR-0251) on a 10,000-block board
 * with 10,000 elbowed connectors, 2,000 of them with `avoid` on, a tenth of those through a
 * waypoint, each between two blocks of a row with a third between them. Blocks are found by a
 * `RectGrid`, as the scene finds them through its spatial index. Four measurements:
 *
 * - `canvas.connectors.avoid-drag-10k`: one frame of dragging 20 blocks, working out again the
 *   connectors ending on them and the avoiding lines whose search area a moved block meets.
 *   Held to 4 ms, a quarter of a frame.
 * - `canvas.connectors.avoid-zoom-step-10k`: one zoom step, every one of the 10,000 connectors
 *   routed again at a new width, the avoiding lines served from what they were last searched
 *   from. Held to 16 ms, one frame.
 * - `canvas.connectors.avoid-pan-10k`: one frame of a pan at 100% over the same board: the
 *   connectors on screen chosen and the tiles culled and drawn. Held to 2 ms, as without avoiding
 *   lines, since a pan routes nothing.
 * - `canvas.connectors.avoid-cold-2000`: the 2,000 avoiding lines searched from nothing, as when
 *   a board opens. Held to 500 ms; the board draws its other lines meanwhile.
 *
 * Run with `deno task benchmark:avoiding [rounds]`.
 */
import type { OutlinedBlock, PathEnd, RouteBox } from "@notorious/model/blocks";
import { DEFAULT_CAPS } from "@notorious/model/blocks";
import {
  ConnectorRoutes,
  type PathLook,
  type RoutedConnector,
  type RouteSource,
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

const DRAG_BUDGET_ID = "canvas.connectors.avoid-drag-10k";
const ZOOM_STEP_BUDGET_ID = "canvas.connectors.avoid-zoom-step-10k";
const PAN_BUDGET_ID = "canvas.connectors.avoid-pan-10k";
const COLD_BUDGET_ID = "canvas.connectors.avoid-cold-2000";

/**
 * The board: blocks on a grid, a row of COLUMNS, and the connectors on it.
 */
const BLOCKS = 10_000;
const COLUMNS = 100;
const PLAIN_CONNECTORS = 8_000;
const AVOIDING_CONNECTORS = 2_000;
const DRAGGED = 20;
const WIDTH = 2;
const SCREEN = { w: 1920, h: 1080 };

/**
 * One measured run.
 */
export interface AvoidingResult {
  readonly rounds: number;
  readonly dragP95Ms: number;
  readonly zoomStepP95Ms: number;
  readonly panP95Ms: number;
  readonly coldMs: number;
}

const PLAIN: PathLook = Object.freeze({ ...DEFAULT_CAPS, width: WIDTH, shape: "elbowed" });
const AVOIDING: PathLook = Object.freeze({ ...PLAIN, avoid: true });

/**
 * The look of a connector by its id: avoiding lines are the ones whose id starts with `v`.
 */
function lookAt(width: number, avoids = true) {
  const plain = { ...PLAIN, width };
  const avoiding = { ...AVOIDING, width, avoid: avoids };
  return (connector: RoutedConnector): PathLook => connector.id.startsWith("v") ? avoiding : plain;
}

/**
 * A board of BLOCKS cards, a grid that finds them, and the ends of a connector read from it.
 */
function board() {
  const blocks = new Map<string, OutlinedBlock>();
  const grid = new RectGrid();
  for (let at = 0; at < BLOCKS; at++) {
    const block: OutlinedBlock = {
      kind: at % 3 === 0 ? "sticky" : "note",
      x: (at % COLUMNS) * 300,
      y: Math.floor(at / COLUMNS) * 300,
      w: 260,
      h: 220,
    };
    blocks.set(`b${at}`, block);
    grid.set(`b${at}`, block);
  }
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "right" }, { block: to, anchor: "left" }];
  };
  // What a route is kept by, as the scene fills its scratch: the connector and each end's block.
  const scratch: {
    connector: object;
    from: { block: object; w: undefined; h: undefined };
    to: { block: object; w: undefined; h: undefined };
  } = {
    connector: {},
    from: { block: {}, w: undefined, h: undefined },
    to: { block: {}, w: undefined, h: undefined },
  };
  const sourceOf = (connector: RoutedConnector): RouteSource | null => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    if (from === undefined || to === undefined) return null;
    scratch.connector = connector;
    scratch.from.block = from;
    scratch.to.block = to;
    return scratch;
  };
  const obstacles = (area: RouteBox, skip: readonly string[]): RouteBox[] => {
    const boxes: RouteBox[] = [];
    for (const id of grid.query(area)) {
      const rect = skip.includes(id) ? undefined : grid.rect(id);
      if (rect !== undefined) boxes.push(rect);
    }
    return boxes;
  };
  return { blocks, grid, endsOf, sourceOf, obstacles };
}

/**
 * The board's connectors: each plain one between neighbors, each avoiding one between two blocks
 * of a row with the block between them in the way, a tenth through a waypoint beyond that block.
 */
function connectors(): RoutedConnector[] {
  const list: RoutedConnector[] = [];
  for (let at = 0; at < PLAIN_CONNECTORS; at++) {
    const from = (at * 5) % BLOCKS;
    list.push({ id: `p${at}`, from: `b${from}`, to: `b${(from + 1) % BLOCKS}` });
  }
  for (let at = 0; at < AVOIDING_CONNECTORS; at++) {
    const row = Math.floor((at * 3) / 98) % (BLOCKS / COLUMNS);
    const from = row * COLUMNS + ((at * 3) % 98);
    const waypoints = at % 10 === 0
      ? [{ x: (from % COLUMNS) * 300 + 600 - 20, y: row * 300 + 110 }]
      : undefined;
    list.push({
      id: `v${at}`,
      from: `b${from}`,
      to: `b${from + 2}`,
      ...(waypoints === undefined ? {} : { waypoints }),
    });
  }
  return list;
}

/**
 * A board with its connectors loaded and routed once, to warm every cache a frame reads.
 */
function routedBoard(avoids = true) {
  const made = board();
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load(connectors());
  routes.avoidWith(made.obstacles);
  routes.routeAll(made.endsOf, lookAt(WIDTH, avoids), made.sourceOf);
  return { ...made, routes };
}

/**
 * The time of each of `rounds` frames of dragging DRAGGED blocks that avoiding lines end on, as
 * the scene does: the connectors on them, and the avoiding lines whose search area meets where a
 * moved block is or was, worked out again.
 */
export function measureDrag(rounds: number): number[] {
  const { blocks, grid, endsOf, sourceOf, routes } = routedBoard();
  const dragged = Array.from({ length: DRAGGED }, (_, at) => `b${(at * 487) % BLOCKS}`);
  const look = lookAt(WIDTH);
  let before: RouteBox[] = [];
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const started = performance.now();
    // The blocks move and the grid that finds them follows, as the scene's index does.
    for (const id of dragged) {
      const block = blocks.get(id);
      if (block === undefined) continue;
      const moved = { ...block, x: block.x + 3, y: block.y + 1 };
      blocks.set(id, moved);
      grid.set(id, moved);
    }
    // The lines to work out again: those on the blocks, and the avoiding ones near where they are
    // now or were last frame.
    const now = dragged.flatMap((id) => grid.rect(id) ?? []);
    const ids = new Set([
      ...routes.touching(dragged),
      ...routes.avoidersNear([...now, ...before], 512),
    ]);
    before = now;
    routes.route(ids, endsOf, look, sourceOf);
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * The time of each of `rounds` zoom steps, for the avoiding lines alone: they are routed again at
 * a width that changes each round, served from what they were searched from. What the board's
 * other 8,000 lines cost a zoom step is held by `canvas.connectors.zoom-step-10k`.
 */
export function measureZoomStep(rounds: number): number[] {
  const { endsOf, sourceOf, routes } = routedBoard();
  const avoiding = [...routes.connectors.keys()].filter((id) => id.startsWith("v"));
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const width = WIDTH + (round % 8) * 0.25;
    const started = performance.now();
    routes.route(avoiding, endsOf, lookAt(width), sourceOf, true);
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * How the lines are drawn at 100%: at their width, with arrowheads.
 */
const CLOSE_LOOK: StrokeLook = Object.freeze({
  width: WIDTH,
  pixel: false,
  arrows: true,
  color: 0x333333,
});

/**
 * The time of each of `rounds` frames of a pan at 100% across the board, the connectors on screen
 * chosen from the grid of their paths and the tiles culled to the view and drawn.
 */
export function measurePan(rounds: number): number[] {
  const { routes } = routedBoard();
  const grid = new RectGrid();
  const strokes = new ConnectorStrokes();
  for (const [id, path] of routes.paths) {
    grid.set(id, path.bounds);
    strokes.set(id, path);
  }
  strokes.cull(cullArea({ x: 0, y: 0, ...SCREEN }, 1));
  strokes.paint(CLOSE_LOOK);
  const times: number[] = [];
  let chosen = 0;
  for (let round = 0; round < rounds; round++) {
    const step = (round * 60) % 24_000;
    const view = cullArea({ x: step, y: step, ...SCREEN }, 1);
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
 * How many of the avoiding lines bend: each runs between two blocks of a row with a block between,
 * so a line that runs straight through it did not avoid anything.
 */
export function detouredLines(): number {
  const { routes } = routedBoard();
  let bent = 0;
  for (const [id, path] of routes.paths) if (id.startsWith("v") && path.via.length > 0) bent++;
  return bent;
}

/**
 * The time to search every avoiding line from nothing, as when a board opens.
 */
export function measureCold(): number {
  const made = board();
  const routes = new ConnectorRoutes<RoutedConnector>();
  const list = connectors();
  routes.load(list);
  routes.avoidWith(made.obstacles);
  const avoiding = list.filter((connector) => connector.id.startsWith("v")).map(({ id }) => id);
  const started = performance.now();
  routes.route(avoiding, made.endsOf, lookAt(WIDTH), made.sourceOf);
  const took = performance.now() - started;
  if (routes.avoiders(1).length === 0) {
    throw new InvalidOperationError({ message: "no line avoided" });
  }
  return took;
}

/**
 * Runs the measurements `rounds` times, after as many rounds again to warm the code.
 */
export function run(rounds = 120): AvoidingResult {
  measureDrag(Math.min(rounds, 20));
  const drag = measureDrag(rounds).sort((left, right) => left - right);
  measureZoomStep(Math.min(rounds, 10));
  const stepped = measureZoomStep(Math.min(rounds, 60)).sort((left, right) => left - right);
  measurePan(Math.min(rounds, 20));
  const panned = measurePan(rounds).sort((left, right) => left - right);
  measureCold();
  return {
    rounds,
    dragP95Ms: roundToTenth(percentile(drag, 95)),
    zoomStepP95Ms: roundToTenth(percentile(stepped, 95)),
    panP95Ms: roundToTenth(percentile(panned, 95)),
    coldMs: roundToTenth(measureCold()),
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: AvoidingResult): string[] {
  return missedBudgets(file, [
    { id: DRAG_BUDGET_ID, value: result.dragP95Ms, unmeasured: "no avoiding drag was measured" },
    {
      id: ZOOM_STEP_BUDGET_ID,
      value: result.zoomStepP95Ms,
      unmeasured: "no avoiding zoom step was measured",
    },
    { id: PAN_BUDGET_ID, value: result.panP95Ms, unmeasured: "no avoiding pan was measured" },
    { id: COLD_BUDGET_ID, value: result.coldMs, unmeasured: "no avoiding line was searched" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "120");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 120);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
