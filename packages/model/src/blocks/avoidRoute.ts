/**
 * @module
 * An elbowed connector that goes around the blocks in its way (#522, ADR-0251). The elbow router
 * (#57) keeps a line out of its own two blocks and nothing else; this takes the route it chose
 * and, when that route runs through another block, looks for a right-angled one that does not.
 *
 * The search is A* on the grid the blocks' own edges make: a column at each box's left and right
 * edge and at both ends, a row at each top and bottom. A shortest right-angled path among boxes
 * runs along such lines, so nothing is missed by looking only there. A bend costs the length of
 * `BEND_COST` units, so the route with fewer turns wins unless it is much longer. Pure and
 * deterministic: boxes are put in a fixed order and ties are broken by the order nodes were
 * reached, so every client draws the same line.
 *
 * The cost is bounded: at most `MAX_OBSTACLES` boxes are read (the ones nearest the line), the
 * grid is at most 2 x `MAX_OBSTACLES` + 2 columns and rows, and the search stops after
 * `MAX_EXPANSIONS` nodes. A line that cannot be routed (an end inside a block, no way through, a
 * number that is no number or past `MAX_COORDINATE`) is left as it was: the answer is the route
 * the elbow router chose, never a crash and never a route through a block it could have kept out of.
 *
 * ```mermaid
 * flowchart LR
 *   ELBOW["Elbow route"] --> CLEAR{"Crosses a box?"}
 *   CLEAR -->|"no"| KEEP["Keep it"]
 *   CLEAR -->|"yes"| GRID["Grid of box edges"] --> SEARCH["A*: length + bends"]
 *   SEARCH -->|"found"| NEW["Corners of the new route"]
 *   SEARCH -->|"none"| KEEP
 * ```
 */
import { STUB } from "./elbowRoute.ts";
import type { RouteBox, RoutePoint } from "./elbowRoute.ts";

/**
 * How far a route keeps from a block it goes around, in board units. Less than `STUB`, so the
 * stub a line leaves its own block by ends outside that block's margin.
 */
export const AVOID_MARGIN = 12;

/**
 * The most blocks one route reads; the rest, the farthest from the line, are ignored.
 */
export const MAX_OBSTACLES = 48;

/**
 * What a turn costs, in board units of length.
 */
export const BEND_COST = 40;

/**
 * The most nodes one search takes from its queue before it gives up.
 */
export const MAX_EXPANSIONS = 40_000;

/**
 * The most boxes one route is offered; a line among more is left as it was, so a dense board
 * costs a line no more than a bounded read.
 */
export const MAX_CONSIDERED = 4096;

/**
 * The largest coordinate magnitude a route is worked out for; a line or a block past it is left
 * as it was, so no sum below loses its precision.
 */
export const MAX_COORDINATE = 1e9;

/**
 * A route as the avoid router reads it: where it starts and ends and the corners between, with
 * the boxes of the blocks it must keep out of.
 */
export interface AvoidInput {
  readonly start: RoutePoint;
  readonly end: RoutePoint;
  readonly via: readonly RoutePoint[];
  /**
   * The boxes to keep out of, which may include the line's own two blocks.
   */
  readonly obstacles: readonly RouteBox[];
  /**
   * Whether the start is a waypoint, not a block's side: the route leaves it with no stub and
   * any way. Used for a stretch of a line between waypoints.
   */
  readonly freeStart?: boolean;
  /**
   * Whether the end is a waypoint: the route meets it with no stub and from any way.
   */
  readonly freeEnd?: boolean;
}

/**
 * The most waypoints a line is routed through; a line with more is left as it was.
 */
export const MAX_AVOID_WAYPOINTS = 8;

/**
 * Stands for any way in a search: a start that may leave any way, a goal that may be met any way.
 */
const ANY_WAY = 4;

/**
 * A box as edges.
 */
interface Edges {
  readonly west: number;
  readonly north: number;
  readonly east: number;
  readonly south: number;
}

/**
 * The four ways along the grid: right, down, left, up.
 */
const STEPS: readonly (readonly [number, number])[] = Object.freeze([
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]);

