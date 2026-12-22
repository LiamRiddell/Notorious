/**
 * @module
 * What a lasso takes (#169, ADR-0140): a freeform loop drawn on the board, closed from its last
 * point back to its first, takes a block only when it holds the whole block, as the reference
 * whiteboard's lasso must "completely encase" what it selects. The pointer's lasso and
 * `board.selection.lasso` share this one rule, so a person and an agent take the same blocks for
 * the same loop.
 *
 * Inside is read by the even-odd rule, so a loop that crosses itself leaves the part it wraps
 * twice outside. A box is held when a corner is inside and no edge of the loop meets it, on its
 * sides or inside it: with nothing of the loop on or in the box, the whole box lies on that
 * corner's side, and a loop that dips into a box between its corners meets it. A turned block
 * (ADR-0104) is held by its turned corners.
 *
 * The loop's edges are sorted into horizontal bands once, so each question reads only the edges
 * that reach its height, and those whose box misses the block's are passed over at once.
 *
 * ```mermaid
 * flowchart LR
 *   POINTS["The points drawn"] --> LOOP["LassoLoop.of: closed, banded"]
 *   LOOP --> CORNERS{"A corner inside?"}
 *   CORNERS -->|"no"| OUT["Not taken"]
 *   CORNERS -->|"yes"| CROSS{"Does any edge of the loop meet the box?"}
 *   CROSS -->|"yes"| OUT
 *   CROSS -->|"no"| IN["Taken"]
 * ```
 */
import { type AreaRect, isMeasurable } from "./areaRules.ts";
import { turnedCorners, turns } from "./turning.ts";

/**
 * A point of a lasso's loop, in board units.
 */
export interface LassoPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The most points one loop keeps: the pointer stops adding past it, and the command refuses more.
 */
export const MAX_LASSO_POINTS = 10_000;

/**
 * The furthest from the origin a loop's point may sit, in board units, as an area command's
 * rectangle may.
 */
export const LASSO_LIMIT = 1e9;

/**
 * The most bands a loop's edges are sorted into.
 */
const MOST_BANDS = 512;

/**
 * A straight stretch from `a` to `b`, in board units: one edge of a loop, or of what it may hold.
 */
export interface LassoSegment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

/**
 * The sign of the turn from `a` to `b` to `c`: positive one way, negative the other, 0 on a line.
 */
function turn(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
}

/**
 * Whether point `c` lies on the segment from `a` to `b`, given that the three are on one line.
 */
function within(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  return Math.min(ax, bx) <= cx && cx <= Math.max(ax, bx) && Math.min(ay, by) <= cy &&
    cy <= Math.max(ay, by);
}

/**
 * Whether two segments meet anywhere, ends and overlaps included.
 */
export function segmentsMeet(one: LassoSegment, other: LassoSegment): boolean {
  const { ax, ay, bx, by } = one;
  const first = turn(ax, ay, bx, by, other.ax, other.ay);
  const second = turn(ax, ay, bx, by, other.bx, other.by);
  const third = turn(other.ax, other.ay, other.bx, other.by, ax, ay);
  const fourth = turn(other.ax, other.ay, other.bx, other.by, bx, by);
  if (first !== second && third !== fourth) return true;
  // Points on a line with the other segment meet it only where they lie on it.
  if (first === 0 && within(ax, ay, bx, by, other.ax, other.ay)) return true;
  if (second === 0 && within(ax, ay, bx, by, other.bx, other.by)) return true;
  if (third === 0 && within(other.ax, other.ay, other.bx, other.by, ax, ay)) return true;
  return fourth === 0 && within(other.ax, other.ay, other.bx, other.by, bx, by);
}

/**
 * Whether `point` lies strictly inside the convex outline `corners`, never on its sides.
 */
