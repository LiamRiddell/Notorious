/**
 * @module
 * Spreading connected blocks out by forces (#552, ADR-0131): every connector pulls the two blocks
 * it joins toward one length, every two blocks too close push apart, and a last pass moves each
 * block still overlapping another to the nearest free place. It is the force layout React Flow's
 * examples build with d3-force, written for the board, and unlike the layered layout
 * (`layOutFlow`) it keeps the shape the blocks already have: a block moves only as far as its
 * connectors and its neighbors ask, so nothing is turned or moved to a corner.
 *
 * - **Pull**: a connector longer or shorter than its length (the two blocks' half diagonals and
 *   `LINK_GAP` between them) takes back part of the difference each round, half from each end.
 * - **Push**: two blocks whose circles come closer than `ITEM_GAP` apart move apart, each half the
 *   way; a block looks only at blocks in the cells next to it, at most `MOST_NEIGHBORS` of them,
 *   so a round costs the same per block however crowded the board is.
 * - **Cooling**: no block moves further in a round than the round's step, which starts at the
 *   typical connector length and falls to almost nothing, so the layout settles.
 * - **Clearing**: the forces leave blocks near, not apart, so each block, nearest the middle
 *   first, that comes too near a block already placed moves to the nearest free place beside
 *   that block, else on a few rings around itself, and when the crowd leaves none, just outside
 *   every block placed.
 *
 * Blocks stacked on one point are first set out on a small spiral, so pushing has a way to go.
 * Everything runs in a fixed order with no randomness, so the same blocks spread the same way.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks and connectors"] --> S["spiral out blocks on one point"]
 *   S --> R["rounds: pull along connectors, push apart, cool"]
 *   R --> C["clear: each block past those it overlaps"]
 * ```
 */
import { type Box, cellFor, clear, LEAST_CELL, median, PlacedBoxes } from "./clearPlaces.ts";
import { indexEdges, ITEM_GAP, type LayoutNode, type LayoutPlace } from "./flowLayout.ts";

/**
 * The room a connector is given between the edges of the two blocks it joins, in board units.
 */
export const LINK_GAP = 80;

/**
 * How many rounds of pulling and pushing run.
 */
export const FORCE_ROUNDS = 60;

/**
 * The most blocks one block is pushed from in a round.
 */
export const MOST_NEIGHBORS = 32;

/**
 * The part of a connector's stretch taken back in a round, shared between its two ends.
 */
const SPRING = 0.6;

/**
 * The turn between one block and the next on the spiral of stacked blocks: the golden angle,
 * which never lines two up.
 */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * The blocks as numbers: their middles, which the rounds move, and their sizes.
 */
interface Bodies {
  readonly count: number;
  readonly middleX: Float64Array;
  readonly middleY: Float64Array;
  readonly radius: Float64Array;
}

/**
 * How far each block moves in a round, summed from every pull and push.
 */
interface Moves {
  readonly x: Float64Array;
  readonly y: Float64Array;
}

/**
 * The bodies of `nodes`, those stacked on one point set out on a spiral around it.
 */
function bodiesOf(nodes: readonly LayoutNode[]): Bodies {
  const count = nodes.length;
  const bodies: Bodies = {
    count,
    middleX: new Float64Array(count),
    middleY: new Float64Array(count),
    radius: new Float64Array(count),
  };
  const spacing = 2 * median(nodes.map((node) => Math.hypot(node.w, node.h) / 2)) + ITEM_GAP;
  const stacked = new Map<string, number>();
  for (const [at, node] of nodes.entries()) {
    const x = node.x + node.w / 2;
    const y = node.y + node.h / 2;
    const key = `${x} ${y}`;
    // The k-th block on a point goes out to spacing times the root of k, at k golden angles.
    const before = stacked.get(key) ?? 0;
    stacked.set(key, before + 1);
    const out = spacing * Math.sqrt(before);
    bodies.middleX[at] = x + out * Math.cos(before * GOLDEN_ANGLE);
    bodies.middleY[at] = y + out * Math.sin(before * GOLDEN_ANGLE);
    bodies.radius[at] = Math.hypot(node.w, node.h) / 2;
  }
  return bodies;
}