/**
 * Whether a number is one the router can work with.
 */
function usable(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
}

/**
 * Whether a point is one the router can work with.
 */
function usablePoint(point: RoutePoint): boolean {
  return usable(point.x) && usable(point.y);
}

/**
 * The boxes the router can read, grown by the margin, nearest the line first and at most
 * `MAX_OBSTACLES` of them, in an order that does not depend on how they were given.
 */
export function readObstacles(
  boxes: readonly RouteBox[],
  start: RoutePoint,
  end: RoutePoint,
): Edges[] {
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const kept: { edges: Edges; far: number }[] = [];
  for (const box of boxes) {
    if (![box.x, box.y, box.w, box.h].every(usable) || !(box.w > 0) || !(box.h > 0)) continue;
    const edges = {
      west: box.x - AVOID_MARGIN,
      north: box.y - AVOID_MARGIN,
      east: box.x + box.w + AVOID_MARGIN,
      south: box.y + box.h + AVOID_MARGIN,
    };
    const far = Math.abs((edges.west + edges.east) / 2 - middle.x) +
      Math.abs((edges.north + edges.south) / 2 - middle.y);
    kept.push({ edges, far });
  }
  kept.sort((one, other) =>
    one.far - other.far || one.edges.west - other.edges.west ||
    one.edges.north - other.edges.north ||
    one.edges.east - other.edges.east || one.edges.south - other.edges.south
  );
  return kept.slice(0, MAX_OBSTACLES).map((each) => each.edges);
}

/**
 * Whether the open segment between two points of an axis-aligned run passes through a box's
 * inside; touching its edge does not.
 */
function cuts(box: Edges, from: RoutePoint, to: RoutePoint): boolean {
  const left = Math.min(from.x, to.x);
  const right = Math.max(from.x, to.x);
  const top = Math.min(from.y, to.y);
  const bottom = Math.max(from.y, to.y);
  if (left === right) {
    return box.west < left && left < box.east && top < box.south && bottom > box.north;
  }
  if (top === bottom) {
    return box.north < top && top < box.south && left < box.east && right > box.west;
  }
  // A slanting step is not a right-angled run: it counts as cutting if its bounds do.
  return left < box.east && right > box.west && top < box.south && bottom > box.north;
}

/**
 * Whether a run of points passes through any box.
 */
function blocked(boxes: readonly Edges[], points: readonly RoutePoint[]): boolean {
  for (let at = 1; at < points.length; at++) {
    const from = points[at - 1];
    const to = points[at];
    if (from === undefined || to === undefined) continue;
    if (boxes.some((box) => cuts(box, from, to))) return true;
  }
  return false;
}

/**
 * The unit step a straight run from `from` to `to` takes along an axis, or null when it has no
 * length or is not along an axis.
 */
function stepOf(from: RoutePoint, to: RoutePoint): readonly [number, number] | null {
  if (from.x === to.x && from.y !== to.y) return [0, Math.sign(to.y - from.y)];
  if (from.y === to.y && from.x !== to.x) return [Math.sign(to.x - from.x), 0];
  return null;
}

/**
 * The sorted, distinct values of a list.
 */
function distinct(values: readonly number[]): number[] {
  return [...new Set(values)].sort((one, other) => one - other);
}

/**
 * A grid of the columns and rows boxes' edges and the two ends make, and which of its steps a box
 * stops: `across[row * columns + column]` holds the steps right from that node (1) and down (2)
 * that run through a box.
 */
interface Grid {
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  readonly shut: Uint8Array;
}

/**
 * The grid the boxes and ends make, with each step that runs through a box shut: for a box, the
 * steps right along each row strictly between its top and bottom, from its left column to its
 * right, and the steps down each column strictly between its left and right.
 */
