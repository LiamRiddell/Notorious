/**
 * @module
 * Snapping to text baselines (#1877, text.md section 8, ADR-0468): while a text block moves or its
 * top edge is dragged, its first baseline snaps to the first or last baseline of a neighboring text
 * block within the snap distance, and the guide along the baseline is drawn as any alignment guide
 * is. A baseline is a line like any other the gesture snaps to, so it joins the targets built once
 * when the gesture starts and each pointer move costs one binary search, never a scan of the board.
 *
 * A text block's first baseline sits below its top by its inset and the ink ascent its renderer
 * puts the baseline at (`pixiInkAscent`, lineBox.ts); its last baseline is `lineHeight` lower for each
 * further line. A turned block's baseline is the point the turn carries the middle of its baseline
 * to, so a turned block lines up by where its text sits on the board, and the guide spans the
 * upright box around it. Pure, with the face's ascent handed in, so it is tested without fonts.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["A text block: top, inset, line height, lines"] --> LINES["firstBaseline, lastBaseline"]
 *   LINES --> TURN["turned about its center"]
 *   TURN --> TARGETS["BaselineTargets: sorted, one binary search a move"]
 *   MOVING["The moving block's first baseline"] --> NEAR["nearest within the snap distance"]
 *   TARGETS --> NEAR
 *   NEAR --> GUIDE["A guide along the baseline"]
 * ```
 */
import { lowerBoundOfNumbers } from "@notorious/common";
import { turnPoint } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";

/**
 * One baseline on the board: its height and the stretch across it that the text covers.
 */
export interface Baseline {
  readonly y: number;
  readonly from: number;
  readonly to: number;
}

/**
 * How a text block sets its lines, which fixes where its baselines fall.
 */
export interface BaselineLook {
  /**
   * The room above the first line, in board units.
   */
  readonly insetY: number;
  /**
   * One line's height.
   */
  readonly lineHeight: number;
  /**
   * How far below its line's top the renderer draws the baseline, in board units: Pixi puts it
   * at the ink ascent of the face (`pixiInkAscent`, lineBox.ts).
   */
  readonly ascent: number;
}

/**
 * How far the first baseline sits below the block's top, in board units, or null for a look that
 * gives none (a line height, inset or ascent that is not a usable number).
 */
export function firstBaselineOffset(look: BaselineLook): number | null {
  if (!(Number.isFinite(look.lineHeight) && look.lineHeight > 0)) return null;
  if (!Number.isFinite(look.insetY) || look.insetY < 0) return null;
  if (!Number.isFinite(look.ascent) || look.ascent < 0) return null;
  return look.insetY + look.ascent;
}

/**
 * How far the last baseline sits below the block's top, with the block's text `lines` long.
 */
export function lastBaselineOffset(look: BaselineLook, lines: number): number | null {
  const first = firstBaselineOffset(look);
  if (first === null) return null;
  const further = Number.isFinite(lines) ? Math.max(0, Math.floor(lines) - 1) : 0;
  return first + further * look.lineHeight;
}

/**
 * The height on the board of the baseline `offset` below the top of `rect`, which is turned
 * `degrees` about its center: the point the middle of the baseline turns to. Null for an offset
 * that is not a number.
 */
export function baselineHeight(rect: Rect, degrees: number, offset: number): number | null {
  if (!Number.isFinite(offset)) return null;
  const middle = { x: rect.x + rect.w / 2, y: rect.y + offset };
  if (!Number.isFinite(degrees) || degrees % 360 === 0) return middle.y;
  const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  return turnPoint(middle, center, degrees).y;
}

/**
 * Baselines as three columns, sorted by height: the heights and where each stretch starts and ends.
 */
interface SortedColumns {
  readonly heights: Float64Array;
  readonly from: Float64Array;
  readonly to: Float64Array;
}

/**
 * The columns of baselines written flat (height, start, end for each), sorted by height, those
 * with a value that is not a number left out.
 */
