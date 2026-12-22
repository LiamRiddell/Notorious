/**
 * @module
 * Snapping while a connector's bend is dragged (#102, ADR-0198 addendum): a dragged waypoint, or a
 * dragged piece of an elbowed line, lines up with the line's own ends and its other points and
 * with the centers and edges of the blocks near the pointer, and the lines it holds are drawn as
 * guides. It reuses the block-drag machinery (`SnapTargets` and `SnapGuide` in snapping.ts)
 * rather than a second system.
 *
 * Bounded: the block lines are listed once, when the drag begins, from at most BEND_SNAP_CAP blocks
 * nearest the pointer (never the whole board), and each pointer move is a few binary searches over
 * them and a short loop over the line's own points (at most 66). A move allocates nothing: the
 * point it answers and the two guides it may draw are reused objects, overwritten on the next move.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Press on a handle"] -->|"nearestRects"| NEAR["At most 200 blocks near the pointer"]
 *   NEAR --> TARGETS["SnapTargets, built once"]
 *   MOVE["Pointer moves"] -->|"snapPoint / snapAxis"| SNAP["Own points and block lines within 6 px"]
 *   TARGETS --> SNAP
 *   SNAP --> GUIDES["Up to two guide lines drawn"]
 * ```
 */
import type { Rect } from "./camera.ts";
import type { BendPoint } from "./bendHandles.ts";
import {
  type LineSpan,
  SNAP_DISTANCE,
  type SnapAxis,
  type SnapGuide,
  SnapTargets,
} from "./snapping.ts";

/**
 * How far from the pointer, in screen pixels, a block may lie to be a snap target.
 */
export const BEND_SNAP_WINDOW = 480;

/**
 * The most blocks a bend drag snaps to: the ones nearest the pointer.
 */
export const BEND_SNAP_CAP = 200;

/**
 * A guide the snapper overwrites on each move.
 */
interface ReusedGuide {
  axis: SnapAxis;
  position: number;
  from: number;
  to: number;
}

/**
 * The rectangles nearest `around`, at most `cap` of them, nearest first (by the distance to a
 * rectangle's middle). A rectangle that is not finite is left out, and a cap that is not a
 * positive whole number takes none.
 */
export function nearestRects(rects: Iterable<Rect>, around: BendPoint, cap: number): Rect[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
  if (limit === 0 || !Number.isFinite(around.x + around.y)) return [];
  const scored: { readonly rect: Rect; readonly distance: number }[] = [];
  for (const rect of rects) {
    const middleX = rect.x + rect.w / 2;
    const middleY = rect.y + rect.h / 2;
    const distance = Math.hypot(middleX - around.x, middleY - around.y);
    if (Number.isFinite(distance) && Number.isFinite(rect.w + rect.h)) {
      scored.push({ rect, distance });
    }
  }
  scored.sort((one, other) => one.distance - other.distance);
  return scored.slice(0, limit).map((each) => each.rect);
}

/**
 * Snapping for one bend drag.
 */
export class BendSnapper {
  readonly #targets: SnapTargets;
  readonly #ownX: Float64Array;
  readonly #ownY: Float64Array;
  readonly #point = { x: 0, y: 0 };
  readonly #first: ReusedGuide = { axis: "x", position: 0, from: 0, to: 0 };
  readonly #second: ReusedGuide = { axis: "y", position: 0, from: 0, to: 0 };
  readonly #drawn: SnapGuide[] = [];

  /**
   * A snapper over the lines of `targets` and the line's own points `own` (its ends and its
   * other waypoints; a point that is not finite is left out).
   */
  constructor(targets: SnapTargets, own: readonly BendPoint[]) {
    this.#targets = targets;
    const usable = own.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    this.#ownX = Float64Array.from(usable, (point) => point.x);
    this.#ownY = Float64Array.from(usable, (point) => point.y);
  }

  /**
   * The guides the last move holds: none, one or two. The same array each time, rewritten.
   */
  get guides(): readonly SnapGuide[] {
    return this.#drawn;
  }