function gridOf(boxes: readonly Edges[], ends: readonly RoutePoint[]): Grid {
  const xs = distinct([
    ...ends.map((end) => end.x),
    ...boxes.flatMap((box) => [box.west, box.east]),
  ]);
  const ys = distinct([
    ...ends.map((end) => end.y),
    ...boxes.flatMap((box) => [box.north, box.south]),
  ]);
  const column = new Map(xs.map((x, at) => [x, at]));
  const row = new Map(ys.map((y, at) => [y, at]));
  const shut = new Uint8Array(xs.length * ys.length);
  for (const box of boxes) {
    // The box's edges are grid lines, so its span in nodes is read from their places.
    const left = column.get(box.west) ?? 0;
    const right = column.get(box.east) ?? 0;
    const top = row.get(box.north) ?? 0;
    const bottom = row.get(box.south) ?? 0;
    // Bit 1 shuts the step right along a row inside the box, bit 2 the step down a column.
    for (let y = top + 1; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        shut[y * xs.length + x] = (shut[y * xs.length + x] ?? 0) | 1;
      }
    }
    for (let x = left + 1; x < right; x++) {
      for (let y = top; y < bottom; y++) {
        shut[y * xs.length + x] = (shut[y * xs.length + x] ?? 0) | 2;
      }
    }
  }
  return { xs, ys, shut };
}

/**
 * Whether the step from a node one way is open: it stays on the grid and runs through no box.
 */
function open(grid: Grid, column: number, row: number, way: number): boolean {
  const columns = grid.xs.length;
  const step = STEPS[way];
  if (step === undefined) return false;
  const toColumn = column + step[0];
  const toRow = row + step[1];
  if (toColumn < 0 || toRow < 0 || toColumn >= columns || toRow >= grid.ys.length) return false;
  // A step right or down is shut at the node it starts from; left or up at the node it reaches.
  const owner = way === 0 || way === 1 ? row * columns + column : toRow * columns + toColumn;
  const bit = way === 0 || way === 2 ? 1 : 2;
  return ((grid.shut[owner] ?? 0) & bit) === 0;
}

/**
 * A search state in the queue.
 */
interface Entry {
  readonly node: number;
  readonly cost: number;
  readonly guess: number;
  readonly order: number;
}

/**
 * Whether one queue entry comes out before another: the lower guess, then the lower cost (deeper
 * first), then the one reached first.
 */
function before(one: Entry, other: Entry): boolean {
  if (one.guess !== other.guess) return one.guess < other.guess;
  if (one.cost !== other.cost) return one.cost > other.cost;
  return one.order < other.order;
}

/**
 * A binary heap of entries.
 */
class Queue {
  readonly #items: Entry[] = [];

  get size(): number {
    return this.#items.length;
  }

  push(entry: Entry): void {
    const items = this.#items;
    items.push(entry);
    let at = items.length - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      const up = items[parent];
      if (up === undefined || !before(entry, up)) break;
      items[at] = up;
      at = parent;
    }
    items[at] = entry;
  }

  pop(): Entry | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (last === undefined || top === undefined) return top;
    if (items.length === 0) return top;
    let at = 0;
    for (;;) {
      let child = at * 2 + 1;
      if (child >= items.length) break;
      const right = items[child + 1];
      const left = items[child];
      if (right !== undefined && left !== undefined && before(right, left)) child++;
      const next = items[child];
      if (next === undefined || !before(next, last)) break;
      items[at] = next;
      at = child;
    }
    items[at] = last;
    return top;
  }
}

/**
 * A state is a node and the way the search arrived at it, 0 to 3, or 4 for the start.
 */
function stateOf(node: number, way: number): number {
  return node * 5 + way;
}

/**
 * One search across a grid: the cheapest cost found to each state, where each came from, and the
 * queue of states still to try.
 */
class Search {
  readonly #grid: Grid;
  readonly #goal: number;
  readonly #last: number;
  readonly #best: Float64Array;
  readonly #parent: Int32Array;
  readonly #queue = new Queue();
  #order = 0;

  constructor(grid: Grid, goal: number, last: number) {
    this.#grid = grid;
    this.#goal = goal;
    this.#last = last;
    const states = grid.xs.length * grid.ys.length * 5;
    this.#best = new Float64Array(states).fill(Infinity);
    this.#parent = new Int32Array(states).fill(-1);
  }

