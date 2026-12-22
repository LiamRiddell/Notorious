/**
 * @module
 * Smart alignment guides: while blocks are moved or resized, their left, center and right
 * lines snap to the left, center and right lines of the other blocks (and their top, middle
 * and bottom lines likewise) when they come within a threshold, and every alignment that holds
 * afterwards is returned as a guide line to draw.
 *
 * At gesture start, SnapTargets lists the three vertical and three horizontal lines of every
 * stationary block in two sorted arrays, merging the blocks that share a line into one line
 * whose span covers them all. Each pointer move then costs a few binary searches, never a scan
 * of the board, so a gesture stays cheap at 10,000 blocks. Every function here is pure and
 * works in board units; the caller turns SNAP_DISTANCE into board units by dividing it by the
 * camera's zoom. A move also snaps to equal gaps between neighbors (`spacingGuides.ts`, #986), the
 * nearer of the two snaps winning on each axis.
 */
import { lowerBoundOfNumbers } from "@notorious/common";
import type { Rect } from "./camera.ts";
import { type Baseline, BaselineTargets } from "./baselineSnapping.ts";
import { type SizeGuide, SizeTargets } from "./sizeGuides.ts";
import {
  spacingAdjustment,
  type SpacingGuide,
  spacingGuides,
  SpacingTargets,
} from "./spacingGuides.ts";

/**
 * How far a line reaches to snap, in screen pixels.
 */
export const SNAP_DISTANCE = 6;

/**
 * The smallest width or height a resize produces, in board units.
 */
const MIN_SIZE = 1;

/**
 * How many units in the last place two positions may differ by and still count as aligned.
 */
const ALIGNMENT_UNITS = 16;

/**
 * Which way a guide runs: axis "x" is a vertical line at an x position, axis "y" is a
 * horizontal line at a y position.
 */
export type SnapAxis = "x" | "y";

/**
 * A guide line to draw while a gesture holds an alignment, in board units.
 */
export interface SnapGuide {
  /**
   * "x" for a vertical line at x = position, "y" for a horizontal line at y = position.
   */
  readonly axis: SnapAxis;
  /**
   * Where the line sits on its axis.
   */
  readonly position: number;
  /**
   * Where the line starts along the other axis: the lowest point of the moving rectangle and
   * of every block aligned on the line.
   */
  readonly from: number;
  /**
   * Where the line ends along the other axis: the highest point of the moving rectangle and of
   * every block aligned on the line.
   */
  readonly to: number;
  /**
   * True for a guide along text baselines (#1877); left out for an edge or center line.
   */
  readonly baseline?: true;
}

/**
 * The stretch of the other axis covered by the blocks on one line.
 */
export interface LineSpan {
  /**
   * The lowest point of any block on the line.
   */
  readonly from: number;
  /**
   * The highest point of any block on the line.
   */
  readonly to: number;
}

/**
 * Which edges of a rectangle a resize drags, named as the caller built the rectangle: when its
 * width is negative the "left" edge is the one at `x`, which then sits on the right.
 */
export interface SnapEdges {
  readonly left: boolean;
  readonly right: boolean;
  readonly top: boolean;
  readonly bottom: boolean;
}

/**
 * The result of snapping a move: the offset to apply and the guides to draw.
 */
export interface MoveSnap {
  /**
   * The snapped horizontal offset, in board units.
   */
  readonly dx: number;
  /**
   * The snapped vertical offset, in board units.
   */
  readonly dy: number;
  /**
   * The alignments that hold at the snapped offset.
   */
  readonly guides: SnapGuide[];
  /**
   * The equal gaps that hold at the snapped offset (#986).
   */
  readonly spacing: SpacingGuide[];
}

/**
 * The result of snapping a resize: the rectangle to apply and the guides to draw.
 */
export interface ResizeSnap {
  /**
   * The snapped rectangle with a positive width and height, never thinner or shorter than 1
   * board unit.
   */
  readonly rect: Rect;
  /**
   * The alignments the dragged edges hold.
   */
  readonly guides: SnapGuide[];
  /**
   * The widths and heights the resized box shares with other blocks (#1818).
   */
  readonly sizes: SizeGuide[];
}