/**
 * How many connectors each block has among `edges`.
 */
function degreesOf(count: number, edges: readonly [number, number][]): Uint32Array {
  const degree = new Uint32Array(count);
  for (const [from, to] of edges) {
    degree[from] = (degree[from] ?? 0) + 1;
    degree[to] = (degree[to] ?? 0) + 1;
  }
  return degree;
}

/**
 * Adds to `moves` each connector's pull: part of its stretch past its length, as d3-force shares
 * it. A connector between busy blocks pulls less, and of its two ends the one with fewer
 * connectors moves more, so a block many others join holds still while they gather round it.
 */
function pull(
  bodies: Bodies,
  edges: readonly [number, number][],
  degree: Uint32Array,
  moves: Moves,
): void {
  for (const [from, to] of edges) {
    const deltaX = (bodies.middleX[to] ?? 0) - (bodies.middleX[from] ?? 0);
    const deltaY = (bodies.middleY[to] ?? 0) - (bodies.middleY[from] ?? 0);
    const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
    if (distance === 0) continue;
    const length = (bodies.radius[from] ?? 0) + (bodies.radius[to] ?? 0) + LINK_GAP;
    const fromDegree = degree[from] ?? 1;
    const toDegree = degree[to] ?? 1;
    const stretch = ((distance - length) * SPRING) / Math.min(fromDegree, toDegree) / distance;
    const toShare = fromDegree / (fromDegree + toDegree);
    moves.x[from] = (moves.x[from] ?? 0) + deltaX * stretch * (1 - toShare);
    moves.y[from] = (moves.y[from] ?? 0) + deltaY * stretch * (1 - toShare);
    moves.x[to] = (moves.x[to] ?? 0) - deltaX * stretch * toShare;
    moves.y[to] = (moves.y[to] ?? 0) - deltaY * stretch * toShare;
  }
}

/**
 * The bodies by grid cell, for one round: an open addressing table from a cell's column and row
 * to the last body put in it, and for each body the one put in its cell before it, or -1. Plain
 * typed arrays, so a round builds and reads it with nothing made and no number boxed.
 */
class CellTable {
  readonly #mask: number;
  readonly #columns: Int32Array;
  readonly #rows: Int32Array;
  readonly #heads: Int32Array;
  readonly #used: Uint8Array;
  /**
   * Each body's body before it in its cell, or -1.
   */
  readonly next: Int32Array;

  constructor(count: number) {
    let size = 16;
    while (size < count * 2) size *= 2;
    this.#mask = size - 1;
    this.#columns = new Int32Array(size);
    this.#rows = new Int32Array(size);
    this.#heads = new Int32Array(size);
    this.#used = new Uint8Array(size);
    this.next = new Int32Array(count);
  }

  /**
   * The slot of cell `column`, `row`: where it is, or the free slot it would take.
   */
  #slot(column: number, row: number): number {
    let slot = (Math.imul(column, 73_856_093) ^ Math.imul(row, 19_349_663)) & this.#mask;
    while (
      this.#used[slot] === 1 && (this.#columns[slot] !== column || this.#rows[slot] !== row)
    ) {
      slot = (slot + 1) & this.#mask;
    }
    return slot;
  }

  /**
   * Empties the table for a new round.
   */
  clear(): void {
    this.#used.fill(0);
  }

  /**
   * Puts body `at` in cell `column`, `row`.
   */
  add(column: number, row: number, at: number): void {
    const slot = this.#slot(column, row);
    if (this.#used[slot] === 1) {
      this.next[at] = this.#heads[slot] ?? -1;
    } else {
      this.#used[slot] = 1;
      this.#columns[slot] = column;
      this.#rows[slot] = row;
      this.next[at] = -1;
    }
    this.#heads[slot] = at;
  }

  /**
   * The last body put in cell `column`, `row`, or -1 for none.
   */
  head(column: number, row: number): number {
    const slot = this.#slot(column, row);
    return this.#used[slot] === 1 ? this.#heads[slot] ?? -1 : -1;
  }
}

