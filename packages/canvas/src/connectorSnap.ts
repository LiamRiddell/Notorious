/**
 * @module
 * Where a connector end dragged over a block attaches (#48, and the line drawn from a connection
 * dot, #113), as the reference whiteboard snaps it: within 12 screen pixels of a side's middle it
 * takes that side; within 8 pixels of the outline elsewhere it takes that exact point; anywhere
 * else inside the block it attaches `auto`, center to center. Holding Ctrl (Cmd on a Mac) turns
 * snapping off: the end takes the exact point of the outline nearest the pointer. The block's four
 * snap points (its sides' middles) are what the overlay shows over the block under the pointer
 * (ADR-0697).
 *
 * Over the empty board the end is free (ADR-0089), at the pointer. Holding Shift holds the line
 * to the nearest 45 degree step from its other end; a line so held that ends over a block attaches
 * where it enters the block, so the angle stays.
 *
 * ```mermaid
 * flowchart LR
 *   POINTER["Pointer over a block"] --> CTRL{"Ctrl held?"}
 *   CTRL -->|"yes"| EXACT["Nearest outline point"]
 *   CTRL -->|"no"| SIDE{"Within 12 px of a side's middle?"}
 *   SIDE -->|"yes"| SIDED["That side"]
 *   SIDE -->|"no"| EDGE{"Within 8 px of the outline?"}
 *   EDGE -->|"yes"| EXACT
 *   EDGE -->|"no"| AUTO["auto"]
 * ```
 */
import { centerOf } from "@notorious/common";
import {
  CONNECTOR_SIDES,
  type ConnectorAnchor,
  fixedPoint,
  nearestOnOutline,
  type OutlinedBlock,
  type PathEnd,
  type PathPoint,
  turnPoint,
  turns,
} from "@notorious/model/blocks";

/**
 * How near a side's middle an end takes that side, in screen pixels.
 */
export const SIDE_SNAP_PIXELS = 12;

/**
 * How near the outline an end takes the exact point there, in screen pixels.
 */
export const OUTLINE_SNAP_PIXELS = 8;

/**
 * Where a dragged end attaches: a block, its anchor, and the point the anchor names now, which
 * for `auto` is the block's middle.
 */
export interface EndTarget {
  readonly block: string;
  readonly anchor: ConnectorAnchor;
  readonly point: PathPoint;
}

/**
 * How many decimal places an exact anchor's fractions keep, so a drag stores short numbers.
 */
const FRACTION_PLACES = 4;

/**
 * The fractions of a block's box a point lies at, from its top left corner, each held to 0 to 1.
 */
export function fractionsOf(block: OutlinedBlock, point: PathPoint): { x: number; y: number } {
  const scale = 10 ** FRACTION_PLACES;
  const fraction = (offset: number, size: number) => {
    const value = size > 0 ? offset / size : 0.5;
    const held = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.5));
    return Math.round(held * scale) / scale + 0;
  };
  return { x: fraction(point.x - block.x, block.w), y: fraction(point.y - block.y, block.h) };
}

/**
 * The points a dragged end snaps to on a block, for the overlay: the middle of each side. The
 * block's own middle takes an end too, as `auto`, with no point drawn there.
 */
export function snapPoints(block: OutlinedBlock): PathPoint[] {
  return CONNECTOR_SIDES.flatMap((side) => fixedPoint(block, side) ?? []);
}

/**
 * Where an end dragged to `point` over block `id` attaches at `zoom`, with Ctrl or Cmd held
 * (`free`) or not; null for a point or a zoom that is no number.
 */
export function snapEnd(
  id: string,
  block: OutlinedBlock,
  point: PathPoint,
  zoom: number,
  free: boolean,
): EndTarget | null {
  const usable = [point.x, point.y, zoom].every(Number.isFinite) && zoom > 0;
  if (!usable) return null;
  // A turned block (ADR-0104) is measured upright: the point turned back into its frame, the
  // nearest outline point and its fractions found there, and the point turned with it.
  const degrees = block.rotation;
  const middle = centerOf(block);
  const upright = turns(degrees) ? { ...block, rotation: 0 } : block;
  const local = turns(degrees) ? turnPoint(point, middle, -degrees) : point;
  const onOutline = nearestOnOutline(upright, local);
  const nearest = turns(degrees) ? turnPoint(onOutline, middle, degrees) : onOutline;
  const exact = { block: id, anchor: fractionsOf(upright, onOutline), point: nearest };
  if (free) return exact;
  // The nearest side's middle within reach takes the end.
  let side: EndTarget | null = null;
  let reach = SIDE_SNAP_PIXELS / zoom;
  for (const name of CONNECTOR_SIDES) {
    const at = fixedPoint(block, name);
    if (at === null) continue;
    const distance = Math.hypot(at.x - point.x, at.y - point.y);
    if (distance <= reach) {
      reach = distance;
      side = { block: id, anchor: name, point: at };
    }
  }
  if (side !== null) return side;
  const fromOutline = Math.hypot(nearest.x - point.x, nearest.y - point.y);
  if (fromOutline <= OUTLINE_SNAP_PIXELS / zoom) return exact;
  return { block: id, anchor: "auto", point: centerOf(block) };
}