/**
 * The lines on one axis, sorted by position, with one entry per distinct position.
 */
interface AxisLines {
  readonly values: Float64Array;
  readonly spanStarts: Float64Array;
  readonly spanEnds: Float64Array;
}

/**
 * Which ends of one axis a resize drags: the left or top end, and the right or bottom end.
 */
interface DraggedEdges {
  readonly start: boolean;
  readonly end: boolean;
}

/**
 * Reads a typed array, giving NaN past its end so a comparison with it is always false.
 */
function valueAt(values: Float64Array, index: number): number {
  return values[index] ?? Number.NaN;
}

/**
 * The largest magnitude among `values`, for alignmentTolerance.
 */
function largestMagnitude(...values: number[]): number {
  let largest = 0;
  for (const value of values) largest = Math.max(largest, Math.abs(value));
  return largest;
}

/**
 * How far apart two positions may be and still count as aligned. Applying an offset rounds,
 * and the rounding grows with the largest number in the sum (a drag from x = 1e9 back to 0.3
 * lands 5e-8 away from 0.3), so `scale` is the largest magnitude that took part in placing the
 * line. At ordinary board coordinates the tolerance is far below a pixel at any zoom.
 */
function alignmentTolerance(scale: number): number {
  return ALIGNMENT_UNITS * Number.EPSILON * Math.max(1, scale);
}

/**
 * Whether a threshold turns snapping on: a finite number above zero.
 */
function isSnapThreshold(threshold: number): boolean {
  return typeof threshold === "number" && Number.isFinite(threshold) && threshold > 0;
}

/**
 * A rectangle with a positive width and height and finite edges, or undefined for anything
 * that is not one. A negative size is read as a rectangle drawn the other way.
 */
function normalizedRect(rect: Rect | null | undefined): Rect | undefined {
  if (rect === null || typeof rect !== "object") return undefined;
  const { x, y, w, h } = rect;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (!Number.isFinite(w) || !Number.isFinite(h)) return undefined;
  const left = Math.min(x, x + w);
  const top = Math.min(y, y + h);
  const width = Math.abs(w);
  const height = Math.abs(h);
  if (!Number.isFinite(left + width) || !Number.isFinite(top + height)) return undefined;
  return { x: left, y: top, w: width, h: height };
}

/**
 * Room for the lines of `count` rectangles on one axis, three lines per rectangle, before
 * they are sorted.
 */
function emptyLines(count: number): AxisLines {
  return {
    values: new Float64Array(count * 3),
    spanStarts: new Float64Array(count * 3),
    spanEnds: new Float64Array(count * 3),
  };
}

/**
 * Writes the start, center and end lines of one side of a rectangle into `lines` at `index`.
 * Adding zero turns a negative zero into zero, so a line at -0 merges with one at 0.
 */
function writeLines(
  lines: AxisLines,
  index: number,
  start: number,
  size: number,
  span: LineSpan,
): void {
  lines.values[index] = start + 0;
  lines.values[index + 1] = start + size / 2 + 0;
  lines.values[index + 2] = start + size + 0;
  for (let offset = 0; offset < 3; offset++) {
    lines.spanStarts[index + offset] = span.from;
    lines.spanEnds[index + offset] = span.to;
  }
}

/**
 * Sorts the first `count` lines of one axis and merges the lines at the same position, so the
 * span of a merged line covers every block on it. The positions sort natively as a typed
 * array and each line then finds its merged slot by binary search: no comparator runs and no
 * object is made per line, which keeps a build over 100,000 blocks short.
 */
function buildAxisLines(unsorted: AxisLines, count: number): AxisLines {
  const sorted = unsorted.values.slice(0, count).sort();
  let distinct = 0;
  for (let i = 0; i < count; i++) {
    const value = valueAt(sorted, i);
    if (distinct === 0 || valueAt(sorted, distinct - 1) !== value) sorted[distinct++] = value;
  }
  const values = sorted.slice(0, distinct);
  const spanStarts = new Float64Array(distinct).fill(Number.POSITIVE_INFINITY);
  const spanEnds = new Float64Array(distinct).fill(Number.NEGATIVE_INFINITY);
  for (let i = 0; i < count; i++) {
    const slot = lowerBoundOfNumbers(values, valueAt(unsorted.values, i));
    spanStarts[slot] = Math.min(valueAt(spanStarts, slot), valueAt(unsorted.spanStarts, i));
    spanEnds[slot] = Math.max(valueAt(spanEnds, slot), valueAt(unsorted.spanEnds, i));
  }
  return { values, spanStarts, spanEnds };
}