function strictlyInside(corners: readonly LassoPoint[], x: number, y: number): boolean {
  let side = 0;
  for (let at = 0; at < corners.length; at++) {
    const from = corners[at];
    const to = corners[(at + 1) % corners.length];
    if (from === undefined || to === undefined) return false;
    const sign = turn(from.x, from.y, to.x, to.y, x, y);
    if (sign === 0 || (side !== 0 && sign !== side)) return false;
    side = sign;
  }
  return side !== 0;
}

/**
 * The points a loop is read from: finite, within LASSO_LIMIT, with a point the same as the one
 * before it left out. Undefined when there are more than MAX_LASSO_POINTS.
 */
function cleaned(points: readonly LassoPoint[]): LassoPoint[] | undefined {
  if (points.length > MAX_LASSO_POINTS) return undefined;
  const kept: LassoPoint[] = [];
  for (const point of points) {
    const { x, y } = point;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (Math.abs(x) > LASSO_LIMIT || Math.abs(y) > LASSO_LIMIT) continue;
    const last = kept.at(-1);
    if (last !== undefined && last.x === x && last.y === y) continue;
    kept.push({ x, y });
  }
  return kept;
}

/**
 * The upright rectangle around `points`.
 */
function boundsOf(points: readonly LassoPoint[]): AreaRect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * A closed loop drawn with the lasso, ready to say what it holds.
 */
export class LassoLoop {
  /**
   * The upright rectangle around the loop, the first filter for what it may hold.
   */
  readonly bounds: AreaRect;
  readonly #edges: readonly LassoSegment[];
  readonly #bands: readonly (readonly LassoSegment[])[];
  readonly #count: number;
  readonly #bandHeight: number;

