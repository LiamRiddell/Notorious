/**
 * @module
 * Where a block made with no press point lands (parity pass 6): a board link from More blocks,
 * Link a board. It goes beside the selection when there is one, else in the middle of the view,
 * and never on top of a block already there: the nearest spot whose box, with a gap around it,
 * meets no block is taken, searched ring by ring outward from where it would go. Only the blocks
 * near enough to matter are read, so a board of 10,000 blocks costs a few of them.
 */

/**
 * A point on the board.
 */
export interface FreePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A box on the board: its top left corner and its size.
 */
export interface FreeBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The room kept around a placed block, in board units: the kit's `space-6`, as a paste steps.
 */
export const FREE_GAP = 24;

/**
 * How many rings out the search goes before it settles for where the block would go.
 */
const RINGS = 8;

/**
 * Where a block made with no press point is centered: right of the selection's box, `FREE_GAP`
 * from it and level with its middle, or the view's middle with nothing selected.
 */
export function freeStart(
  view: FreePoint,
  selection: readonly FreeBox[],
  size: { readonly w: number; readonly h: number },
): FreePoint {
  const boxes = selection.filter(finiteBox);
  if (boxes.length === 0) return view;
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const top = Math.min(...boxes.map((box) => box.y));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  return { x: right + FREE_GAP + size.w / 2, y: (top + bottom) / 2 };
}

/**
 * The center nearest `start` at which a block of `size` meets none of `blocks`, `FREE_GAP` kept
 * around it: `start` itself when it is free, else the first free spot ring by ring outward (each
 * ring a step of the block's size and the gap), nearest first; `start` when every spot within
 * `RINGS` rings is taken.
 */
export function freeSpot(
  start: FreePoint,
  size: { readonly w: number; readonly h: number },
  blocks: readonly FreeBox[],
): FreePoint {
  if (!finitePoint(start) || !(size.w > 0 && size.h > 0)) return start;
  const stepX = size.w + FREE_GAP;
  const stepY = size.h + FREE_GAP;
  // Only the blocks within the search's reach can stand in the way.
  const reach = {
    x: start.x - stepX * (RINGS + 1),
    y: start.y - stepY * (RINGS + 1),
    w: stepX * (RINGS + 1) * 2,
    h: stepY * (RINGS + 1) * 2,
  };
  const near = blocks.filter((block) => finiteBox(block) && meets(block, reach, 0));
  for (let ring = 0; ring <= RINGS; ring++) {
    for (const spot of ringSpots(start, ring, stepX, stepY)) {
      const box = { x: spot.x - size.w / 2, y: spot.y - size.h / 2, w: size.w, h: size.h };
      if (!near.some((block) => meets(block, box, FREE_GAP))) return spot;
    }
  }
  return start;
}

/**
 * The spots on ring `ring` around `start`, nearest first: the start alone for ring 0, else every
 * spot on the square of side `ring` steps.
 */
function ringSpots(start: FreePoint, ring: number, stepX: number, stepY: number): FreePoint[] {
  if (ring === 0) return [start];
  const spots: FreePoint[] = [];
  for (let across = -ring; across <= ring; across++) {
    for (let down = -ring; down <= ring; down++) {
      if (Math.max(Math.abs(across), Math.abs(down)) !== ring) continue;
      spots.push({ x: start.x + across * stepX, y: start.y + down * stepY });
    }
  }
  const distance = (spot: FreePoint) => Math.hypot(spot.x - start.x, spot.y - start.y);
  return spots.sort((one, other) => distance(one) - distance(other));
}

/**
 * Whether two boxes meet, `gap` kept between them counted as meeting.
 */
function meets(one: FreeBox, other: FreeBox, gap: number): boolean {
  return one.x < other.x + other.w + gap && other.x < one.x + one.w + gap &&
    one.y < other.y + other.h + gap && other.y < one.y + one.h + gap;
}

/**
 * Whether a box is a size somewhere: every number finite and both sides above zero.
 */
function finiteBox(box: FreeBox): boolean {
  return [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;
}

/**
 * Whether a point is somewhere.
 */
function finitePoint(point: FreePoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}