/**
 * The line nearest `value` within `threshold`, the lower one when two are equally near.
 */
function nearestLine(lines: AxisLines, value: number, threshold: number): number | undefined {
  const index = lowerBoundOfNumbers(lines.values, value);
  // The nearest line is either the last one below the value or the first one at or above it.
  const below = valueAt(lines.values, index - 1);
  const above = valueAt(lines.values, index);
  const belowDistance = Number.isNaN(below) ? Number.POSITIVE_INFINITY : value - below;
  const aboveDistance = Number.isNaN(above) ? Number.POSITIVE_INFINITY : above - value;
  if (belowDistance <= aboveDistance && belowDistance <= threshold) return below;
  if (aboveDistance <= threshold) return above;
  return undefined;
}

/**
 * The span of every block whose line sits within `tolerance` of `value`, or undefined when
 * none does.
 */
function lineSpan(lines: AxisLines, value: number, tolerance: number): LineSpan | undefined {
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  let index = lowerBoundOfNumbers(lines.values, value - tolerance);
  while (valueAt(lines.values, index) <= value + tolerance) {
    from = Math.min(from, valueAt(lines.spanStarts, index));
    to = Math.max(to, valueAt(lines.spanEnds, index));
    index++;
  }
  return from <= to ? { from, to } : undefined;
}

/**
 * The lines of the stationary blocks a gesture snaps to, built once when the gesture starts.
 */
export class SnapTargets {
  /**
   * The same blocks as boxes, for equal spacing (#986).
   */
  readonly spacing: SpacingTargets;
  /**
   * The same blocks' widths and heights, for the same-size snap of a resize (#1818).
   */
  readonly sizes: SizeTargets;
  /**
   * The baselines of the text blocks among them, which a moving text block's first baseline
   * snaps to (#1877).
   */
  readonly baselines: BaselineTargets;
  readonly #vertical: AxisLines;
  readonly #horizontal: AxisLines;
  readonly #size: number;

  /**
   * Lists the lines of every rectangle in `rects`. Rectangles with a coordinate or size that
   * is not a finite number, and entries that are not rectangles, are left out. `baselines` are
   * the text blocks' baselines among them, none when left out.
   */
  constructor(rects: readonly Rect[], baselines: readonly Baseline[] | BaselineTargets = []) {
    this.baselines = baselines instanceof BaselineTargets
      ? baselines
      : new BaselineTargets(baselines);
    const list: readonly Rect[] = Array.isArray(rects) ? rects : [];
    const vertical = emptyLines(list.length);
    const horizontal = emptyLines(list.length);
    let count = 0;
    for (const candidate of list) {
      const rect = normalizedRect(candidate);
      if (rect === undefined) continue;
      writeLines(vertical, count * 3, rect.x, rect.w, { from: rect.y, to: rect.y + rect.h });
      writeLines(horizontal, count * 3, rect.y, rect.h, { from: rect.x, to: rect.x + rect.w });
      count++;
    }
    this.#size = count;
    this.spacing = new SpacingTargets(list);
    this.sizes = new SizeTargets(list);
    this.#vertical = buildAxisLines(vertical, count * 3);
    this.#horizontal = buildAxisLines(horizontal, count * 3);
  }

  /**
   * How many rectangles the targets were built from, after the unusable ones were left out.
   */
  get size(): number {
    return this.#size;
  }

