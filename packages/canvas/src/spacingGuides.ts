/**
 * @module
 * Equal spacing guides (#986, ADR-0235): while blocks are moved, a dragged rectangle snaps, on
 * each axis, to the place that leaves equal gaps among the blocks that share its row (or column):
 * midway between its nearest neighbor on either side, or one gap the row already holds away from
 * a neighbor. Every equal gap that holds is returned as a measuring guide to draw.
 *
 * The targets are the blocks on screen, kept as plain numbers when the gesture starts; a move
 * reads them once per axis, never the board. Every function here is pure and works in board
 * units, as `snapping.ts` does, and a guide carries only numbers, so any gesture can draw one.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Blocks sharing the dragged box's row"] --> NEAR["Nearest before and after it"]
 *   NEAR --> MID["Midway: equal gaps either side"]
 *   ROW --> GAPS["Gaps the row already holds"]
 *   GAPS --> REPEAT["One such gap from a neighbor"]
 *   MID --> PICK["Nearest within reach"]
 *   REPEAT --> PICK
 * ```
 */
import { lowerBoundOfNumbers } from "@notorious/common";
import type { Rect } from "./camera.ts";
import type { SnapAxis } from "./snapping.ts";

/**
 * One gap a guide measures: from `from` to `to` along its axis, drawn at `at` on the other axis.
 */
export interface SpacingGap {
  readonly from: number;
  readonly to: number;
  readonly at: number;
}

/**
 * Equal gaps that hold while a gesture goes on, in board units: their axis ("x" for gaps side by
 * side, "y" for gaps one above the other), their size, and each gap to mark.
 */
export interface SpacingGuide {
  readonly axis: SnapAxis;
  readonly gap: number;
  readonly gaps: readonly SpacingGap[];
}

/**
 * One block as an axis reads it: where it starts and ends along the axis, and across it.
 */
interface Span {
  readonly start: number;
  readonly end: number;
  readonly crossStart: number;
  readonly crossEnd: number;
}

/**
 * A place the dragged box could take: its new start along the axis, the gap it leaves and the
 * gaps a guide marks there.
 */
interface Candidate {
  readonly target: number;
  readonly gap: number;
  readonly gaps: readonly SpacingGap[];
}

/**
 * How far apart two gaps may be and still count as equal, in board units: well under a pixel at
 * any zoom a person works at.
 */
const EQUAL_GAP = 1e-6;

/**
 * The most blocks one row is read for: a row past this many on screen offers no spacing snap,
 * so a move stays cheap however dense the board.
 */
const MAX_ROW = 512;

/**
 * The blocks sorted by where they start across one axis, for finding a row quickly: the usual
 * blocks in order, with the height (or width) of the tallest of them, and the few far larger
 * blocks, such as frames, kept apart and read whole.
 */
interface CrossIndex {
  readonly order: Int32Array;
  readonly starts: Float64Array;
  readonly reach: number;
  readonly large: Int32Array;
}

/**
 * How many times the middle block's size a block may be across an axis and still go in the
 * sorted index; a larger one is read whole on every query.
 */
const LARGE = 8;

/**
 * The blocks a gesture's spacing reads, built once when the gesture starts.
 */
export class SpacingTargets {
  readonly #boxes: Float64Array;
  readonly #count: number;
  readonly #byY: CrossIndex;
  readonly #byX: CrossIndex;

  /**
   * Keeps every rectangle in `rects` with finite numbers and a size of zero or more; the rest are
   * left out.
   */
  constructor(rects: readonly Rect[]) {
    const list: readonly Rect[] = Array.isArray(rects) ? rects : [];
    const boxes = new Float64Array(list.length * 4);
    let count = 0;
    for (const rect of list) {
      const { x, y, w, h } = rect ?? { x: Number.NaN, y: 0, w: 0, h: 0 };
      if (![x, y, w, h].every(Number.isFinite) || w < 0 || h < 0) continue;
      boxes.set([x, y, w, h], count * 4);
      count++;
    }
    this.#boxes = boxes;
    this.#count = count;
    this.#byY = this.#index(1);
    this.#byX = this.#index(0);
  }

