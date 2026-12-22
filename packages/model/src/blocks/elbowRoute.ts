/**
 * @module
 * Where an elbowed connector runs (#57): at right angles from one end to the other, leaving each
 * block straight out from its side for a short stub, never through either end's block, with the
 * fewest bends there are (at most four), the shortest of those. Pure and deterministic, so every
 * replica and every drawing draws the same route. Routing around other blocks is not done, as
 * the reference whiteboard does not.
 *
 * The route is found among a few candidates rather than searched for: straight, one bend, two
 * bends through a line between or beside the blocks, three bends around them. The candidates are
 * tried with the fewest bends first and the first count that has a route that works wins, so most
 * routes cost a dozen candidates, and routing a thousand moving lines fits in a few milliseconds.
 *
 * ```mermaid
 * flowchart LR
 *   ENDS["Each end: point, the side's way out, its block"] --> STUBS["Stubs 24 units out"]
 *   STUBS --> CANDIDATES["Candidates: 0 to 3 bends between the stubs"]
 *   CANDIDATES --> CHECK["No turning back, nothing through an end's block"]
 *   CHECK --> BEST["Fewest bends, then shortest"]
 * ```
 */

/**
 * A point on the board, in board units.
 */
export interface RoutePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A rectangle on the board, in board units.
 */
export interface RouteBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A way along an axis: right (1, 0), left (-1, 0), down (0, 1) or up (0, -1).
 */