  /**
   * The target line nearest `value` on `axis` within `threshold`, the lower one when two are
   * equally near; undefined when none is within reach, or when the value or the threshold is
   * not usable.
   */
  nearest(axis: SnapAxis, value: number, threshold: number): number | undefined {
    if (!isSnapThreshold(threshold) || !Number.isFinite(value)) return undefined;
    return nearestLine(this.#lines(axis), value, threshold);
  }

  /**
   * The span along the other axis of every target block with a line at `value` on `axis`, or
   * undefined when no target line sits there. A line a few units in the last place away still
   * counts; `scale`, the largest number that took part in computing `value`, widens that
   * margin for a value that came out of arithmetic on larger numbers.
   */
  span(axis: SnapAxis, value: number, scale = 0): LineSpan | undefined {
    if (!Number.isFinite(value)) return undefined;
    const usableScale = Number.isFinite(scale) ? scale : 0;
    const tolerance = alignmentTolerance(largestMagnitude(value, usableScale));
    return lineSpan(this.#lines(axis), value, tolerance);
  }

  /**
   * The lines of one axis.
   */
  #lines(axis: SnapAxis): AxisLines {
    return axis === "x" ? this.#vertical : this.#horizontal;
  }
}

/**
 * `offset` when it keeps a rectangle whose far edge sits at `farEdge` finite, else `fallback`.
 */
function finiteOr(offset: number, fallback: number, farEdge: number): number {
  return Number.isFinite(offset) && Number.isFinite(farEdge + offset) ? offset : fallback;
}

/**
 * The adjustment that brings the nearest of a span's start, center and end lines onto a target
 * line within `threshold`, or undefined when none is within reach. The smaller adjustment wins,
 * then the lower target line.
 */
function moveAdjustment(
  targets: SnapTargets,
  axis: SnapAxis,
  start: number,
  size: number,
  threshold: number,
): number | undefined {
  let adjustment: number | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestLine = Number.POSITIVE_INFINITY;
  for (const line of [start, start + size / 2, start + size]) {
    const target = targets.nearest(axis, line, threshold);
    if (target === undefined) continue;
    const distance = Math.abs(target - line);
    if (distance < bestDistance || (distance === bestDistance && target < bestLine)) {
      adjustment = target - line;
      bestDistance = distance;
      bestLine = target;
    }
  }
  return adjustment;
}

/**
 * The guides for the moving lines that sit on a target line, one per position, each spanning
 * the moving rectangle's extent `cross` and every aligned target. `scale` is the largest
 * magnitude that took part in placing the lines.
 */
function alignmentGuides(
  targets: SnapTargets,
  axis: SnapAxis,
  lines: readonly number[],
  cross: LineSpan,
  scale: number,
): SnapGuide[] {
  const guides: SnapGuide[] = [];
  for (const position of lines) {
    // A rectangle with no width has its three lines in one place: draw that guide once.
    const tolerance = alignmentTolerance(largestMagnitude(position, scale));
    if (guides.some((guide) => Math.abs(guide.position - position) <= tolerance)) continue;
    const span = targets.span(axis, position, scale);
    if (span === undefined) continue;
    guides.push({
      axis,
      position,
      from: Math.min(span.from, cross.from),
      to: Math.max(span.to, cross.to),
    });
  }
  return guides;
}

/**
 * Snaps a move. `moving` is the bounds of everything being moved at its starting place, and
 * `dx`, `dy` the raw drag offset in board units. Each axis takes, independently, the nearest
 * alignment of the moving left, center or right line (top, middle or bottom line) with a
 * target line within `threshold` board units. Returns the snapped offset and a guide for every
 * alignment that holds at it. A threshold that is not a finite positive number, or a moving
 * rectangle or offset that is not finite, returns the offset unchanged with no guides.
 */
export function snapMove(
  targets: SnapTargets,
  moving: Rect,
  dx: number,
  dy: number,
  threshold: number,
  baseline?: number,
): MoveSnap {
  const bounds = normalizedRect(moving);
  const usable = isSnapThreshold(threshold) && bounds !== undefined &&
    Number.isFinite(bounds.x + dx + bounds.w) && Number.isFinite(bounds.y + dy + bounds.h);
  if (!usable || bounds === undefined) return { dx, dy, guides: [], spacing: [] };

  // Each axis takes the nearer of an alignment and an equal gap, read in the row the box is in.
  // At the far edges of the number range a snap could overflow; the raw offset stands then.
  const top0 = bounds.y + dy;
  const left0 = bounds.x + dx;
  const snappedX = finiteOr(
    dx + axisAdjustment(targets, "x", left0, bounds.w, top0, top0 + bounds.h, threshold),
    dx,
    bounds.x + bounds.w,
  );
  const snappedY = finiteOr(
    dy + verticalAdjustment(targets, { top: top0, h: bounds.h, left: left0, w: bounds.w }, {
      threshold,
      baseline: baseline === undefined ? undefined : baseline + dy,
    }),
    dy,
    bounds.y + bounds.h,
  );
  const left = bounds.x + snappedX;
  const top = bounds.y + snappedY;
  const right = left + bounds.w;
  const bottom = top + bounds.h;

  // The offset was added to the starting place, so the rounding scales with both of them.
  const scaleX = largestMagnitude(bounds.x, dx, snappedX, right);
  const scaleY = largestMagnitude(bounds.y, dy, snappedY, bottom);
  const linesX = [left, left + bounds.w / 2, right];
  const linesY = [top, top + bounds.h / 2, bottom];
  const guides = [
    ...alignmentGuides(targets, "x", linesX, { from: top, to: bottom }, scaleX),
    ...alignmentGuides(targets, "y", linesY, { from: left, to: right }, scaleY),
    ...baselineGuides(targets, baseline === undefined ? undefined : baseline + snappedY, {
      from: left,
      to: right,
    }, scaleY),
  ];
  const spacing = [
    ...spacingGuides(targets.spacing, "x", left, bounds.w, top, bottom),
    ...spacingGuides(targets.spacing, "y", top, bounds.h, left, right),
  ];
  return { dx: snappedX, dy: snappedY, guides, spacing };
}

/**
 * The adjustment along one axis that brings a box from `start`, `size` long and spanning
 * `crossStart` to `crossEnd` across it, onto the nearer of a target line and a place leaving
 * equal gaps, within `threshold`; 0 when neither is within reach. An alignment wins a tie.
 */
function axisAdjustment(
  targets: SnapTargets,
  axis: SnapAxis,
  start: number,
  size: number,
  crossStart: number,
  crossEnd: number,
  threshold: number,
): number {
  return axisReach(targets, axis, start, size, crossStart, crossEnd, threshold) ?? 0;
}

/**
 * The adjustment of `axisAdjustment`, or undefined when no alignment and no equal gap is within
 * reach, which a baseline's snap needs to tell from an alignment that already holds.
 */
function axisReach(
  targets: SnapTargets,
  axis: SnapAxis,
  start: number,
  size: number,
  crossStart: number,
  crossEnd: number,
  threshold: number,
): number | undefined {
  const align = moveAdjustment(targets, axis, start, size, threshold);
  const space = spacingAdjustment(
    targets.spacing,
    axis,
    start,
    size,
    crossStart,
    crossEnd,
    threshold,
  );
  if (align === undefined) return space;
  return space !== undefined && Math.abs(space) < Math.abs(align) ? space : align;
}

/**
 * The vertical adjustment of a move: the nearer of an alignment or an equal gap and the moving
 * text block's first baseline (`baseline`, where it is now) reaching a neighbor's, an alignment
 * winning a tie (#1877).
 */
function verticalAdjustment(
  targets: SnapTargets,
  box: { readonly top: number; readonly h: number; readonly left: number; readonly w: number },
  reach: { readonly threshold: number; readonly baseline: number | undefined },
): number {
  const regular = axisReach(
    targets,
    "y",
    box.top,
    box.h,
    box.left,
    box.left + box.w,
    reach.threshold,
  );
  const target = reach.baseline === undefined
    ? undefined
    : targets.baselines.nearest(reach.baseline, reach.threshold);
  if (target === undefined || reach.baseline === undefined) return regular ?? 0;
  const onBaseline = target - reach.baseline;
  if (regular === undefined) return onBaseline;
  return Math.abs(onBaseline) < Math.abs(regular) ? onBaseline : regular;
}

/**
 * The guide along the moving block's first baseline when it sits on a neighbor's, in the stretch
 * the moving block and the baselines it lines up with cover; none when it is on no baseline.
 */
function baselineGuides(
  targets: SnapTargets,
  at: number | undefined,
  across: LineSpan,
  scale: number,
): SnapGuide[] {
  if (at === undefined || !Number.isFinite(at)) return [];
  const span = targets.baselines.span(at, alignmentTolerance(largestMagnitude(at, scale)));
  if (span === undefined) return [];
  return [{
    axis: "y",
    position: at,
    from: Math.min(span.from, across.from),
    to: Math.max(span.to, across.to),
    baseline: true,
  }];
}

/**
 * One axis of a resize: the start and size after snapping the dragged edges, never smaller
 * than MIN_SIZE. A threshold that turns snapping off still applies the minimum.
 */
function resizeAxis(
  targets: SnapTargets,
  axis: SnapAxis,
  start: number,
  size: number,
  dragged: DraggedEdges,
  threshold: number,
): { start: number; size: number } {
  const end = start + size;
  const snappedStart = dragged.start ? targets.nearest(axis, start, threshold) ?? start : start;
  const snappedEnd = dragged.end ? targets.nearest(axis, end, threshold) ?? end : end;
  // With no snap the size is kept as given, since subtracting the start from the end can
  // differ from it in the last place.
  const unchanged = snappedStart === start && snappedEnd === end;
  const snappedSize = unchanged ? size : snappedEnd - snappedStart;
  if (Number.isFinite(snappedSize) && snappedSize >= MIN_SIZE) {
    return { start: snappedStart, size: snappedSize };
  }

  // A snap that would leave the block thinner than the minimum is dropped, so the edge stays
  // where the pointer put it; when the pointer itself asks for less, the dragged edge stops.
  if (size >= MIN_SIZE) return { start, size };
  if (dragged.start && !dragged.end) return { start: end - MIN_SIZE, size: MIN_SIZE };
  return { start, size: MIN_SIZE };
}

/**
 * A resize's vertical result with its top edge's first baseline (`offset` below the edge) snapped
 * to a neighbor's baseline when that is nearer to where the pointer put the edge (`raw`) than
 * the edge's own snap; the result itself when there is no offset, no baseline in reach or the
 * block would be thinner than MIN_SIZE (#1877).
 */
function resizeBaseline(
  vertical: { start: number; size: number },
  targets: SnapTargets,
  edge: { readonly raw: number; readonly offset: number | undefined; readonly threshold: number },
): { start: number; size: number } {
  if (edge.offset === undefined || !Number.isFinite(edge.offset)) return vertical;
  const target = targets.baselines.nearest(vertical.start + edge.offset, edge.threshold);
  if (target === undefined) return vertical;
  const start = target - edge.offset;
  const end = vertical.start + vertical.size;
  const edgeSnapped = vertical.start !== edge.raw;
  if (edgeSnapped && Math.abs(vertical.start - edge.raw) <= Math.abs(start - edge.raw)) {
    return vertical;
  }
  return Number.isFinite(end - start) && end - start >= MIN_SIZE
    ? { start, size: end - start }
    : vertical;
}

/**
 * Which ends of one axis are dragged. Only a flag that is exactly true drags, so a stray
 * truthy value moves nothing. When the caller's rectangle has a negative size the pointer
 * crossed the opposite edge, so its "start" edge now sits at the end and the flags swap.
 */
function draggedEdges(startFlag: unknown, endFlag: unknown, flipped: boolean): DraggedEdges {
  const start = startFlag === true;
  const end = endFlag === true;
  return flipped ? { start: end, end: start } : { start, end };
}

/**
 * The positions of the dragged edges of one axis, which runs from `start` to `end`.
 */
function draggedLines(start: number, end: number, dragged: DraggedEdges): number[] {
  const lines: number[] = [];
  if (dragged.start) lines.push(start);
  if (dragged.end) lines.push(end);
  return lines;
}

/**
 * `rect` itself when `result` has the same numbers, so a caller can tell nothing changed.
 */
function sameOrNew(rect: Rect, result: Rect): Rect {
  const same = Object.is(rect.x, result.x) && Object.is(rect.y, result.y) &&
    Object.is(rect.w, result.w) && Object.is(rect.h, result.h);
  return same ? rect : result;
}

/**
 * Snaps a resize. `rect` is the rectangle the raw pointer asks for and `edges` says which of
 * its edges are being dragged; only those snap, each to the nearest target line within
 * `threshold` board units (the center lines do not snap on a resize). The result has a
 * positive width and height of at least 1. A threshold that is not a finite positive number
 * turns snapping off: the minimum size still applies, there are no guides, and `rect` itself
 * comes back when it needed no change. A rectangle that is not finite, or edges that are not
 * an object, return `rect` unchanged with no guides.
 */
export function snapResize(
  targets: SnapTargets,
  rect: Rect,
  edges: SnapEdges,
  threshold: number,
  baseline?: number,
): ResizeSnap {
  const bounds = normalizedRect(rect);
  if (bounds === undefined || edges === null || typeof edges !== "object") {
    return { rect, guides: [], sizes: [] };
  }

  const draggedX = draggedEdges(edges.left, edges.right, rect.w < 0);
  const draggedY = draggedEdges(edges.top, edges.bottom, rect.h < 0);
  const horizontal = sameSize(
    targets,
    "x",
    resizeAxis(targets, "x", bounds.x, bounds.w, draggedX, threshold),
    { raw: bounds, dragged: draggedX, threshold },
  );
  const vertical = resizeBaseline(
    sameSize(
      targets,
      "y",
      resizeAxis(targets, "y", bounds.y, bounds.h, draggedY, threshold),
      { raw: bounds, dragged: draggedY, threshold },
    ),
    targets,
    { raw: bounds.y, offset: draggedY.start && !draggedY.end ? baseline : undefined, threshold },
  );
  const left = horizontal.start;
  const top = vertical.start;
  const right = left + horizontal.size;
  const bottom = top + vertical.size;
  const result = sameOrNew(rect, { x: left, y: top, w: horizontal.size, h: vertical.size });
  if (!isSnapThreshold(threshold)) return { rect: result, guides: [], sizes: [] };

  // Edges are placed by a subtraction from the far edge, so rounding scales with both ends.
  const scaleX = largestMagnitude(bounds.x, right);
  const scaleY = largestMagnitude(bounds.y, bottom);
  const linesX = draggedLines(left, right, draggedX);
  const linesY = draggedLines(top, bottom, draggedY);
  const guides = [
    ...alignmentGuides(targets, "x", linesX, { from: top, to: bottom }, scaleX),
    ...alignmentGuides(targets, "y", linesY, { from: left, to: right }, scaleY),
    ...baselineGuides(
      targets,
      baseline === undefined || !draggedY.start || draggedY.end ? undefined : top + baseline,
      { from: left, to: right },
      scaleY,
    ),
  ];
  const tolerance = alignmentTolerance(Math.max(scaleX, scaleY));
  const sizes = [
    draggedX.start !== draggedX.end ? targets.sizes.guide("x", result, tolerance) : undefined,
    draggedY.start !== draggedY.end ? targets.sizes.guide("y", result, tolerance) : undefined,
  ].filter((guide): guide is SizeGuide => guide !== undefined);
  return { rect: result, guides, sizes };
}

/**
 * One axis of a resize with the size snapped to a neighbor's (#1818): when exactly one edge of
 * the axis is dragged and no line caught it, the size moves to the nearest size of another block
 * within `threshold`, the dragged edge giving way and the other staying. The result itself when
 * an edge snapped, both edges move, snapping is off or no size is in reach.
 */
function sameSize(
  targets: SnapTargets,
  axis: SnapAxis,
  result: { start: number; size: number },
  reach: { readonly raw: Rect; readonly dragged: DraggedEdges; readonly threshold: number },
): { start: number; size: number } {
  const { raw, dragged } = reach;
  if (dragged.start === dragged.end || !isSnapThreshold(reach.threshold)) return result;
  const rawStart = axis === "x" ? raw.x : raw.y;
  const rawSize = axis === "x" ? raw.w : raw.h;
  const held = dragged.start ? result.start : result.start + result.size;
  if (held !== (dragged.start ? rawStart : rawStart + rawSize)) return result;
  const size = targets.sizes.nearest(axis, result.size, reach.threshold);
  if (size === undefined || size < MIN_SIZE) return result;
  return dragged.start ? { start: result.start + result.size - size, size } : { ...result, size };
}