  /**
   * The nodes of the cheapest path from the node `from`, leaving the way `first`, to the goal
   * node, arriving the way `last`, or null when there is none within `MAX_EXPANSIONS` nodes.
   */
  run(from: number, first: number): number[] | null {
    const start = stateOf(from, first);
    this.#best[start] = 0;
    this.#push(start, 0, this.#distance(from));
    let expanded = 0;
    for (let entry = this.#queue.pop(); entry !== undefined; entry = this.#queue.pop()) {
      if (entry.cost > (this.#best[entry.node] ?? Infinity)) continue;
      if (++expanded > MAX_EXPANSIONS) return null;
      const node = Math.floor(entry.node / 5);
      if (node !== this.#goal) this.#spread(entry, node);
      else if (this.#last === ANY_WAY || entry.node % 5 === this.#last) {
        return this.#nodes(entry.node);
      } else this.#turnIntoStub(entry);
    }
    return null;
  }

  /**
   * Arriving at the goal the wrong way costs the turn into the end's stub.
   */
  #turnIntoStub(entry: Entry): void {
    const done = entry.cost + BEND_COST;
    const key = stateOf(this.#goal, this.#last);
    if (this.#reach(key, entry.node, done)) this.#push(key, done, done);
  }

  /**
   * Tries each way on from a node, but not back the way it came.
   */
  #spread(entry: Entry, node: number): void {
    const { xs, ys } = this.#grid;
    const way = entry.node % 5;
    const column = node % xs.length;
    const row = Math.floor(node / xs.length);
    for (let next = 0; next < 4; next++) {
      if (way < 4 && (next + 2) % 4 === way) continue;
      if (!open(this.#grid, column, row, next)) continue;
      const step = STEPS[next];
      if (step === undefined) continue;
      const target = (row + step[1]) * xs.length + column + step[0];
      const length = Math.abs((xs[target % xs.length] ?? 0) - (xs[column] ?? 0)) +
        Math.abs((ys[Math.floor(target / xs.length)] ?? 0) - (ys[row] ?? 0));
      const cost = entry.cost + length + (way < 4 && next !== way ? BEND_COST : 0);
      const key = stateOf(target, next);
      if (this.#reach(key, entry.node, cost)) {
        this.#push(key, cost, cost + this.#distance(target));
      }
    }
  }

  /**
   * Notes that `state` can be reached from `from` for `cost`; false when something cheaper has.
   */
  #reach(state: number, from: number, cost: number): boolean {
    if (cost >= (this.#best[state] ?? Infinity)) return false;
    this.#best[state] = cost;
    this.#parent[state] = from;
    return true;
  }

  #push(node: number, cost: number, guess: number): void {
    this.#queue.push({ node, cost, guess, order: this.#order++ });
  }

  /**
   * The straight-line distance along both axes from a node to the goal, which no path beats.
   */
  #distance(node: number): number {
    const { xs, ys } = this.#grid;
    return Math.abs((xs[node % xs.length] ?? 0) - (xs[this.#goal % xs.length] ?? 0)) +
      Math.abs(
        (ys[Math.floor(node / xs.length)] ?? 0) -
          (ys[Math.floor(this.#goal / xs.length)] ?? 0),
      );
  }

  /**
   * The nodes of the path ending at the state `goal`, from the start, read back.
   */
  #nodes(goal: number): number[] {
    const nodes: number[] = [];
    for (let state = goal; state >= 0; state = this.#parent[state] ?? -1) {
      const node = Math.floor(state / 5);
      if (nodes[nodes.length - 1] !== node) nodes.push(node);
    }
    return nodes.reverse();
  }
}

/**
 * The points of a path with a repeated point and a point in a straight run left out.
 */
function simplified(points: readonly RoutePoint[]): RoutePoint[] {
  const kept: RoutePoint[] = [];
  for (const point of points) {
    const last = kept[kept.length - 1];
    if (last !== undefined && last.x === point.x && last.y === point.y) continue;
    kept.push(point);
  }
  for (let at = kept.length - 2; at > 0; at--) {
    const before = kept[at - 1];
    const here = kept[at];
    const after = kept[at + 1];
    if (before === undefined || here === undefined || after === undefined) continue;
    const straight = (before.x === here.x && here.x === after.x) ||
      (before.y === here.y && here.y === after.y);
    if (straight) kept.splice(at, 1);
  }
  return kept;
}

/**
 * The index of the grid node at `point`, whose coordinates are on the grid by construction.
 */
function nodeAt(grid: Grid, point: RoutePoint): number {
  return grid.ys.indexOf(point.y) * grid.xs.length + grid.xs.indexOf(point.x);
}

/**
 * The corners of a route from `input.start` to `input.end` that keeps out of `input.obstacles`
 * (each grown by `AVOID_MARGIN`), found from the route the elbow router chose: that route's own
 * corners when it already keeps out of every box, a new set when it did not and one was found,
 * and the route's own corners again when none was. A line with an end inside a box, or with a
 * number the router cannot work with, is left as it was.
 */
export function avoidRoute(input: AvoidInput): readonly RoutePoint[] {
  const { start, end, via } = input;
  if (![start, end, ...via].every(usablePoint)) return via;
  if (input.obstacles.length > MAX_CONSIDERED) return via;
  const boxes = readObstacles(input.obstacles, start, end);
  if (boxes.length === 0) return via;
  // The line leaves each end on a block straight out for a stub; the search starts and stops
  // beyond them, and the stubs themselves, which cross the margin of the line's own blocks, are
  // not checked. A waypoint has no stub.
  const out = stepOf(start, via[0] ?? end);
  const into = stepOf(via[via.length - 1] ?? start, end);
  if (out === null || into === null) return via;
  const stubStart = input.freeStart === true ? 0 : STUB;
  const stubEnd = input.freeEnd === true ? 0 : STUB;
  const first = { x: start.x + out[0] * stubStart, y: start.y + out[1] * stubStart };
  const last = { x: end.x - into[0] * stubEnd, y: end.y - into[1] * stubEnd };
  const between = [first, ...via, last];
  if (!reaches(start, first, via[0] ?? last) || !reaches(end, last, via[via.length - 1] ?? first)) {
    return via;
  }
  if (!blocked(boxes, between)) return via;
  if (boxes.some((box) => inside(box, first) || inside(box, last))) return via;
  const grid = gridOf(boxes, [first, last]);
  const way = (step: readonly [number, number], free: boolean) =>
    free ? ANY_WAY : STEPS.findIndex((each) => each[0] === step[0] && each[1] === step[1]);
  const search = new Search(grid, nodeAt(grid, last), way(into, input.freeEnd === true));
  const nodes = search.run(nodeAt(grid, first), way(out, input.freeStart === true));
  if (nodes === null) return via;
  const columns = grid.xs.length;
  const points = nodes.map((node) => ({
    x: grid.xs[node % columns] ?? 0,
    y: grid.ys[Math.floor(node / columns)] ?? 0,
  }));
  const found = simplified([start, ...points, end]);
  return blocked(boxes, [first, ...points, last]) ? via : found.slice(1, -1);
}

/**
 * Whether the stub from `from` to `stub` ends no farther along than `next`, the point the line
 * runs to after it, so the search may start at the stub's end.
 */
function reaches(from: RoutePoint, stub: RoutePoint, next: RoutePoint): boolean {
  return Math.abs(stub.x - from.x) + Math.abs(stub.y - from.y) <=
    Math.abs(next.x - from.x) + Math.abs(next.y - from.y);
}

/**
 * Whether a point is inside a box, an edge not counting.
 */
function inside(box: Edges, point: RoutePoint): boolean {
  return box.west < point.x && point.x < box.east && box.north < point.y && point.y < box.south;
}

/**
 * A route that passes through waypoints, as the avoid router reads it: `via` are all the corners
 * between the ends, the waypoints among them or on a run between two of them.
 */
export interface AvoidThroughInput extends AvoidInput {
  /**
   * The waypoints the line passes through, in order along it.
   */
  readonly waypoints: readonly RoutePoint[];
}

/**
 * Whether a point lies on the run between two points, an end counting.
 */
function onRun(from: RoutePoint, to: RoutePoint, point: RoutePoint): boolean {
  const cross = (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
  return cross === 0 && point.x >= Math.min(from.x, to.x) && point.x <= Math.max(from.x, to.x) &&
    point.y >= Math.min(from.y, to.y) && point.y <= Math.max(from.y, to.y);
}

/**
 * Whether two points are the same place.
 */
function samePlace(one: RoutePoint, other: RoutePoint): boolean {
  return one.x === other.x && one.y === other.y;
}

/**
 * A run of points with each point that repeats the one before left out.
 */
function withoutRepeats(points: readonly RoutePoint[]): RoutePoint[] {
  const kept: RoutePoint[] = [];
  for (const point of points) {
    const last = kept[kept.length - 1];
    if (last === undefined || !samePlace(last, point)) kept.push(point);
  }
  return kept;
}

/**
 * The route cut at each waypoint into the stretch from one waypoint to the next (the ends count
 * as the first and last), each stretch the points from its start to its end, or null when a
 * waypoint is not on the route, or not after the one before it.
 */
function stretchesOf(
  route: readonly RoutePoint[],
  waypoints: readonly RoutePoint[],
): RoutePoint[][] | null {
  const stretches: RoutePoint[][] = [];
  let current: RoutePoint[] = [];
  let taken = 0;
  let run = 0;
  let along = -1;
  for (const waypoint of waypoints) {
    // The run the waypoint lies on, looked for from the run the one before it lay on, and no
    // nearer that run's start than the one before it.
    for (; run + 1 < route.length; run++) {
      const from = route[run];
      const to = route[run + 1];
      if (from === undefined || to === undefined || !onRun(from, to, waypoint)) {
        along = -1;
        continue;
      }
      const distance = Math.abs(waypoint.x - from.x) + Math.abs(waypoint.y - from.y);
      if (distance >= along) {
        along = distance;
        break;
      }
      return null;
    }
    if (run + 1 >= route.length) return null;
    current.push(...route.slice(taken, run + 1), waypoint);
    stretches.push(withoutRepeats(current));
    current = [waypoint];
    taken = run + 1;
  }
  current.push(...route.slice(taken));
  stretches.push(withoutRepeats(current));
  return stretches;
}

/**
 * The corners of a route from `input.start` to `input.end` through `input.waypoints` that keeps
 * out of `input.obstacles`: each stretch between two waypoints is routed like a whole line by
 * `avoidRoute`, but with no stub at a waypoint, which the line meets and leaves any way. A line
 * that passes through a waypoint is still drawn through it. A stretch that cannot be routed, or
 * has a waypoint inside a block, is left as it was, and so is the whole line when it has more than
 * `MAX_AVOID_WAYPOINTS` waypoints or a waypoint that is not on its route.
 */
export function avoidThrough(input: AvoidThroughInput): readonly RoutePoint[] {
  const { start, end, via, waypoints } = input;
  if (waypoints.length === 0) return avoidRoute(input);
  if (waypoints.length > MAX_AVOID_WAYPOINTS || ![...waypoints, start, end].every(usablePoint)) {
    return via;
  }
  const stretches = stretchesOf(withoutRepeats([start, ...via, end]), waypoints);
  if (stretches === null) return via;
  const corners: RoutePoint[] = [];
  stretches.forEach((stretch, at) => {
    const from = stretch[0];
    const to = stretch[stretch.length - 1];
    if (from === undefined || to === undefined) return;
    // Each stretch is a line of its own; only its ends that are blocks' sides have stubs.
    const mid = stretch.slice(1, -1);
    const found = stretch.length < 2 ? [] : avoidRoute({
      start: from,
      end: to,
      via: mid,
      obstacles: input.obstacles,
      freeStart: at > 0,
      freeEnd: at < stretches.length - 1,
    });
    corners.push(...found);
    if (at < stretches.length - 1) corners.push(to);
  });
  return simplified([start, ...corners, end]).slice(1, -1);
}
