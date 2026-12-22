/**
 * @module
 * The box an add tool draws (#58): from the press to the pointer in any direction, a square with
 * Shift, grown about the press with Alt, never smaller than the kind's smallest size, and with
 * its moving edges caught by the lines of other blocks and the grid unless Ctrl is held. Pure
 * functions in board units, so the gesture is tested without a scene.
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Press, pointer"] --> RAW["The box between them<br/>Shift: square, Alt: about the press"]
 *   RAW -->|"not Ctrl, not Shift or Alt"| SNAP["Moving edges to lines and grid"]
 *   RAW --> HELD["Held to the smallest size,<br/>growing away from the press"]
 *   SNAP --> HELD
 * ```
 */
import type { Size } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";
import { type SnapEdges, type SnapGuide, snapResize, type SnapTargets } from "./snapping.ts";

/**
 * How the box is drawn: a square (Shift), about the press (Alt), and the smallest it may be.
 * `ratio` is how many times wider than high a box held to proportions is (a rectangle sticky's
 * 1.5, #1800); 1, a square, when left out or not a number above zero.
 */
export interface DrawOptions {
  readonly square: boolean;
  readonly fromCenter: boolean;
  readonly minimum: Size;
  readonly ratio?: number;
}

/**
 * How many times wider than high the size a click places is, which a drag held to proportions
 * keeps (a rectangle sticky's, #1800): 1 for none, or for a size that is not finite above zero.
 */
export function placedRatio(size: Size | null): number {
  if (size === null) return 1;
  const ratio = size.w / size.h;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/**
 * The ratio a box held to proportions keeps: `ratio` when it is a finite number above zero, 1
 * otherwise.
 */
function heldRatio(ratio: number | undefined): number {
  return ratio !== undefined && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/**
 * The box drawn and the guides of the lines it snapped to.
 */
export interface DrawnBox {
  readonly rect: Rect;
  readonly guides: readonly SnapGuide[];
}

/**
 * The direction of a distance: 1 for none, so a box drawn straight down still grows right.
 */
function direction(distance: number): 1 | -1 {
  return distance < 0 ? -1 : 1;
}

/**
 * A side of at least `minimum`, or `minimum` for one that is not a number.
 */
function atLeast(side: number, minimum: number): number {
  return Number.isFinite(side) ? Math.max(side, minimum) : minimum;
}

/**
 * The box from `anchor` to `point` as drawn: held to its ratio with `square` (a square unless the
 * ratio says otherwise), its width the larger of the two sides as the ratio reads them, twice the
 * distance about the anchor with `fromCenter`, and held to the smallest size, growing away from
 * the anchor (or about it). A point that is not finite draws the smallest box at the anchor.
 */
export function drawnRect(anchor: Point, point: Point, options: DrawOptions): Rect {
  // The distance to the pointer on each axis, a held box's width taking the longer of the two.
  let dx = Number.isFinite(point.x) ? point.x - anchor.x : 0;
  let dy = Number.isFinite(point.y) ? point.y - anchor.y : 0;
  const ratio = heldRatio(options.ratio);
  if (options.square) {
    const width = Math.max(Math.abs(dx), Math.abs(dy) * ratio);
    dx = direction(dx) * width;
    dy = direction(dy) * (width / ratio);
  }
  const smallestWidth = Math.max(options.minimum.w, options.minimum.h * ratio);
  const minimum = options.square ? { w: smallestWidth, h: smallestWidth / ratio } : options.minimum;
  // About the press the box is twice the distance; otherwise it grows away from the press.
  if (options.fromCenter) {
    const w = atLeast(Math.abs(dx) * 2, minimum.w);
    const h = atLeast(Math.abs(dy) * 2, minimum.h);
    return { x: anchor.x - w / 2, y: anchor.y - h / 2, w, h };
  }
  const w = atLeast(Math.abs(dx), minimum.w);
  const h = atLeast(Math.abs(dy), minimum.h);
  return {
    x: direction(dx) < 0 ? anchor.x - w : anchor.x,
    y: direction(dy) < 0 ? anchor.y - h : anchor.y,
    w,
    h,
  };
}

/**
 * The edges a drawn box moves: the ones on the pointer's side of the press.
 */
export function movingEdges(anchor: Point, point: Point): SnapEdges {
  const right = !(point.x < anchor.x);
  const down = !(point.y < anchor.y);
  return { left: !right, right, top: !down, bottom: down };
}

/**
 * The nearest multiple of `grid`, or `value` itself when either is not usable.
 */
function onGrid(value: number, grid: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(grid) || grid <= 0) return value;
  const snapped = Math.round(value / grid) * grid;
  return Number.isFinite(snapped) ? snapped : value;
}

/**
 * The pointer moved so a box drawn from `anchor` lands its moving edges on the grid, on each axis
 * no guide caught.
 */
function pointOnGrid(point: Point, grid: number, caught: (axis: "x" | "y") => boolean): Point {
  return {
    x: caught("x") ? point.x : onGrid(point.x, grid),
    y: caught("y") ? point.y : onGrid(point.y, grid),
  };
}

/**
 * The box an add tool draws with the keys held: snapped to the lines of `targets` within `reach`
 * board units and then to the grid (0 for none), unless `snap` is false or the box is a square
 * or grown about the press, whose two edges move at once; then held to the smallest size.
 */
export function drawBox(
  anchor: Point,
  point: Point,
  options: DrawOptions & {
    readonly snap: boolean;
    readonly targets: SnapTargets;
    readonly reach: number;
    readonly grid: number;
  },
): DrawnBox {
  if (!options.snap || options.square || options.fromCenter) {
    return { rect: drawnRect(anchor, point, options), guides: [] };
  }
  // The box between the press and the pointer, its moving edges snapped to the lines near them.
  const edges = movingEdges(anchor, point);
  const raw = drawnRect(anchor, point, { ...options, minimum: { w: 0, h: 0 } });
  const snapped = snapResize(options.targets, raw, edges, options.reach);
  const guides = snapped.guides;
  const caught = (axis: "x" | "y") => guides.some((guide) => guide.axis === axis);
  // The pointer as the snapped box puts it, then on the grid where no line caught it.
  const reached = {
    x: edges.right ? snapped.rect.x + snapped.rect.w : snapped.rect.x,
    y: edges.bottom ? snapped.rect.y + snapped.rect.h : snapped.rect.y,
  };
  const target = options.grid > 0 ? pointOnGrid(reached, options.grid, caught) : reached;
  return { rect: drawnRect(anchor, target, options), guides };
}