function sortedColumns(flat: readonly number[]): SortedColumns {
  const total = Math.floor(flat.length / 3);
  const order = new Uint32Array(total);
  // The usable lines by their place in `flat`, then sorted by height.
  let count = 0;
  for (let index = 0; index < total; index++) {
    const at = index * 3;
    if (
      Number.isFinite(flat[at]) && Number.isFinite(flat[at + 1]) && Number.isFinite(flat[at + 2])
    ) {
      order[count++] = index;
    }
  }
  const kept = order.subarray(0, count);
  kept.sort((left, right) => (flat[left * 3] ?? 0) - (flat[right * 3] ?? 0));
  // The three columns, in height order.
  const heights = new Float64Array(count);
  const from = new Float64Array(count);
  const to = new Float64Array(count);
  for (let at = 0; at < count; at++) {
    const base = (kept[at] ?? 0) * 3;
    const start = flat[base + 1] ?? 0;
    const end = flat[base + 2] ?? 0;
    heights[at] = flat[base] ?? 0;
    from[at] = Math.min(start, end);
    to[at] = Math.max(start, end);
  }
  return { heights, from, to };
}

/**
 * The baselines of the text blocks a gesture snaps to, sorted by height.
 */
export class BaselineTargets {
  readonly #heights: Float64Array;
  readonly #from: Float64Array;
  readonly #to: Float64Array;

  /**
   * Sorts `baselines`; an entry with a height or a stretch that is not a number is left out. Made
   * from columns `BaselineTargets.fromFlat` has sorted already, it holds them as they are.
   */
  constructor(baselines: readonly Baseline[] | SortedColumns = []) {
    let columns: SortedColumns;
    if ("heights" in baselines) {
      columns = baselines;
    } else {
      const flat: number[] = [];
      for (const line of baselines) flat.push(line.y, line.from, line.to);
      columns = sortedColumns(flat);
    }
    this.#heights = columns.heights;
    this.#from = columns.from;
    this.#to = columns.to;
  }

  /**
   * The targets of baselines written flat, each as its height, then where its stretch starts and
   * ends, which a gesture's start fills without making an object for each of thousands (#1877); an
   * entry with a value that is not a number is left out.
   */
  static fromFlat(flat: readonly number[]): BaselineTargets {
    return new BaselineTargets(sortedColumns(flat));
  }

  /**
   * How many baselines the targets hold.
   */
  get size(): number {
    return this.#heights.length;
  }

  /**
   * The baseline height nearest `value` within `threshold`, the lower one when two are equally
   * near; undefined when none is in reach or the value or the threshold is not usable.
   */
  nearest(value: number, threshold: number): number | undefined {
    if (!Number.isFinite(value) || !Number.isFinite(threshold) || threshold <= 0) return undefined;
    if (this.#heights.length === 0) return undefined;
    const above = lowerBoundOfNumbers(this.#heights, value);
    let best: number | undefined;
    let distance = Number.POSITIVE_INFINITY;
    for (const index of [above - 1, above]) {
      const height = this.#heights[index];
      if (height === undefined) continue;
      const apart = Math.abs(height - value);
      if (apart <= threshold && apart < distance) {
        best = height;
        distance = apart;
      }
    }
    return best;
  }

  /**
   * The stretch across of every baseline within `tolerance` of `value`, or undefined when none is.
   */
  span(
    value: number,
    tolerance: number,
  ): { readonly from: number; readonly to: number } | undefined {
    if (!Number.isFinite(value) || !Number.isFinite(tolerance)) return undefined;
    let from = Number.POSITIVE_INFINITY;
    let to = Number.NEGATIVE_INFINITY;
    for (
      let index = lowerBoundOfNumbers(this.#heights, value - Math.abs(tolerance));
      index < this.#heights.length;
      index++
    ) {
      const height = this.#heights[index] ?? Number.POSITIVE_INFINITY;
      if (height > value + Math.abs(tolerance)) break;
      from = Math.min(from, this.#from[index] ?? from);
      to = Math.max(to, this.#to[index] ?? to);
    }
    return from <= to ? { from, to } : undefined;
  }
}