export interface AxisWay {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

/**
 * One end of an elbowed route: where it is, the way it leaves (straight out of its block's side,
 * or null for a free end, which may leave any way), and its block's box, which the route keeps out
 * of, or null.
 */
export interface ElbowEnd {
  readonly point: RoutePoint;
  readonly way: AxisWay | null;
  readonly box: RouteBox | null;
}

/**
 * A route worked out: its points from start to end, corners only, and its bends and length.
 */
export interface ElbowRoute {
  readonly points: readonly RoutePoint[];
  readonly bends: number;
  readonly length: number;
}

/**
 * How far a route goes straight out of a block before it may turn, in board units.
 */
export const STUB = 24;

/**
 * The four ways, right, down, left, up.
 */
export const AXIS_WAYS: readonly AxisWay[] = Object.freeze([
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
]);

/**
 * The axis way nearest a direction: the larger part of it wins, across before down at a tie.
 */
export function nearestWay(dx: number, dy: number): AxisWay {
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? { x: -1, y: 0 } : { x: 1, y: 0 };
  return dy < 0 ? { x: 0, y: -1 } : { x: 0, y: 1 };
}

/**
 * Within this of each other, two coordinates are the same.
 */
const EPSILON = 1e-9;

/**
 * The most points a candidate has: the start, its stub, three corners, the end's stub, the end.
 */
const MOST_POINTS = 7;

/**
 * What every search of one routing shares: the candidate being checked, and the fewest bends any
 * search has found, so a candidate with more is passed over unmeasured.
 */
interface Scratch {
  readonly x: Float64Array;
  readonly y: Float64Array;
  count: number;
  bound: number;
  length: number;
  shortest: number;
}

/**
 * The one scratch every routing uses in turn: routing runs start to end without yielding, so no
 * two ever share it at once, and checking a candidate allocates nothing.
 */
const SCRATCH: Scratch = {
  x: new Float64Array(MOST_POINTS),
  y: new Float64Array(MOST_POINTS),
  count: 0,
  bound: Infinity,
  length: 0,
  shortest: 0,
};

/**
 * One search for a route: the two ends, their stubs, whether it keeps out of the end blocks, the
 * lines a route may turn along, the fewest bends it can have, and the best found so far. Searches
 * are kept in a pool and filled again for each routing, and candidates are written into the
 * scratch, so routing a moving line allocates almost nothing and a thousand of them route in a
 * few milliseconds.
 */
interface Search {
  start: ElbowEnd;
  end: ElbowEnd;
  /**
   * Where each stub ends: a stub's length straight out of a side, or the end itself when free.
   */
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  /**
   * Whether its candidates keep out of the end blocks.
   */
  avoid: boolean;
  /**
   * The lines a route may turn along across and down, worked out the first time a level needs
   * them: most routes are found with one turn, which needs none.
   */
  readonly xs: number[];
  readonly ys: number[];
  lined: boolean;
  /**
   * The fewest bends any of its candidates can have, from the ways its ends leave and where its
   * stubs are: a search that cannot beat the best found so far is passed over.
   */
  least: number;
  bends: number;
  length: number;
  shortest: number;
  /**
   * The best candidate so far, as `tryRoute` takes it: how many corners, -1 when none was found,
   * then their coordinates.
   */
  inner: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
}

/**
 * The searches every routing fills in turn, grown to the most pairs of ends one has had (16, four
 * sides each), and the order one routing tries its searches in.
 */
const POOL: Search[] = [];
const ORDER: Search[] = [];

/**
 * The orthogonal route between two ends with the fewest bends, the shortest of those; null when
 * a number is not finite. Two ends whose blocks overlap so that no route stays out of both are
 * routed as if the blocks were not there.
 */
export function routeElbow(start: ElbowEnd, end: ElbowEnd): ElbowRoute | null {
  return routeAmong([start], [end])?.route ?? null;
}

/**
 * A route chosen among several ends, and the two ends it runs between.
 */
export interface ChosenRoute {
  readonly route: ElbowRoute;
  readonly start: ElbowEnd;
  readonly end: ElbowEnd;
}

/**
 * The best route between any of `starts` and any of `ends` (the sides an end may leave by), as
 * `routeElbow` chooses one; null when none has finite numbers. Every pair is tried a level at a
 * time, the most promising first, so a pair needing three turns is only searched that deep when no
 * pair needs fewer.
 */
export function routeAmong(
  starts: readonly ElbowEnd[],
  ends: readonly ElbowEnd[],
): ChosenRoute | null {
  const first = starts.find(finite);
  const last = ends.find(finite);
  if (first === undefined || last === undefined) return null;
  for (const avoid of [true, false]) {
    SCRATCH.bound = Infinity;
    ORDER.length = 0;
    for (const start of starts) {
      if (!finite(start)) continue;
      for (const end of ends) {
        if (finite(end)) ORDER.push(searchFor(ORDER.length, start, end, avoid));
      }
    }
    ORDER.sort(byLeast);
    const best = bestOf(ORDER);
    if (best !== null) return best;
  }
  return { route: fallback(first, last), start: first, end: last };
}

/**
 * Orders searches by the fewest bends each can have, the most promising first.
 */
function byLeast(one: Search, other: Search): number {
  return one.least - other.least;
}

/**
 * Whether an end's point is a finite place on the board.
 */
function finite(end: ElbowEnd): boolean {
  return Number.isFinite(end.point.x) && Number.isFinite(end.point.y);
}

/**
 * The pool's search `at`, filled for a route between two ends, nothing found yet.
 */
function searchFor(at: number, start: ElbowEnd, end: ElbowEnd, avoid: boolean): Search {
  const search = POOL[at] ?? emptySearch(start, end);
  POOL[at] = search;
  search.start = start;
  search.end = end;
  search.sx = reach(start, "x");
  search.sy = reach(start, "y");
  search.ex = reach(end, "x");
  search.ey = reach(end, "y");
  search.avoid = avoid;
  search.lined = false;
  search.least = leastBends(search);
  search.bends = Infinity;
  search.length = Infinity;
  search.shortest = 0;
  search.inner = -1;
  return search;
}

/**
 * Where an end's stub ends on one axis: a stub's length straight out of its side, or the end
 * itself when it is free and may leave any way.
 */
function reach(end: ElbowEnd, axis: "x" | "y"): number {
  return end.point[axis] + (end.way === null ? 0 : end.way[axis] * STUB);
}

/**
 * A new search for the pool, to be filled.
 */
function emptySearch(start: ElbowEnd, end: ElbowEnd): Search {
  return {
    start,
    end,
    sx: 0,
    sy: 0,
    ex: 0,
    ey: 0,
    avoid: true,
    xs: [],
    ys: [],
    lined: false,
    least: 0,
    bends: Infinity,
    length: Infinity,
    shortest: 0,
    inner: -1,
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 0,
    x3: 0,
    y3: 0,
  };
}

/**
 * The best route of every search, its candidates tried in three levels, one, two and three turns
 * between the stubs: a level's best is kept once no later level could have as few bends. Null
 * when none works.
 */
function bestOf(searches: readonly Search[]): ChosenRoute | null {
  let best: Search | null = null;
  for (const [level, enough] of LEVELS) {
    for (const search of searches) {
      if (search.least > SCRATCH.bound) continue;
      level(search);
      if (search.inner === -1) continue;
      if (best === null || better(search.bends, search.length, search.shortest, best)) {
        best = search;
      }
    }
    if (best !== null && best.bends <= enough) break;
  }
  if (best === null) return null;
  build(best, best.inner, best.x1, best.y1, best.x2, best.y2, best.x3, best.y3);
  const points: RoutePoint[] = [];
  for (let at = 0; at < SCRATCH.count; at++) {
    points.push({ x: SCRATCH.x[at] ?? 0, y: SCRATCH.y[at] ?? 0 });
  }
  return {
    route: { points, bends: best.bends, length: best.length },
    start: best.start,
    end: best.end,
  };
}

/**
 * The fewest bends a search's route can have, leaving along its start's way and arriving against
 * its end's; every bend turns a quarter. Leaving and arriving the same way takes none when the
 * stubs are in line, one ahead of the other, two when the end's stub is ahead, and four when it is
 * level or behind. Arriving back the way it left takes two, or four when the stubs are level
 * across. Across each other takes one when the end's stub is ahead on both, else three. A free end
 * gives no bound.
 */
function leastBends(search: Search): number {
  const out = search.start.way;
  const into = search.end.way;
  if (out === null || into === null) return 0;
  const dx = search.ex - search.sx;
  const dy = search.ey - search.sy;
  const ahead = dx * out.x + dy * out.y;
  const beside = Math.abs(dx * out.y - dy * out.x);
  if (out.x === -into.x && out.y === -into.y) {
    if (beside < EPSILON && ahead >= -EPSILON) return 0;
    return ahead > EPSILON ? 2 : 4;
  }
  if (out.x === into.x && out.y === into.y) return beside > EPSILON ? 2 : 4;
  // Arriving travels against the end's side's way out.
  const arriving = -(dx * into.x + dy * into.y);
  return ahead >= -EPSILON && arriving >= -EPSILON ? 1 : 3;
}

/**
 * The three levels of candidates, each with the most bends that ends the search after it.
 */
const LEVELS = Object.freeze(
  [[oneTurn, 1], [twoTurns, 2], [threeTurns, Infinity]] as const,
);

/**
 * Works out the lines a search may turn along, across and down, once.
 */
function line(search: Search): void {
  if (search.lined) return;
  const { start, end } = search;
  lines(search.xs, search.sx, search.ex, start.box, end.box, "x");
  lines(search.ys, search.sy, search.ey, start.box, end.box, "y");
  search.lined = true;
}

/**
 * The candidates with no turn or one between the stubs.
 */
function oneTurn(search: Search): void {
  const { sx, sy, ex, ey } = search;
  tryRoute(search, 0, 0, 0, 0, 0, 0, 0);
  tryRoute(search, 1, ex, sy, 0, 0, 0, 0);
  tryRoute(search, 1, sx, ey, 0, 0, 0, 0);
}

/**
 * The candidates turning twice between the stubs, through a line across or down.
 */
function twoTurns(search: Search): void {
  const { sx, sy, ex, ey } = search;
  line(search);
  for (const x of search.xs) tryRoute(search, 2, x, sy, x, ey, 0, 0);
  for (const y of search.ys) tryRoute(search, 2, sx, y, ex, y, 0, 0);
}

/**
 * The candidates turning three times between the stubs, around the blocks.
 */
function threeTurns(search: Search): void {
  const { sx, sy, ex, ey } = search;
  line(search);
  for (const x of search.xs) {
    for (const y of search.ys) {
      tryRoute(search, 3, x, sy, x, y, ex, y);
      tryRoute(search, 3, sx, y, x, y, x, ey);
    }
  }
}

/**
 * Writes into `values` the lines a route may turn along on one axis: halfway between the stubs,
 * and just outside the end blocks on either side, each once. A line through a stub would only give
 * a candidate with fewer turns, which a level before has tried.
 */
function lines(
  values: number[],
  from: number,
  to: number,
  one: RouteBox | null,
  other: RouteBox | null,
  axis: "x" | "y",
): void {
  const middle = (from + to) / 2;
  values.length = 0;
  values.push(middle);
  let low = Infinity;
  let high = -Infinity;
  for (const box of [one, other]) {
    if (box === null) continue;
    const near = axis === "x" ? box.x : box.y;
    low = Math.min(low, near - STUB);
    high = Math.max(high, near + (axis === "x" ? box.w : box.h) + STUB);
  }
  if (low === Infinity) return;
  if (low !== middle) values.push(low);
  if (high !== middle && high !== low) values.push(high);
}

/**
 * Adds a point to the candidate, leaving out a repeat and a point in the middle of a straight run
 * (unless the run turns back there, which the check then refuses).
 */
function addPoint(x: number, y: number): void {
  const { x: xs, y: ys } = SCRATCH;
  const count = SCRATCH.count;
  if (count > 0) {
    const lastX = xs[count - 1] ?? 0;
    const lastY = ys[count - 1] ?? 0;
    if (Math.abs(lastX - x) < EPSILON && Math.abs(lastY - y) < EPSILON) return;
    if (count >= 2) {
      const beforeX = xs[count - 2] ?? 0;
      const beforeY = ys[count - 2] ?? 0;
      const across = (beforeX - lastX) * (lastY - y) - (beforeY - lastY) * (lastX - x);
      const ahead = (lastX - beforeX) * (x - lastX) + (lastY - beforeY) * (y - lastY);
      if (Math.abs(across) < EPSILON && ahead > 0) SCRATCH.count--;
    }
  }
  xs[SCRATCH.count] = x;
  ys[SCRATCH.count] = y;
  SCRATCH.count++;
}

/**
 * Writes one candidate into the scratch: the start, its stub, `inner` corners, the end's stub and
 * the end.
 */
function build(
  search: Search,
  inner: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  const { start, end } = search;
  SCRATCH.count = 0;
  addPoint(start.point.x, start.point.y);
  addPoint(search.sx, search.sy);
  if (inner > 0) addPoint(x1, y1);
  if (inner > 1) addPoint(x2, y2);
  if (inner > 2) addPoint(x3, y3);
  addPoint(search.ex, search.ey);
  addPoint(end.point.x, end.point.y);
}

/**
 * Checks one candidate and keeps it when it beats the best so far. One with more bends than any
 * search has found is passed over unmeasured.
 */
function tryRoute(
  search: Search,
  inner: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  build(search, inner, x1, y1, x2, y2, x3, y3);
  const bends = SCRATCH.count - 2;
  if (bends > SCRATCH.bound || !measure(search)) return;
  if (!better(bends, SCRATCH.length, SCRATCH.shortest, search)) return;
  search.bends = bends;
  search.length = SCRATCH.length;
  search.shortest = SCRATCH.shortest;
  SCRATCH.bound = Math.min(SCRATCH.bound, bends);
  search.inner = inner;
  search.x1 = x1;
  search.y1 = y1;
  search.x2 = x2;
  search.y2 = y2;
  search.x3 = x3;
  search.y3 = y3;
}

/**
 * Whether a route beats the best so far: fewer bends, or as many and shorter, or as short with its
 * shortest piece longer, so a step between two blocks sits halfway between them.
 */
function better(bends: number, length: number, shortest: number, best: Search): boolean {
  if (bends !== best.bends) return bends < best.bends;
  if (length < best.length - EPSILON) return true;
  return length < best.length + EPSILON && shortest > best.shortest + EPSILON;
}

/**
 * Whether the candidate in the scratch works (every piece along an axis, never turning back,
 * leaving and arriving straight out of each side, through no box), its length and shortest piece
 * written into the scratch when it does.
 */
function measure(search: Search): boolean {
  const { x: xs, y: ys, count } = SCRATCH;
  if (count < 2) return false;
  let length = 0;
  let shortest = Infinity;
  let wayX = 0;
  let wayY = 0;
  for (let at = 1; at < count; at++) {
    const fromX = xs[at - 1] ?? 0;
    const fromY = ys[at - 1] ?? 0;
    const toX = xs[at] ?? 0;
    const toY = ys[at] ?? 0;
    const dx = toX - fromX;
    const dy = toY - fromY;
    // Along an axis only, and never straight back the way it came.
    const flat = Math.abs(dy) < EPSILON;
    if (flat === Math.abs(dx) < EPSILON) return false;
    const nextX = flat ? Math.sign(dx) : 0;
    const nextY = flat ? 0 : Math.sign(dy);
    if (at > 1 && nextX === -wayX && nextY === -wayY) return false;
    const out = search.start.way;
    if (at === 1 && out !== null && (nextX !== out.x || nextY !== out.y)) return false;
    wayX = nextX;
    wayY = nextY;
    if (
      search.avoid && (crosses(fromX, fromY, toX, toY, search.start.box) ||
        crosses(fromX, fromY, toX, toY, search.end.box))
    ) return false;
    const piece = Math.abs(dx) + Math.abs(dy);
    length += piece;
    shortest = Math.min(shortest, piece);
  }
  // A side's end is arrived at straight into it.
  const into = search.end.way;
  if (into !== null && (wayX !== -into.x || wayY !== -into.y)) return false;
  SCRATCH.length = length;
  SCRATCH.shortest = shortest;
  return true;
}

/**
 * Whether a segment passes through a box's inside (its edges are allowed).
 */
function crosses(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  box: RouteBox | null,
): boolean {
  if (box === null) return false;
  const inset = 0.5;
  const left = box.x + inset;
  const right = box.x + box.w - inset;
  const top = box.y + inset;
  const bottom = box.y + box.h - inset;
  if (right <= left || bottom <= top) return false;
  return Math.max(fromX, toX) > left && Math.min(fromX, toX) < right &&
    Math.max(fromY, toY) > top && Math.min(fromY, toY) < bottom;
}

/**
 * An L-shaped route, across then down, when nothing else works.
 */
function fallback(start: ElbowEnd, end: ElbowEnd): ElbowRoute {
  const corner = { x: end.point.x, y: start.point.y };
  const points = [start.point, corner, end.point].filter((point, at, all) => {
    const before = all[at - 1];
    return before === undefined ||
      Math.abs(before.x - point.x) >= EPSILON || Math.abs(before.y - point.y) >= EPSILON;
  });
  // Ends on one point: a route of no length, which a path refuses.
  if (points.length < 2) return { points: [start.point, end.point], bends: 0, length: 0 };
  let length = 0;
  for (let at = 1; at < points.length; at++) {
    const from = points[at - 1];
    const to = points[at];
    if (from !== undefined && to !== undefined) {
      length += Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    }
  }
  return { points, bends: points.length - 2, length };
}
