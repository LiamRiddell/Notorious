/**
 * @module
 * Moving blocks clear of each other (ADR-0131, ADR-0137): the blocks already placed, kept by the
 * grid cells they cover, and `clear`, which moves a block that comes too near one of them to the
 * nearest free place. The force layout clears every block with `ITEM_GAP` around it (#552);
 * removing overlaps clears only blocks that overlap, setting each a small gap from the block it
 * met (#554). Both read the same grid, so a crowd of 10,000 blocks clears in well under a second.
 *
 * - A box covering more cells than `PlacedBoxes.MOST_CELLS` is kept in a list every query reads.
 * - The free place is tried beside each side of the first box met, then on `RINGS` rings around
 *   the block, then just outside every box placed, which is always free.
 */
import type { LayoutNode } from "./flowLayout.ts";

/**
 * A block's box while it is cleared: its top left corner, which clearing moves, and its size.
 */
export interface Box {
  x: number;
  y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * How far apart clearing keeps boxes: two boxes closer than `near` meet, and a box moved clear
 * is set `apart` from the box it met.
 */
export interface Spacing {
  readonly near: number;
  readonly apart: number;
}

/**
 * The fewest board units a grid cell spans, so tiny blocks do not make a huge grid.
 */
export const LEAST_CELL = 64;

/**
 * How many rings of places around where a block was put are tried before it goes outside.
 */
const RINGS = 4;

/**
 * The middle value of `values`, or 0 for none.
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((one, other) => one - other);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * The grid cell for `nodes`: twice their typical longest side, and never under `LEAST_CELL`.
 */
export function cellFor(nodes: readonly LayoutNode[]): number {
  return Math.max(LEAST_CELL, 2 * median(nodes.map((node) => Math.max(node.w, node.h))));
}

/**
 * Whether two boxes come closer than `gap`; with no gap, whether they overlap, boxes that only
 * touch along an edge not counting.
 */
export function tooNear(one: Box, other: Box, gap: number): boolean {
  return other.x < one.x + one.w + gap && one.x < other.x + other.w + gap &&
    other.y < one.y + one.h + gap && one.y < other.y + other.h + gap;
}

/**
 * The boxes already placed, by the cells they cover, column then row, so every key is a small
 * whole number; a box covering more than `MOST_CELLS` cells is kept in a list every query reads
 * instead.
 */
export class PlacedBoxes {
  static readonly MOST_CELLS = 256;
  readonly #columns = new Map<number, Map<number, Box[]>>();
  readonly #large: Box[] = [];
  readonly #cell: number;
  /**
   * How far apart boxes are kept.
   */
  readonly spacing: Spacing;
  /**
   * The box around every placed box, empty until one is placed.
   */
  readonly bounds = {
    left: Number.POSITIVE_INFINITY,
    top: Number.POSITIVE_INFINITY,
    right: Number.NEGATIVE_INFINITY,
    bottom: Number.NEGATIVE_INFINITY,
  };

  constructor(cell: number, spacing: Spacing) {
    this.#cell = cell;
    this.spacing = spacing;
  }

