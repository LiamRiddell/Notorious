/**
 * @module
 * The geometry behind selection, as the reference whiteboard draws it: the box around the selected
 * blocks, its eight resize handles, resizing one block, scaling many blocks with the box, and
 * marquee selection. Every function here is pure and works in board units unless it says otherwise,
 * so the scene draws and hit tests the selection without any of this needing a screen.
 * Inputs that are not finite, sizes below zero and names that are not handles are refused
 * with an unchanged or empty result, never a crash.
 */

import { type AreaMode, areaTakes, type MarqueeRule } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";

/**
 * One of the eight resize handles: the four corners and the four edge midpoints, named by
 * compass direction with north at the top of the screen.
 */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/**
 * Every handle, corners and edges interleaved clockwise from the top left corner.
 */
export const HANDLES: readonly Handle[] = Object.freeze([
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
]);

/**
 * The size a handle is drawn at, in screen pixels, at every zoom.
 */
export const HANDLE_SIZE = 8;

/**
 * How far from a handle a pointer still grabs it, in screen pixels, at every zoom.
 */
export const HANDLE_REACH = 7;

/**
 * Under this many screen pixels across or down, a selection shows no handle at all and is only
 * moved, as a design tool does for a layer too small on screen to resize.
 */
export const HANDLELESS_BELOW = 16;

/**
 * Under this many screen pixels across or down (three handles), a selection shows only its
 * bottom right corner, taken just outside the box so the inside stays the block's.
 */
export const CORNER_ONLY_BELOW = 3 * HANDLE_SIZE;

/**
 * From this many screen pixels along a side, the side's middle handle shows; a shorter side
 * would crowd it between the corners.
 */
export const SIDE_HANDLES_FROM = 40;

/**
 * The four corner handles.
 */
const CORNERS: readonly Handle[] = Object.freeze(["nw", "ne", "se", "sw"]);

/**
 * No handle, for a selection too small on screen.
 */
const NO_HANDLES: ReadonlySet<Handle> = new Set<Handle>();

/**
 * The bottom right corner alone, for a selection just big enough to resize.
 */
const BOTTOM_RIGHT: ReadonlySet<Handle> = new Set<Handle>(["se"]);

/**
 * Where one handle sits on the board.
 */
export interface HandlePoint {
  /**
   * Which handle this is.
   */
  readonly handle: Handle;
  /**
   * The handle's center across the board, in board units.
   */
  readonly x: number;
  /**
   * The handle's center down the board, in board units.
   */
  readonly y: number;
}

/**
 * How a resize behaves, from the modifier keys held and the block's own limits.
 */
export interface ResizeOptions {
  /**
   * Keep the original width to height ratio (Shift in the reference whiteboard, or always for an
   * image).
   */
  readonly keepRatio: boolean;
  /**
   * Keep the center where it is, so the opposite side moves by the same amount (Alt).
   */
  readonly fromCenter: boolean;
  /**
   * The narrowest the block may become, in board units.
   */
  readonly minWidth: number;
  /**
   * The shortest the block may become, in board units.
   */
  readonly minHeight: number;
}

/**
 * A block the marquee may select.
 */
export interface MarqueeCandidate {
  /**
   * The block's id, returned by marqueeHits when the block is selected.
   */
  readonly id: string;
  /**
   * The block's rectangle on the board, in board units, unturned, and how far it is turned in
   * degrees clockwise about its middle (ADR-0104), which the marquee takes it by.
   */
  readonly rect: Rect & { readonly rotation?: number };
  /**
   * Which rule selects the block, from its kind: touching it (a card), or holding it
   * completely (a frame).
   */
  readonly rule: MarqueeRule;
}

/**
 * The furthest from the origin a marquee corner may sit, in board units: half the largest
 * number, so the width between two corners is always finite.
 */
const MARQUEE_LIMIT = Number.MAX_VALUE / 2;

