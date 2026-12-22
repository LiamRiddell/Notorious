/**
 * @module
 * Same size on a resize (#1818): while a block's edge is dragged, its width or height snaps to a
 * neighbor's within the snap reach and the blocks that now share the size are marked, as the
 * reference whiteboard marks an equal size. `SizeTargets` is built once when the gesture starts
 * from the stationary blocks, each axis's sizes in a sorted array, so a pointer move costs a binary
 * search and a short walk over the sizes within reach, never a scan of the board.
 */
import { lowerBoundOfNumbers } from "@notorious/common";
import type { Rect } from "./camera.ts";
import type { SnapAxis } from "./snapping.ts";

/**
 * The most blocks a size guide marks beside the resized one, the nearest to it.
 */
export const MAX_SIZE_MATCHES = 4;

/**
 * The most blocks of one size looked at to find the nearest, so ten thousand identical blocks
 * cost the same as a few.
 */
const MAX_SCAN = 512;

/**
 * A size the resized block shares with others: the axis whose size is equal ("x" for widths, "y"
 * for heights), the size in board units, and the boxes that hold it, the resized block first.
 */
export interface SizeGuide {
  readonly axis: SnapAxis;
  readonly size: number;
  readonly boxes: readonly Rect[];
}

/**
 * One axis's block sizes, sorted, and which block each came from.
 */
interface SortedSizes {
  readonly sizes: Float64Array;
  readonly blocks: Int32Array;
}

/**
 * The widths and heights of the stationary blocks of a gesture, for the same-size snap.
 */
export class SizeTargets {
  readonly #boxes: Float64Array;
  readonly #widths: SortedSizes;
  readonly #heights: SortedSizes;

  /**
   * Keeps every rectangle in `rects` with finite numbers and a positive width and height; the
   * rest are left out.
   */
  constructor(rects: readonly Rect[]) {
    const list: readonly Rect[] = Array.isArray(rects) ? rects : [];
    const boxes = new Float64Array(list.length * 4);
    let count = 0;
    for (const rect of list) {
      const { x, y, w, h } = rect ?? { x: Number.NaN, y: 0, w: 0, h: 0 };
      if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) continue;
      boxes.set([x, y, w, h], count * 4);
      count++;
    }
    this.#boxes = boxes.subarray(0, count * 4);
    this.#widths = sortedSizes(this.#boxes, 2);
    this.#heights = sortedSizes(this.#boxes, 3);
  }

  /**
   * The size of a stationary block nearest to `size` along `axis` within `reach`, or undefined
   * when none is that close or `size` or `reach` is not a finite positive number.
   */
  nearest(axis: SnapAxis, size: number, reach: number): number | undefined {
    if (!usable(size) || !usable(reach)) return undefined;
    const { sizes } = axis === "x" ? this.#widths : this.#heights;
    const at = lowerBoundOfNumbers(sizes, size - reach);
    let best: number | undefined;
    for (let index = at; index < sizes.length && index < at + MAX_SCAN; index++) {
      const candidate = sizes[index] ?? Number.POSITIVE_INFINITY;
      if (candidate > size + reach) break;
      if (best === undefined || Math.abs(candidate - size) < Math.abs(best - size)) {
        best = candidate;
      }
    }
    return best;
  }

  /**
   * The size guide for `box` along `axis`: `box` and up to MAX_SIZE_MATCHES stationary blocks
   * whose size there is within `tolerance` of `box`'s, the nearest to `box` first; none when no
   * block shares the size.
   */
  guide(axis: SnapAxis, box: Rect, tolerance: number): SizeGuide | undefined {
    const size = axis === "x" ? box.w : box.h;
    if (!usable(size) || !(tolerance >= 0)) return undefined;
    const { sizes, blocks } = axis === "x" ? this.#widths : this.#heights;
    const at = lowerBoundOfNumbers(sizes, size - tolerance);
    const near: { readonly distance: number; readonly rect: Rect }[] = [];
    for (let index = at; index < sizes.length && index < at + MAX_SCAN; index++) {
      if ((sizes[index] ?? Number.POSITIVE_INFINITY) > size + tolerance) break;
      const rect = this.#rect(blocks[index] ?? 0);
      const distance = Math.hypot(
        rect.x + rect.w / 2 - (box.x + box.w / 2),
        rect.y + rect.h / 2 - (box.y + box.h / 2),
      );
      near.push({ distance, rect });
    }
    if (near.length === 0) return undefined;
    near.sort((one, other) => one.distance - other.distance);
    const matches = near.slice(0, MAX_SIZE_MATCHES).map((one) => one.rect);
    return { axis, size, boxes: [box, ...matches] };
  }

  /**
   * Block `index` as a rectangle.
   */
  #rect(index: number): Rect {
    const base = index * 4;
    return {
      x: this.#boxes[base] ?? 0,
      y: this.#boxes[base + 1] ?? 0,
      w: this.#boxes[base + 2] ?? 0,
      h: this.#boxes[base + 3] ?? 0,
    };
  }
}

/**
 * Whether `value` is a finite number above zero.
 */
function usable(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * The sizes at offset `field` (2 for widths, 3 for heights) of every box, sorted, with the box
 * each came from.
 */
function sortedSizes(boxes: Float64Array, field: 2 | 3): SortedSizes {
  const count = boxes.length / 4;
  const order = Int32Array.from({ length: count }, (_, at) => at);
  order.sort((one, other) => (boxes[one * 4 + field] ?? 0) - (boxes[other * 4 + field] ?? 0));
  const sizes = Float64Array.from(order, (at) => boxes[at * 4 + field] ?? 0);
  return { sizes, blocks: order };
}