  /**
   * The blocks that share a row with the span from `crossStart` to `crossEnd` across `axis`, as
   * spans along it; none past MAX_ROW.
   */
  row(axis: SnapAxis, crossStart: number, crossEnd: number): Span[] {
    const index = axis === "x" ? this.#byY : this.#byX;
    const row: Span[] = [];
    // The sorted blocks that can reach the span start within `reach` before it.
    let at = lowerBoundOfNumbers(index.starts, crossStart - index.reach);
    for (; at < index.order.length && (index.starts[at] ?? Infinity) < crossEnd; at++) {
      if (this.#take(row, axis, index.order[at] ?? 0, crossStart, crossEnd) > MAX_ROW) return [];
    }
    for (const box of index.large) {
      if (this.#take(row, axis, box, crossStart, crossEnd) > MAX_ROW) return [];
    }
    return row;
  }

  /**
   * Adds block `box` to `row` when it overlaps the span across the axis, not merely touching it;
   * answers the row's length.
   */
  #take(row: Span[], axis: SnapAxis, box: number, crossStart: number, crossEnd: number): number {
    const base = box * 4;
    const along = axis === "x" ? 0 : 1;
    const across = 1 - along;
    const cross = this.#boxes[base + across] ?? 0;
    const crossSize = this.#boxes[base + across + 2] ?? 0;
    if (cross >= crossEnd || cross + crossSize <= crossStart) return row.length;
    const start = this.#boxes[base + along] ?? 0;
    const size = this.#boxes[base + along + 2] ?? 0;
    return row.push({ start, end: start + size, crossStart: cross, crossEnd: cross + crossSize });
  }

  /**
   * The blocks sorted by where they start across `across` (0 for x, 1 for y), the far larger ones
   * kept apart.
   */
  #index(across: 0 | 1): CrossIndex {
    const sizes = Array.from(
      { length: this.#count },
      (_, at) => this.#boxes[at * 4 + across + 2] ?? 0,
    );
    const middle = [...sizes].sort((one, other) => one - other)[Math.floor(sizes.length / 2)] ?? 0;
    const limit = Math.max(middle * LARGE, 1);
    const usual: number[] = [];
    const large: number[] = [];
    let reach = 0;
    for (let at = 0; at < this.#count; at++) {
      const size = sizes[at] ?? 0;
      if (size > limit) large.push(at);
      else {
        usual.push(at);
        reach = Math.max(reach, size);
      }
    }
    usual.sort((one, other) =>
      (this.#boxes[one * 4 + across] ?? 0) - (this.#boxes[other * 4 + across] ?? 0)
    );
    const starts = Float64Array.from(usual, (at) => this.#boxes[at * 4 + across] ?? 0);
    return { order: Int32Array.from(usual), starts, reach, large: Int32Array.from(large) };
  }
}

/**
 * Where a measuring line between two spans sits across the axis: the middle of the stretch they
 * share, or of the dragged box's when they share none.
 */
function crossMiddle(one: Span, other: Span): number {
  const from = Math.max(one.crossStart, other.crossStart);
  const to = Math.min(one.crossEnd, other.crossEnd);
  return from <= to ? (from + to) / 2 : (one.crossStart + one.crossEnd) / 2;
}

/**
 * The nearest blocks before and after a box from `start` to `start + size`: those whose middle is
 * on that side of the box's and that do not reach past its far edge.
 */
function neighbors(row: readonly Span[], start: number, size: number) {
  const middle = start + size / 2;
  let before: Span | undefined;
  let after: Span | undefined;
  for (const span of row) {
    const center = (span.start + span.end) / 2;
    if (center < middle && span.end <= start + size) {
      if (before === undefined || span.end > before.end) before = span;
    } else if (center > middle && span.start >= start) {
      if (after === undefined || span.start < after.start) after = span;
    }
  }
  return { before, after };
}

/**
 * The blocks of a row that are the dragged box's siblings: inside the innermost block that holds
 * the box whole, such as the frame it is in, or every block when none holds it. A frame around
 * the box is no neighbor, and blocks outside it leave no gap the box could share.
 */
function siblings(row: readonly Span[], box: Span): readonly Span[] {
  let inner: Span | undefined;
  for (const span of row) {
    const holds = span.start <= box.start && span.end >= box.end &&
      span.crossStart <= box.crossStart && span.crossEnd >= box.crossEnd;
    if (holds && (inner === undefined || span.end - span.start < inner.end - inner.start)) {
      inner = span;
    }
  }
  if (inner === undefined) return row;
  const frame = inner;
  return row.filter((span) => span !== frame && span.start >= frame.start && span.end <= frame.end);
}

/**
 * Each gap between neighboring blocks of a row, once, with the two blocks it lies between.
 */
function rowGaps(row: readonly Span[]): { gap: number; left: Span; right: Span }[] {
  const sorted = [...row].sort((one, other) => one.start - other.start);
  const gaps: { gap: number; left: Span; right: Span }[] = [];
  let reach: Span | undefined;
  for (const span of sorted) {
    // A gap opens only past everything before it, so overlapping blocks make none.
    if (reach !== undefined && span.start > reach.end) {
      gaps.push({ gap: span.start - reach.end, left: reach, right: span });
    }
    if (reach === undefined || span.end > reach.end) reach = span;
  }
  return gaps;
}

/**
 * Every place along the axis where the dragged box, `size` long and spanning `box` across, would
 * leave equal gaps in `row`, with what a guide marks there.
 */
function candidates(all: readonly Span[], start: number, size: number, box: Span): Candidate[] {
  const out: Candidate[] = [];
  const row = siblings(all, box);
  const { before, after } = neighbors(row, start, size);
  // Midway between the nearest neighbors on either side.
  if (before !== undefined && after !== undefined) {
    const gap = (after.start - before.end - size) / 2;
    const target = before.end + gap;
    if (gap > 0) {
      out.push({
        target,
        gap,
        gaps: [
          { from: before.end, to: target, at: crossMiddle(box, before) },
          { from: target + size, to: after.start, at: crossMiddle(box, after) },
        ],
      });
    }
  }
  // One gap the row already holds away from a neighbor, on either side.
  for (const { gap, left, right } of rowGaps(row)) {
    const held = { from: left.end, to: right.start, at: crossMiddle(left, right) };
    if (before !== undefined && before !== left) {
      const target = before.end + gap;
      out.push({
        target,
        gap,
        gaps: [held, { from: before.end, to: target, at: crossMiddle(box, before) }],
      });
    }
    if (after !== undefined && after !== right) {
      const target = after.start - gap - size;
      out.push({
        target,
        gap,
        gaps: [held, { from: target + size, to: after.start, at: crossMiddle(box, after) }],
      });
    }
  }
  return out.filter((candidate) => Number.isFinite(candidate.target));
}

/**
 * The dragged box as a span across the axis, at `crossStart` to `crossEnd`.
 */
function boxSpan(start: number, size: number, crossStart: number, crossEnd: number): Span {
  return { start, end: start + size, crossStart, crossEnd };
}

/**
 * Whether every number a spacing reads is usable.
 */
function usable(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

/**
 * The adjustment along `axis` that brings a box from `start`, `size` long and spanning
 * `crossStart` to `crossEnd` across it, to the nearest place leaving equal gaps within
 * `threshold`; undefined when none is within reach or the input is not usable.
 */
export function spacingAdjustment(
  targets: SpacingTargets,
  axis: SnapAxis,
  start: number,
  size: number,
  crossStart: number,
  crossEnd: number,
  threshold: number,
): number | undefined {
  if (!usable(start, size, crossStart, crossEnd, threshold) || !(threshold > 0) || size < 0) {
    return undefined;
  }
  const box = boxSpan(start, size, crossStart, crossEnd);
  let best: number | undefined;
  for (const { target } of candidates(targets.row(axis, crossStart, crossEnd), start, size, box)) {
    const adjustment = target - start;
    if (Math.abs(adjustment) > threshold) continue;
    if (best === undefined || Math.abs(adjustment) < Math.abs(best)) best = adjustment;
  }
  return best;
}

/**
 * The equal gaps a box from `start`, `size` long and spanning `crossStart` to `crossEnd` across
 * `axis`, leaves where it is, one guide for each different gap; none when the input is not
 * usable.
 */
export function spacingGuides(
  targets: SpacingTargets,
  axis: SnapAxis,
  start: number,
  size: number,
  crossStart: number,
  crossEnd: number,
): SpacingGuide[] {
  if (!usable(start, size, crossStart, crossEnd) || size < 0) return [];
  const box = boxSpan(start, size, crossStart, crossEnd);
  const guides: SpacingGuide[] = [];
  for (const candidate of candidates(targets.row(axis, crossStart, crossEnd), start, size, box)) {
    if (Math.abs(candidate.target - start) > EQUAL_GAP) continue;
    if (guides.some((guide) => Math.abs(guide.gap - candidate.gap) <= EQUAL_GAP)) continue;
    guides.push({ axis, gap: candidate.gap, gaps: candidate.gaps });
  }
  return guides;
}