/**
 * How many decimal places a free end's coordinates keep (ADR-0089): enough that a line Shift
 * held level stays level, few enough that a drag stores short numbers.
 */
const POINT_PLACES = 2;

/**
 * A free end's point as a drop stores it, each coordinate kept to POINT_PLACES places.
 */
export function freePoint(point: PathPoint): PathPoint {
  const scale = 10 ** POINT_PLACES;
  return {
    x: Math.round(point.x * scale) / scale + 0,
    y: Math.round(point.y * scale) / scale + 0,
  };
}

/**
 * The eight directions Shift holds a line to, 45 degrees apart, as unit steps: exact, so a
 * level line's end keeps the other end's y to the last digit.
 */
const STEPS: readonly PathPoint[] = [
  { x: 1, y: 0 },
  { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  { x: 0, y: 1 },
  { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  { x: -1, y: 0 },
  { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  { x: 0, y: -1 },
  { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
];

/**
 * Where a line from `origin` towards `point` ends with Shift held, as the reference whiteboard
 * holds it: on the nearest of the eight 45 degree directions, as far along it as the pointer
 * reaches (22 degrees from level stays level, 23 degrees goes to 45); with `degrees` 90, on the
 * nearest of the four level and upright ones, as a divider is held (#73). The point itself when it
 * is the origin or a number is not finite.
 */
export function snapAngle(origin: PathPoint, point: PathPoint, degrees: 45 | 90 = 45): PathPoint {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  if (![dx, dy].every(Number.isFinite) || (dx === 0 && dy === 0)) return point;
  const each = degrees === 90 ? 2 : 1;
  const turns = Math.round(Math.atan2(dy, dx) / (each * Math.PI / 4)) * each;
  const step = STEPS[((turns % 8) + 8) % 8] ?? { x: 1, y: 0 };
  const along = dx * step.x + dy * step.y;
  return { x: origin.x + step.x * along + 0, y: origin.y + step.y * along + 0 };
}

/**
 * Where the line from `origin` to `point` first enters a block's box, or null when it starts
 * inside the box or never reaches it: where a line Shift holds to an angle meets the block it
 * ends on.
 */
export function entryPoint(
  block: OutlinedBlock,
  origin: PathPoint,
  point: PathPoint,
): PathPoint | null {
  const inside = origin.x >= block.x && origin.x <= block.x + block.w &&
    origin.y >= block.y && origin.y <= block.y + block.h;
  if (inside) return null;
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  // The part of the line inside each pair of sides, as fractions of it; the entry is the later
  // of the two starts.
  let enter = 0;
  let leave = 1;
  for (
    const [start, delta, low, high] of [
      [origin.x, dx, block.x, block.x + block.w],
      [origin.y, dy, block.y, block.y + block.h],
    ] as const
  ) {
    if (delta === 0) {
      if (start < low || start > high) return null;
      continue;
    }
    const first = (low - start) / delta;
    const second = (high - start) / delta;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
  }
  if (!(enter <= leave)) return null;
  return { x: origin.x + dx * enter, y: origin.y + dy * enter };
}

/**
 * An end attached at the exact point of a block's outline nearest `at`.
 */
export function exactEnd(id: string, block: OutlinedBlock, at: PathPoint): EndTarget {
  const nearest = nearestOnOutline(block, at);
  return { block: id, anchor: fractionsOf(block, nearest), point: nearest };
}

/**
 * Where an end sits for a line Shift holds to an angle from it: a free end's point, an anchor's
 * point, or for an `auto` end its block's middle, which the line then leaves along the same
 * angle.
 */
export function originOf(end: PathEnd): PathPoint {
  if ("point" in end) return end.point;
  return fixedPoint(end.block, end.anchor) ?? centerOf(end.block);
}