/**
 * The direction a handle moves each axis: -1 moves the left or top side, 1 the right or
 * bottom side, and 0 leaves that axis to follow the other.
 */
interface HandleDirection {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

/**
 * The direction of each handle. A map, not an object, so a name such as "__proto__" finds
 * nothing.
 */
const HANDLE_DIRECTIONS: ReadonlyMap<string, HandleDirection> = new Map<string, HandleDirection>([
  ["nw", { x: -1, y: -1 }],
  ["n", { x: 0, y: -1 }],
  ["ne", { x: 1, y: -1 }],
  ["e", { x: 1, y: 0 }],
  ["se", { x: 1, y: 1 }],
  ["s", { x: 0, y: 1 }],
  ["sw", { x: -1, y: 1 }],
  ["w", { x: -1, y: 0 }],
]);

/**
 * The direction of a handle, or undefined for anything that is not one.
 */
function directionOf(handle: unknown): HandleDirection | undefined {
  return typeof handle === "string" ? HANDLE_DIRECTIONS.get(handle) : undefined;
}

/**
 * Whether a rectangle can be measured: an object whose four numbers and far edges are
 * finite and whose width and height are not negative.
 */
function isUsableRect(rect: unknown): rect is Rect {
  if (typeof rect !== "object" || rect === null) return false;
  // Read as a destructure would read them, without claiming a shape first.
  const x: unknown = Reflect.get(rect, "x");
  const y: unknown = Reflect.get(rect, "y");
  const w: unknown = Reflect.get(rect, "w");
  const h: unknown = Reflect.get(rect, "h");
  if (typeof x !== "number" || typeof y !== "number") return false;
  if (typeof w !== "number" || typeof h !== "number") return false;
  return Number.isFinite(x + w) && Number.isFinite(y + h) && Number.isFinite(x) &&
    Number.isFinite(y) && w >= 0 && h >= 0;
}

/**
 * Whether a point has finite coordinates.
 */
function isUsablePoint(point: unknown): point is Point {
  if (typeof point !== "object" || point === null) return false;
  const x: unknown = Reflect.get(point, "x");
  const y: unknown = Reflect.get(point, "y");
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) &&
    Number.isFinite(y);
}

/**
 * Whether a value can be walked with for...of: an object, an array or a generator. Anything
 * else, null and undefined included, would throw if walked.
 */
function isIterable(value: unknown): value is Iterable<unknown> {
  if (typeof value !== "object" || value === null) return false;
  return typeof Reflect.get(value, Symbol.iterator) === "function";
}

/**
 * A size limit that can be used: a finite number at least 0, otherwise 0.
 */
