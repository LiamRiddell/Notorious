/**
 * @module
 * Distances between boxes (#164, ADR-0219), as a design tool measures with Alt held: the gaps
 * between a selection's box and another block's, in board units. Boxes apart on an axis are
 * measured across the gap between their facing edges, on that axis only when they overlap on the
 * other; a box inside another is measured to the four inside edges. `boxGaps` answers the two gaps
 * an agent reads; `measureLines` the lines the canvas draws.
 */

/**
 * A box in board units.
 */
export interface MeasureBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * One measured distance: a straight line between two board points, on one axis, and its length
 * in whole board units.
 */
export interface MeasureLine {
  readonly axis: "x" | "y";
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  readonly value: number;
}

/**
 * The gaps between two boxes, in board units: `dx` across, `dy` up and down, each 0 when the
 * boxes overlap or touch on that axis. A box that is not finite measures as no gap.
 */
export function boxGaps(one: MeasureBox, other: MeasureBox): { dx: number; dy: number } {
  if (!finiteBox(one) || !finiteBox(other)) return { dx: 0, dy: 0 };
  return {
    dx: gapOn(one.x, one.w, other.x, other.w),
    dy: gapOn(one.y, one.h, other.y, other.h),
  };
}

/**
 * The lines measuring from `selection` to `target`: the four inside distances when one holds the
 * other, else a line across each axis the boxes are apart on, drawn through the middle of the
 * selection on the other axis. None for boxes that overlap without one holding the other, or a
 * box that is not finite.
 */
export function measureLines(selection: MeasureBox, target: MeasureBox): MeasureLine[] {
  if (!finiteBox(selection) || !finiteBox(target)) return [];
  if (holds(target, selection)) return insideLines(selection, target);
  if (holds(selection, target)) return insideLines(target, selection);
  const lines: MeasureLine[] = [];
  const middleY = selection.y + selection.h / 2;
  const middleX = selection.x + selection.w / 2;
  if (target.x >= selection.x + selection.w) {
    lines.push(across("x", selection.x + selection.w, target.x, middleY));
  } else if (target.x + target.w <= selection.x) {
    lines.push(across("x", target.x + target.w, selection.x, middleY));
  }
  if (target.y >= selection.y + selection.h) {
    lines.push(across("y", selection.y + selection.h, target.y, middleX));
  } else if (target.y + target.h <= selection.y) {
    lines.push(across("y", target.y + target.h, selection.y, middleX));
  }
  return lines.filter((line) => line.value > 0);
}

/**
 * The four distances from `inner`'s edges to `outer`'s, each drawn through `inner`'s middle.
 */
function insideLines(inner: MeasureBox, outer: MeasureBox): MeasureLine[] {
  const middleY = inner.y + inner.h / 2;
  const middleX = inner.x + inner.w / 2;
  return [
    across("x", outer.x, inner.x, middleY),
    across("x", inner.x + inner.w, outer.x + outer.w, middleY),
    across("y", outer.y, inner.y, middleX),
    across("y", inner.y + inner.h, outer.y + outer.h, middleX),
  ].filter((line) => line.value > 0);
}

/**
 * A line on `axis` from `start` to `end`, at `at` on the other axis, with its rounded length.
 */
function across(axis: "x" | "y", start: number, end: number, at: number): MeasureLine {
  const value = Math.round(end - start);
  return axis === "x"
    ? { axis, from: { x: start, y: at }, to: { x: end, y: at }, value }
    : { axis, from: { x: at, y: start }, to: { x: at, y: end }, value };
}

/**
 * The gap between two spans on one axis, 0 when they overlap or touch, rounded to whole units.
 */
function gapOn(start: number, size: number, otherStart: number, otherSize: number): number {
  const gap = Math.max(otherStart - (start + size), start - (otherStart + otherSize), 0);
  return Math.round(gap);
}

/**
 * Whether `outer` holds `inner` whole, edges included.
 */
function holds(outer: MeasureBox, inner: MeasureBox): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h;
}

/**
 * Whether every number of a box is finite and its size is not negative.
 */
function finiteBox(box: MeasureBox): boolean {
  return [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w >= 0 && box.h >= 0;
}