  private constructor(points: readonly LassoPoint[], bounds: AreaRect) {
    this.bounds = bounds;
    const edges: LassoSegment[] = [];
    for (let at = 0; at < points.length; at++) {
      const from = points[at];
      const to = points[(at + 1) % points.length];
      if (from !== undefined && to !== undefined) {
        edges.push({ ax: from.x, ay: from.y, bx: to.x, by: to.y });
      }
    }
    this.#edges = edges;
    this.#count = Math.max(1, Math.min(MOST_BANDS, edges.length));
    this.#bandHeight = bounds.h / this.#count;
    const bands: LassoSegment[][] = Array.from({ length: this.#count }, () => []);
    for (const edge of edges) {
      const last = this.#band(Math.max(edge.ay, edge.by));
      for (let band = this.#band(Math.min(edge.ay, edge.by)); band <= last; band++) {
        bands[band]?.push(edge);
      }
    }
    this.#bands = bands;
  }

  /**
   * The loop through `points`, closed from the last back to the first; undefined when it holds
   * nothing: fewer than three usable points, more than MAX_LASSO_POINTS, or no width or no height.
   * A point that is not finite, or past LASSO_LIMIT, is left out.
   */
  static of(points: readonly LassoPoint[]): LassoLoop | undefined {
    const kept = cleaned(points);
    if (kept === undefined || kept.length < 3) return undefined;
    const bounds = boundsOf(kept);
    if (!(bounds.w > 0) || !(bounds.h > 0)) return undefined;
    return new LassoLoop(kept, bounds);
  }

  /**
   * How many edges the loop has, its closing edge included.
   */
  get edges(): number {
    return this.#edges.length;
  }

  /**
   * The band a height falls in, held to the bands there are.
   */
  #band(y: number): number {
    if (!(this.#bandHeight > 0)) return 0;
    const band = Math.floor((y - this.bounds.y) / this.#bandHeight);
    return Math.max(0, Math.min(this.#count - 1, band));
  }

  /**
   * Whether any edge of the loop meets `stretch`, ends and overlaps included. Only the bands the
   * stretch reaches are read, and an edge whose box misses the stretch's box is passed over; an
   * edge in two bands may be tested twice, which changes nothing.
   */
  #meets(stretch: LassoSegment): boolean {
    const left = Math.min(stretch.ax, stretch.bx);
    const right = Math.max(stretch.ax, stretch.bx);
    const top = Math.min(stretch.ay, stretch.by);
    const bottom = Math.max(stretch.ay, stretch.by);
    const last = this.#band(bottom);
    for (let band = this.#band(top); band <= last; band++) {
      for (const edge of this.#bands[band] ?? []) {
        if (Math.max(edge.ax, edge.bx) < left || Math.min(edge.ax, edge.bx) > right) continue;
        if (Math.max(edge.ay, edge.by) < top || Math.min(edge.ay, edge.by) > bottom) continue;
        if (segmentsMeet(stretch, edge)) return true;
      }
    }
    return false;
  }

  /**
   * Whether `point` is a finite point within the loop's bounds.
   */
  #near(point: LassoPoint): boolean {
    const box = this.bounds;
    return Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= box.x &&
      point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h;
  }

  /**
   * Whether the loop holds `point`, by the even-odd rule. A point that is not finite is outside.
   */
  holdsPoint(point: LassoPoint): boolean {
    const { x, y } = point;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const box = this.bounds;
    if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) return false;
    let inside = false;
    // A ray to the right crosses the loop an odd number of times from a point inside.
    for (const edge of this.#bands[this.#band(y)] ?? []) {
      if ((edge.ay > y) === (edge.by > y)) continue;
      const crossing = edge.ax + ((y - edge.ay) / (edge.by - edge.ay)) * (edge.bx - edge.ax);
      if (x < crossing) inside = !inside;
    }
    return inside;
  }

  /**
   * Whether the loop holds the whole line through `points`: its first point inside, and no
   * stretch of it crossing or touching the loop, so the rest cannot have left. A line of no
   * points, or with a point that is not finite, is not held.
   */
  holdsLine(points: readonly LassoPoint[]): boolean {
    const first = points[0];
    if (first === undefined || !points.every((point) => this.#near(point))) return false;
    if (!this.holdsPoint(first)) return false;
    for (let at = 1; at < points.length; at++) {
      const from = points[at - 1];
      const to = points[at];
      if (from === undefined || to === undefined) continue;
      if (this.#meets({ ax: from.x, ay: from.y, bx: to.x, by: to.y })) return false;
    }
    return true;
  }

  /**
   * Whether the loop holds the whole of a block's box `rect`, turned by its rotation: a corner
   * inside, and no edge of the loop meeting the box, on its sides or inside it. With nothing of
   * the loop on or in the box, the whole box lies on the corner's side of the loop. A box that
   * cannot be measured is not held; one of no size is held when its point is.
   */
  holds(rect: AreaRect): boolean {
    if (!isMeasurable(rect)) return false;
    const corners = turnedCorners(rect, turns(rect.rotation) ? rect.rotation : 0);
    const first = corners[0];
    if (first === undefined || !corners.every((corner) => this.#near(corner))) return false;
    if (!this.holdsPoint(first)) return false;
    const around = boundsOf(corners);
    const last = this.#band(around.y + around.h);
    for (let band = this.#band(around.y); band <= last; band++) {
      for (const edge of this.#bands[band] ?? []) {
        if (this.#touchesBox(edge, corners, around)) return false;
      }
    }
    return true;
  }

  /**
   * Whether `edge` meets the box with `corners`, whose upright bounds are `around`: an end strictly
   * inside it, or a meeting with one of its sides.
   */
  #touchesBox(edge: LassoSegment, corners: readonly LassoPoint[], around: AreaRect): boolean {
    if (Math.max(edge.ax, edge.bx) < around.x || Math.min(edge.ax, edge.bx) > around.x + around.w) {
      return false;
    }
    if (Math.max(edge.ay, edge.by) < around.y || Math.min(edge.ay, edge.by) > around.y + around.h) {
      return false;
    }
    if (strictlyInside(corners, edge.ax, edge.ay)) return true;
    for (let at = 0; at < corners.length; at++) {
      const from = corners[at];
      const to = corners[(at + 1) % corners.length];
      if (from === undefined || to === undefined) continue;
      if (segmentsMeet({ ax: from.x, ay: from.y, bx: to.x, by: to.y }, edge)) return true;
    }
    return false;
  }
}