  /**
   * The columns and rows a box with the near gap around it covers, or null for more than
   * `MOST_CELLS` cells.
   */
  #span(box: Box) {
    const gap = this.spacing.near;
    const left = Math.floor((box.x - gap) / this.#cell);
    const right = Math.floor((box.x + box.w + gap) / this.#cell);
    const top = Math.floor((box.y - gap) / this.#cell);
    const bottom = Math.floor((box.y + box.h + gap) / this.#cell);
    const cells = (right - left + 1) * (bottom - top + 1);
    return cells > PlacedBoxes.MOST_CELLS ? null : { left, right, top, bottom };
  }

  /**
   * Adds a placed box.
   */
  add(box: Box): void {
    this.bounds.left = Math.min(this.bounds.left, box.x);
    this.bounds.top = Math.min(this.bounds.top, box.y);
    this.bounds.right = Math.max(this.bounds.right, box.x + box.w);
    this.bounds.bottom = Math.max(this.bounds.bottom, box.y + box.h);
    const span = this.#span(box);
    if (span === null) {
      this.#large.push(box);
      return;
    }
    for (let column = span.left; column <= span.right; column++) {
      const rows = this.#columns.get(column) ?? new Map<number, Box[]>();
      this.#columns.set(column, rows);
      for (let row = span.top; row <= span.bottom; row++) {
        const list = rows.get(row);
        if (list === undefined) rows.set(row, [box]);
        else list.push(box);
      }
    }
  }

  /**
   * The first placed box closer to `box` than the near gap, or undefined when it is clear.
   */
  hit(box: Box): Box | undefined {
    const gap = this.spacing.near;
    for (const large of this.#large) if (tooNear(box, large, gap)) return large;
    const span = this.#span(box);
    if (span === null) return this.#hitAny(box);
    for (let column = span.left; column <= span.right; column++) {
      const rows = this.#columns.get(column);
      if (rows === undefined) continue;
      for (let row = span.top; row <= span.bottom; row++) {
        for (const other of rows.get(row) ?? []) if (tooNear(box, other, gap)) return other;
      }
    }
    return undefined;
  }

  /**
   * The first placed box closer to a large `box` than the near gap, every cell read.
   */
  #hitAny(box: Box): Box | undefined {
    for (const rows of this.#columns.values()) {
      for (const list of rows.values()) {
        for (const other of list) if (tooNear(box, other, this.spacing.near)) return other;
      }
    }
    return undefined;
  }
}

/**
 * The places beside each side of `first` that `box` could take, `apart` from it.
 */
function besides(box: Box, first: Box, apart: number): { x: number; y: number }[] {
  return [
    { x: first.x - apart - box.w, y: box.y },
    { x: first.x + first.w + apart, y: box.y },
    { x: box.x, y: first.y - apart - box.h },
    { x: box.x, y: first.y + first.h + apart },
  ];
}

/**
 * The places on `RINGS` rings around where `box` is, a block's width and height and `apart`
 * apart.
 */
function rings(box: Box, apart: number): { x: number; y: number }[] {
  const places: { x: number; y: number }[] = [];
  const stepX = box.w + apart;
  const stepY = box.h + apart;
  for (let ring = 1; ring <= RINGS; ring++) {
    for (let column = -ring; column <= ring; column++) {
      for (let row = -ring; row <= ring; row++) {
        if (Math.max(Math.abs(column), Math.abs(row)) !== ring) continue;
        places.push({ x: box.x + column * stepX, y: box.y + row * stepY });
      }
    }
  }
  return places;
}

/**
 * The nearest place for `box` outside every placed box, `apart` past one side of the box around
 * them.
 */
function outside(box: Box, placed: PlacedBoxes): { x: number; y: number } {
  const { bounds } = placed;
  const apart = Math.max(placed.spacing.apart, placed.spacing.near);
  const places = [
    { x: bounds.left - apart - box.w, y: box.y },
    { x: bounds.right + apart, y: box.y },
    { x: box.x, y: bounds.top - apart - box.h },
    { x: box.x, y: bounds.bottom + apart },
  ];
  const away = (place: { x: number; y: number }) =>
    Math.abs(place.x - box.x) + Math.abs(place.y - box.y);
  return places.reduce((best, place) => away(place) < away(best) ? place : best);
}

/**
 * Moves `box` to a place no placed box comes nearer than the near gap: the free place beside the
 * first box it meets nearest where it was put; when none is, the nearest free place on the rings
 * around it; and when the crowd leaves none, just outside every placed box, which is always free.
 * A box that meets none stays where it is.
 */
export function clear(box: Box, placed: PlacedBoxes): void {
  const first = placed.hit(box);
  if (first === undefined) return;
  const { apart } = placed.spacing;
  const away = (place: { x: number; y: number }) => (place.x - box.x) ** 2 + (place.y - box.y) ** 2;
  const isFree = (place: { x: number; y: number }) =>
    placed.hit({ ...box, ...place }) === undefined;
  const nearest = (places: { x: number; y: number }[]) =>
    places.sort((one, other) => away(one) - away(other)).find(isFree);
  const free = nearest(besides(box, first, apart)) ?? nearest(rings(box, apart)) ??
    outside(box, placed);
  box.x = free.x;
  box.y = free.y;
}