  /**
   * Forgets the guides, as when a drag ends.
   */
  clear(): void {
    this.#drawn.length = 0;
  }

  /**
   * `at` moved onto the nearest own point or block line within `threshold` board units on each
   * axis, with a guide for each axis that caught. Answers a reused object: read it before the
   * next move. A point or threshold that is not finite is answered as it is, with no guide.
   */
  snapPoint(at: BendPoint, threshold: number): BendPoint {
    this.#drawn.length = 0;
    this.#point.x = at.x;
    this.#point.y = at.y;
    if (!Number.isFinite(at.x + at.y) || !(threshold > 0) || !Number.isFinite(threshold)) {
      return this.#point;
    }
    const x = this.#catch("x", at.x, at.y, at.y, threshold, this.#first);
    const y = this.#catch("y", at.y, x, x, threshold, this.#second);
    this.#point.x = x;
    this.#point.y = y;
    // The vertical guide reaches the snapped height too, not only where the pointer was.
    if (this.#drawn[0] === this.#first) {
      this.#first.from = Math.min(this.#first.from, y);
      this.#first.to = Math.max(this.#first.to, y);
    }
    return this.#point;
  }

  /**
   * `value`, a position on `axis`, moved onto the nearest own point or block line within
   * `threshold`, with a guide along `crossFrom` to `crossTo` (the extent of the dragged piece)
   * widened to the lines it meets. For a piece that moves along one axis only.
   */
  snapAxis(
    axis: SnapAxis,
    value: number,
    crossFrom: number,
    crossTo: number,
    threshold: number,
  ): number {
    this.#drawn.length = 0;
    const usable = Number.isFinite(value + crossFrom + crossTo) && threshold > 0 &&
      Number.isFinite(threshold);
    return usable ? this.#catch(axis, value, crossFrom, crossTo, threshold, this.#first) : value;
  }

  /**
   * The nearest line to `value` on `axis` within `threshold`, own points first on a tie; when one
   * is found its guide is written, spanning `crossFrom` to `crossTo` and the line's own extent.
   */
  #catch(
    axis: SnapAxis,
    value: number,
    crossFrom: number,
    crossTo: number,
    threshold: number,
    guide: ReusedGuide,
  ): number {
    const own = axis === "x" ? this.#ownX : this.#ownY;
    const across = axis === "x" ? this.#ownY : this.#ownX;
    let best = value;
    let bestDistance = threshold;
    let low = Math.min(crossFrom, crossTo);
    let high = Math.max(crossFrom, crossTo);
    let found = false;
    for (let index = 0; index < own.length; index++) {
      const distance = Math.abs((own[index] ?? Number.NaN) - value);
      if (!(distance <= bestDistance)) continue;
      best = own[index] ?? value;
      bestDistance = distance;
      found = true;
    }
    const target = this.#targets.nearest(axis, value, bestDistance);
    const targetDistance = target === undefined ? Infinity : Math.abs(target - value);
    if (target !== undefined && targetDistance < bestDistance) {
      best = target;
      bestDistance = targetDistance;
      found = true;
    }
    if (!found) return value;
    // The guide reaches every own point and block on the line it holds.
    for (let index = 0; index < own.length; index++) {
      if (own[index] !== best) continue;
      low = Math.min(low, across[index] ?? low);
      high = Math.max(high, across[index] ?? high);
    }
    const span: LineSpan | undefined = this.#targets.span(axis, best);
    if (span !== undefined) {
      low = Math.min(low, span.from);
      high = Math.max(high, span.to);
    }
    guide.axis = axis;
    guide.position = best;
    guide.from = low;
    guide.to = high;
    this.#drawn.push(guide);
    return best;
  }
}

/**
 * The snap distance in board units at `zoom`: SNAP_DISTANCE screen pixels, nothing for a zoom
 * that is not a positive number.
 */
export function bendSnapThreshold(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0 ? SNAP_DISTANCE / zoom : 0;
}