function usableMinimum(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The smallest rectangle holding every rectangle in `rects`, ignoring any that is not finite
 * or has a negative size; undefined when none is left, when `rects` cannot be walked, or when
 * the union is too large to measure.
 */
export function boundsOf(rects: readonly Rect[]): Rect | undefined {
  if (!isIterable(rects)) return undefined;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;

  // A loop, not Math.min over a spread, so a selection of any size fits on the stack.
  for (const rect of rects) {
    if (!isUsableRect(rect)) continue;
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }

  const bounds = { x: left, y: top, w: right - left, h: bottom - top };
  return isUsableRect(bounds) ? bounds : undefined;
}

/**
 * Where each of the eight handles sits on a selection box, in board units, in the order of
 * HANDLES; empty when the box cannot be measured.
 */
export function handlePoints(bounds: Rect): HandlePoint[] {
  if (!isUsableRect(bounds)) return [];
  const left = bounds.x;
  const middle = bounds.x + bounds.w / 2;
  const right = bounds.x + bounds.w;
  const top = bounds.y;
  const center = bounds.y + bounds.h / 2;
  const bottom = bounds.y + bounds.h;
  return [
    { handle: "nw", x: left, y: top },
    { handle: "n", x: middle, y: top },
    { handle: "ne", x: right, y: top },
    { handle: "e", x: right, y: center },
    { handle: "se", x: right, y: bottom },
    { handle: "s", x: middle, y: bottom },
    { handle: "sw", x: left, y: bottom },
    { handle: "w", x: left, y: center },
  ];
}

/**
 * The corner handle whose square of reach holds the point, the nearest when several do.
 */
function cornerAt(
  points: readonly HandlePoint[],
  point: Point,
  reach: number,
  allowed: readonly Handle[],
): Handle | undefined {
  let found: Handle | undefined;
  let nearest = Number.POSITIVE_INFINITY;
  for (const candidate of points) {
    if (!allowed.includes(candidate.handle)) continue;
    const distance = Math.max(Math.abs(point.x - candidate.x), Math.abs(point.y - candidate.y));
    if (distance <= reach && distance < nearest) {
      found = candidate.handle;
      nearest = distance;
    }
  }
  return found;
}

/**
 * The edge handle whose side lies within reach of the point, anywhere along that side; the
 * nearest side when two are in reach.
 */
function edgeAt(bounds: Rect, point: Point, reach: number, inward = reach): Handle | undefined {
  const right = bounds.x + bounds.w;
  const bottom = bounds.y + bounds.h;
  const alongX = point.x >= bounds.x && point.x <= right;
  const alongY = point.y >= bounds.y && point.y <= bottom;
  // Each side, how far the point is from it, whether the point is along it, and whether outside.
  const sides: [Handle, number, boolean, boolean][] = [
    ["n", Math.abs(point.y - bounds.y), alongX, point.y < bounds.y],
    ["e", Math.abs(point.x - right), alongY, point.x > right],
    ["s", Math.abs(point.y - bottom), alongX, point.y > bottom],
    ["w", Math.abs(point.x - bounds.x), alongY, point.x < bounds.x],
  ];
  let found: Handle | undefined;
  let nearest = Number.POSITIVE_INFINITY;
  for (const [handle, distance, along, outside] of sides) {
    if (along && distance <= (outside ? reach : inward) && distance < nearest) {
      found = handle;
      nearest = distance;
    }
  }
  return found;
}

/**
 * The handles a selection box shows at `zoom`, by its size on screen: none under
 * HANDLELESS_BELOW pixels across or down, the bottom right corner alone under
 * CORNER_ONLY_BELOW, and otherwise the four corners, with the top and bottom middles from
 * SIDE_HANDLES_FROM pixels across and the left and right middles from that many down. The
 * scene draws exactly these, and `handleAt` takes only these. A box or zoom it cannot measure
 * shows none.
 */
export function shownHandles(bounds: unknown, zoom: number): ReadonlySet<Handle> {
  if (!Number.isFinite(zoom) || zoom <= 0 || !isUsableRect(bounds)) return NO_HANDLES;
  const across = bounds.w * zoom;
  const down = bounds.h * zoom;
  if (!(across >= HANDLELESS_BELOW && down >= HANDLELESS_BELOW)) return NO_HANDLES;
  if (across < CORNER_ONLY_BELOW || down < CORNER_ONLY_BELOW) return BOTTOM_RIGHT;
  const shown = new Set<Handle>(CORNERS);
  if (across >= SIDE_HANDLES_FROM) {
    shown.add("n");
    shown.add("s");
  }
  if (down >= SIDE_HANDLES_FROM) {
    shown.add("e");
    shown.add("w");
  }
  return shown;
}

/**
 * The handle under a board point on a selection box seen at `zoom`, or undefined.
 *
 * Only the handles `shownHandles` shows are taken. Corners win over edges. An edge handle is
 * grabbed anywhere along its side within reach, as the reference whiteboard lets a whole side be
 * dragged, unless
 * `options.edges` is false. A box that shows only its bottom right corner offers it only
 * outside the box, whose inside stays the block's own to press. `options.reach` is how far, in
 * screen pixels, a corner and a side reach outwards (HANDLE_REACH, or a finger's 24, #233); a side
 * reaches HANDLE_REACH into the box whatever it is, so a finger still drags a small block. A zoom
 * that is not finite and
 * above 0, a zoom so small that the reach is not finite, or a box or point that is not finite,
 * finds nothing.
 */
export function handleAt(
  bounds: Rect,
  point: Point,
  zoom: number,
  options?: { edges?: boolean; reach?: number },
): Handle | undefined {
  if (!Number.isFinite(zoom) || zoom <= 0) return undefined;
  if (!isUsableRect(bounds) || !isUsablePoint(point)) return undefined;

  // A zoom so small that the reach covers the whole board would grab from anywhere.
  const pixels = options?.reach;
  const reach =
    (Number.isFinite(pixels) && pixels !== undefined && pixels > 0
      ? Math.max(pixels, HANDLE_REACH)
      : HANDLE_REACH) / zoom;
  const inward = HANDLE_REACH / zoom;
  if (!Number.isFinite(reach)) return undefined;
  const points = handlePoints(bounds);
  const shown = shownHandles(bounds, zoom);
  if (shown.size === 0) return undefined;
  if (shown === BOTTOM_RIGHT) {
    // The corner is taken only outside the box, so a press inside a small block still selects,
    // drags or edits it rather than resizing it.
    const inside = point.x >= bounds.x && point.x < bounds.x + bounds.w && point.y >= bounds.y &&
      point.y < bounds.y + bounds.h;
    return inside ? undefined : cornerAt(points, point, reach, ["se"]);
  }

  const corner = cornerAt(points, point, reach, CORNERS);
  if (corner !== undefined) return corner;
  if (options?.edges === false) return undefined;
  const edge = edgeAt(bounds, point, reach, inward);
  return edge !== undefined && shown.has(edge) ? edge : undefined;
}

/**
 * The CSS cursor shown over a handle: diagonal arrows on corners, straight arrows on edges,
 * and "default" for anything that is not a handle.
 */
export function cursorFor(handle: Handle): string {
  switch (handle) {
    case "nw":
    case "se":
      return "nwse-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    default:
      return "default";
  }
}

/**
 * Where a resized axis starts: the side opposite the handle stays put, or the middle stays
 * put when resizing from the center or when the axis only follows the other one.
 */
function placeAxis(
  start: number,
  size: number,
  newSize: number,
  direction: -1 | 0 | 1,
  fromCenter: boolean,
): number {
  if (newSize === size) return start;
  if (direction === 1 && !fromCenter) return start;
  if (direction === -1 && !fromCenter) return start + size - newSize;
  return start + (size - newSize) / 2;
}

/**
 * The scale that keeps the ratio: a corner follows the axis that changed more relative to
 * its size, an edge follows its own axis.
 */
function ratioScale(
  origin: Rect,
  direction: HandleDirection,
  proposedWidth: number,
  proposedHeight: number,
): number {
  const scaleX = proposedWidth / origin.w;
  const scaleY = proposedHeight / origin.h;
  if (direction.x === 0) return scaleY;
  if (direction.y === 0) return scaleX;
  return Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY;
}

/**
 * One side of a box resized at `scale`. When the scale came from one of `targets` (the side
 * the pointer proposes, or the minimum), that target is returned exactly, because
 * `side * (target / side)` can land a rounding error away: below the minimum, or off the
 * pointer.
 */
function scaledSide(side: number, scale: number, targets: readonly number[]): number {
  for (const target of targets) {
    if (target / side === scale) return target;
  }
  return side * scale;
}

/**
 * The new width and height of a resize, before the box is placed, from settings already
 * checked by resizeRect.
 */
function resizedSize(
  origin: Rect,
  direction: HandleDirection,
  proposedWidth: number,
  proposedHeight: number,
  settings: ResizeOptions,
): { w: number; h: number } {
  const minWidth = settings.minWidth;
  const minHeight = settings.minHeight;

  // A box with no width or height has no ratio to keep, so it resizes freely.
  if (settings.keepRatio && origin.w > 0 && origin.h > 0) {
    const minimumScale = Math.max(minWidth / origin.w, minHeight / origin.h, 0);
    const scale = Math.max(
      ratioScale(origin, direction, proposedWidth, proposedHeight),
      minimumScale,
    );
    return {
      w: scaledSide(origin.w, scale, [proposedWidth, minWidth]),
      h: scaledSide(origin.h, scale, [proposedHeight, minHeight]),
    };
  }

  return {
    w: direction.x === 0 ? origin.w : Math.max(minWidth, proposedWidth),
    h: direction.y === 0 ? origin.h : Math.max(minHeight, proposedHeight),
  };
}

/**
 * The rectangle after dragging `handle` of `origin` by `dx`, `dy` board units.
 *
 * Dragging past the opposite side stops at the minimum size rather than flipping the box.
 * With `keepRatio` the box keeps the ratio of `origin`; a corner follows the axis that
 * changed more relative to its size, and an edge scales the other axis about its center.
 * With `fromCenter` the opposite side moves by the same amount, so the center stays put.
 * A travel that is not finite counts as 0. An origin that cannot be measured, a name that
 * is not a handle, or a result too large to measure returns `origin` unchanged.
 */
export function resizeRect(
  origin: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  options: ResizeOptions,
): Rect {
  const direction = directionOf(handle);
  if (direction === undefined || !isUsableRect(origin)) return origin;

  // Options come from key state and block limits; anything unexpected reads as off or 0.
  const settings: ResizeOptions = {
    keepRatio: options?.keepRatio === true,
    fromCenter: options?.fromCenter === true,
    minWidth: usableMinimum(options?.minWidth),
    minHeight: usableMinimum(options?.minHeight),
  };
  const travelX = Number.isFinite(dx) ? dx : 0;
  const travelY = Number.isFinite(dy) ? dy : 0;
  const factor = settings.fromCenter ? 2 : 1;
  const proposedWidth = origin.w + direction.x * travelX * factor;
  const proposedHeight = origin.h + direction.y * travelY * factor;
  const size = resizedSize(origin, direction, proposedWidth, proposedHeight, settings);

  const result = {
    x: placeAxis(origin.x, origin.w, size.w, direction.x, settings.fromCenter),
    y: placeAxis(origin.y, origin.h, size.h, direction.y, settings.fromCenter),
    w: size.w,
    h: size.h,
  };
  return isUsableRect(result) ? result : origin;
}

/**
 * Scales one axis of one rectangle from the old box to the new one, rounding both of its
 * sides to whole board units so blocks that touched before still touch.
 */
function scaleAxis(
  start: number,
  size: number,
  fromStart: number,
  toStart: number,
  scale: number,
  minimum: number,
): { start: number; size: number } {
  const near = Math.round(toStart + (start - fromStart) * scale);
  const far = Math.round(toStart + (start + size - fromStart) * scale);
  return { start: near, size: Math.max(minimum, far - near) };
}

/**
 * Each rectangle in `rects` scaled in position and size from the selection box `from` to
 * the selection box `to`, as the reference whiteboard resizes a selection of several blocks.
 *
 * Sides are rounded to whole board units and no size goes below `minimum`, itself raised to
 * a whole unit. An axis on which `from` has no size is not scaled: its blocks move by the
 * change in position, with sides rounded the same way. A rectangle that cannot be measured,
 * an entry that is not an [id, rectangle] pair with a text id, or a result that could not be
 * measured is left out, so the caller leaves that block where it is. When either box cannot
 * be measured, or `rects` cannot be walked, the result is empty.
 */
export function scaleRects(
  from: Rect,
  to: Rect,
  rects: ReadonlyMap<string, Rect>,
  minimum: { w: number; h: number },
): Map<string, Rect> {
  const scaled = new Map<string, Rect>();
  if (!isUsableRect(from) || !isUsableRect(to) || !isIterable(rects)) return scaled;

  const scaleX = from.w > 0 ? to.w / from.w : 1;
  const scaleY = from.h > 0 ? to.h / from.h : 1;
  // The minimum is raised to a whole unit so the result is whole and never below it.
  const minimumWidth = Math.ceil(usableMinimum(minimum?.w));
  const minimumHeight = Math.ceil(usableMinimum(minimum?.h));

  for (const entry of rects) {
    // Each entry must be an [id, rectangle] pair with a text id, as a Map gives.
    if (!Array.isArray(entry)) continue;
    const [id, rect] = entry;
    if (typeof id !== "string" || !isUsableRect(rect)) continue;
    const horizontal = scaleAxis(rect.x, rect.w, from.x, to.x, scaleX, minimumWidth);
    const vertical = scaleAxis(rect.y, rect.h, from.y, to.y, scaleY, minimumHeight);
    const result = { x: horizontal.start, y: vertical.start, w: horizontal.size, h: vertical.size };
    if (isUsableRect(result)) scaled.set(id, result);
  }
  return scaled;
}

/**
 * One coordinate of a marquee corner: the value when it is finite, else the other corner's,
 * else 0, held within MARQUEE_LIMIT of the origin.
 */
function marqueeCoordinate(value: number, fallback: number): number {
  const finite = Number.isFinite(value) ? value : Number.isFinite(fallback) ? fallback : 0;
  return Math.min(MARQUEE_LIMIT, Math.max(-MARQUEE_LIMIT, finite));
}

/**
 * The marquee rectangle between where a drag started and where the pointer is, whichever
 * way it was drawn. A coordinate that is not finite takes the other point's, and one further
 * than half the largest number from the origin is held there, so the marquee and its far
 * edges are always finite.
 */
export function marqueeRect(start: Point, end: Point): Rect {
  const startX = marqueeCoordinate(start?.x, end?.x);
  const startY = marqueeCoordinate(start?.y, end?.y);
  const endX = marqueeCoordinate(end?.x, startX);
  const endY = marqueeCoordinate(end?.y, startY);
  return {
    x: Math.min(startX, endX),
    y: Math.min(startY, endY),
    w: Math.abs(endX - startX),
    h: Math.abs(endY - startY),
  };
}

/**
 * Whether the marquee selects one candidate in `mode` (`areaTakes`, the rule the
 * `board.selection.area` command shares): touching a card or holding a frame whole, or, for a
 * long press's precise marquee (#162), holding 90 percent of any block's box.
 */
function selects(marquee: Rect, candidate: MarqueeCandidate, mode: AreaMode): boolean {
  if (!isUsableRect(candidate.rect)) return false;
  if (candidate.rule !== "contain" && candidate.rule !== "touch") return false;
  return areaTakes(mode, candidate.rule, marquee, candidate.rect);
}

/**
 * The ids of the blocks a marquee selects, in candidate order and each once. Cards are
 * selected when the marquee touches them and frames only when it holds them completely; a
 * precise marquee selects a block only when it holds 90 percent of it (#162).
 * A marquee with neither width nor height, as a click without a drag gives, selects
 * nothing, and so does one that cannot be measured or a `candidates` that cannot be walked.
 * Candidates that are not objects, have no text id, an unknown rule or a rectangle that cannot
 * be measured are skipped.
 */
export function marqueeHits(
  marquee: Rect,
  candidates: Iterable<MarqueeCandidate>,
  mode: AreaMode = "touch",
): string[] {
  if (!isUsableRect(marquee) || (marquee.w === 0 && marquee.h === 0)) return [];
  if (!isIterable(candidates)) return [];
  const seen = new Set<string>();
  const hits: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null) continue;
    if (typeof candidate.id !== "string" || seen.has(candidate.id)) continue;
    if (!selects(marquee, candidate, mode)) continue;
    seen.add(candidate.id);
    hits.push(candidate.id);
  }
  return hits;
}