/**
 * The grid a round reads: the table, the cell size, and the corner the columns and rows count
 * from, so they stay small whole numbers anywhere on the board.
 */
interface Grid {
  readonly table: CellTable;
  readonly cell: number;
  left: number;
  top: number;
}

/**
 * The grid filled with every body for a round.
 */
function fillGrid(bodies: Bodies, grid: Grid): void {
  grid.table.clear();
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  for (let at = 0; at < bodies.count; at++) {
    left = Math.min(left, bodies.middleX[at] ?? 0);
    top = Math.min(top, bodies.middleY[at] ?? 0);
  }
  grid.left = left;
  grid.top = top;
  for (let at = 0; at < bodies.count; at++) {
    const column = Math.floor(((bodies.middleX[at] ?? 0) - left) / grid.cell);
    const row = Math.floor(((bodies.middleY[at] ?? 0) - top) / grid.cell);
    grid.table.add(column, row, at);
  }
}

/**
 * Adds to `moves` the push block `at` takes from block `other` when they come closer than
 * `ITEM_GAP` apart: a quarter of the overlap, away from it, the other block taking its own
 * quarter when its turn comes. Squared distances are compared first, so blocks apart cost no
 * root.
 */
function pushFrom(bodies: Bodies, at: number, other: number, moves: Moves): void {
  let deltaX = (bodies.middleX[other] ?? 0) - (bodies.middleX[at] ?? 0);
  let deltaY = (bodies.middleY[other] ?? 0) - (bodies.middleY[at] ?? 0);
  const least = (bodies.radius[at] ?? 0) + (bodies.radius[other] ?? 0) + ITEM_GAP;
  const squared = deltaX * deltaX + deltaY * deltaY;
  if (squared >= least * least) return;
  let distance = Math.sqrt(squared);
  // Two middles on one point part along a turn their indices pick, never at random, and the
  // lower index takes the opposite way to the higher.
  if (distance === 0) {
    const turn = Math.min(at, other) * GOLDEN_ANGLE;
    const side = at < other ? 1 : -1;
    deltaX = side * Math.cos(turn);
    deltaY = side * Math.sin(turn);
    distance = 1;
  }
  const share = (least - distance) / 4 / distance;
  moves.x[at] = (moves.x[at] ?? 0) - deltaX * share;
  moves.y[at] = (moves.y[at] ?? 0) - deltaY * share;
}

/**
 * Adds to `moves` the push each block takes from the blocks in the cells around it, looking at
 * no more than `MOST_NEIGHBORS` of them, so a crowded cell costs no more than a quiet one.
 */
function push(bodies: Bodies, grid: Grid, moves: Moves): void {
  fillGrid(bodies, grid);
  for (let at = 0; at < bodies.count; at++) {
    const column = Math.floor(((bodies.middleX[at] ?? 0) - grid.left) / grid.cell);
    const row = Math.floor(((bodies.middleY[at] ?? 0) - grid.top) / grid.cell);
    let seen = 0;
    for (let across = column - 1; across <= column + 1; across++) {
      for (let down = row - 1; down <= row + 1; down++) {
        let other = grid.table.head(across, down);
        for (; other !== -1 && seen < MOST_NEIGHBORS; other = grid.table.next[other] ?? -1) {
          if (other === at) continue;
          seen++;
          pushFrom(bodies, at, other, moves);
        }
      }
    }
  }
}

/**
 * The part of a typical block's size each joined block is nudged by before the rounds, so blocks
 * in one straight line can leave it: forces along a line never push across it.
 */
const NUDGE = 0.05;

/**
 * Nudges every block with a connector a little, each along its own golden angle turn, so no two
 * joined blocks start in one straight line with a third.
 */
function nudge(bodies: Bodies, degree: Uint32Array, typical: number): void {
  for (let at = 0; at < bodies.count; at++) {
    if ((degree[at] ?? 0) === 0) continue;
    bodies.middleX[at] = (bodies.middleX[at] ?? 0) + typical * NUDGE * Math.cos(at * GOLDEN_ANGLE);
    bodies.middleY[at] = (bodies.middleY[at] ?? 0) + typical * NUDGE * Math.sin(at * GOLDEN_ANGLE);
  }
}

/**
 * Runs the rounds: pull and push, each block's move cut to the round's step, which cools from
 * the typical connector length to almost nothing.
 */
function settle(bodies: Bodies, edges: readonly [number, number][]): void {
  const typical = 2 * median([...bodies.radius]);
  const cell = Math.max(LEAST_CELL, typical + ITEM_GAP);
  const hottest = typical + LINK_GAP;
  const degree = degreesOf(bodies.count, edges);
  nudge(bodies, degree, typical);
  const grid: Grid = { table: new CellTable(bodies.count), cell, left: 0, top: 0 };
  const moves: Moves = { x: new Float64Array(bodies.count), y: new Float64Array(bodies.count) };
  for (let round = 0; round < FORCE_ROUNDS; round++) {
    moves.x.fill(0);
    moves.y.fill(0);
    pull(bodies, edges, degree, moves);
    push(bodies, grid, moves);
    const step = hottest * (1 - round / FORCE_ROUNDS) + 1;
    for (let at = 0; at < bodies.count; at++) {
      const deltaX = moves.x[at] ?? 0;
      const deltaY = moves.y[at] ?? 0;
      const length = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
      const cut = length > step ? step / length : 1;
      bodies.middleX[at] = (bodies.middleX[at] ?? 0) + deltaX * cut;
      bodies.middleY[at] = (bodies.middleY[at] ?? 0) + deltaY * cut;
    }
  }
}

/**
 * The bodies' boxes, rounded to whole board units, cleared one by one from the middle out.
 */
function cleared(nodes: readonly LayoutNode[], bodies: Bodies): Box[] {
  const boxes = nodes.map((node, at): Box => ({
    x: Math.round((bodies.middleX[at] ?? 0) - node.w / 2),
    y: Math.round((bodies.middleY[at] ?? 0) - node.h / 2),
    w: node.w,
    h: node.h,
  }));
  const middleX = bodies.middleX.reduce((sum, value) => sum + value, 0) / bodies.count;
  const middleY = bodies.middleY.reduce((sum, value) => sum + value, 0) / bodies.count;
  const out = (at: number) =>
    Math.hypot((bodies.middleX[at] ?? 0) - middleX, (bodies.middleY[at] ?? 0) - middleY);
  const order = nodes.map((_, at) => at).sort((one, other) => out(one) - out(other) || one - other);
  const placed = new PlacedBoxes(cellFor(nodes), { near: ITEM_GAP, apart: ITEM_GAP });
  for (const at of order) {
    const box = boxes[at];
    if (box === undefined) continue;
    clear(box, placed);
    placed.add(box);
  }
  return boxes;
}

/**
 * Where each block goes when `nodes`, joined by `edges` (from one block's id to another's, read
 * either way), are spread by forces: in the order of `nodes`, near where they were, each
 * connector near its length and no two blocks closer than `ITEM_GAP`. An edge naming a block not
 * among the nodes, or joining a block to itself, is passed over.
 */
export function spreadByForce(
  nodes: readonly LayoutNode[],
  edges: Iterable<{ readonly from: string; readonly to: string }>,
): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const index = new Map<string, number>();
  for (const [at, node] of nodes.entries()) if (!index.has(node.id)) index.set(node.id, at);
  const bodies = bodiesOf(nodes);
  settle(bodies, indexEdges(index, edges));
  return cleared(nodes, bodies).map((box, at) => ({
    id: nodes[at]?.id ?? "",
    x: box.x,
    y: box.y,
  }));
}
