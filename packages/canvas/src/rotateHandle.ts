/**
 * @module
 * Turning a block by hand (#97, ADR-0105): where the rotate handle sits off a block's bottom left
 * corner, the ring just outside each corner that starts a turn too, the angle the pointer gives
 * about the block's middle, and how it snaps: with Shift to every ROTATE_STEP degrees, without
 * it to a square angle (0, 90, 180, 270) within SQUARE_SNAP degrees. Pure, so the gesture, the
 * scene and the stories share one geometry.
 *
 * ```mermaid
 * flowchart LR
 *   POINTER["Pointer"] -->|"pointerAngle about the middle"| RAW["Start angle + travel"]
 *   RAW -->|"Shift"| STEP["Every 15 degrees"]
 *   RAW -->|"no Shift"| SQUARE["0, 90, 180, 270 within 2 degrees"]
 *   STEP & SQUARE --> ANGLE["normalizeRotation"]
 * ```
 */
import { centerOf } from "@notorious/common";
import {
  normalizeRotation,
  type TurnPoint,
  turnPoint,
  type TurnRect,
} from "@notorious/model/blocks";

/**
 * The step Shift snaps a turn to, in degrees (ADR-0105).
 */
export const ROTATE_STEP = 15;

/**
 * How near a square angle, in degrees, a turn without Shift snaps to it.
 */
export const SQUARE_SNAP = 2;

/**
 * How far the rotate handle's middle sits from the block's bottom left corner, along each axis of
 * the block, in screen pixels, so it stays the same size and distance at every zoom.
 */
export const ROTATE_HANDLE_OFFSET = 16;

/**
 * How near the rotate handle's middle, in screen pixels, a press takes it: wider than the
 * `rotate-handle-size` disc drawn (ADR-0418), so the target stays easy to reach.
 */
export const ROTATE_HANDLE_RADIUS = 10;

/**
 * How far outside a corner, in screen pixels, the pointer still starts a turn, as in a design tool.
 */
export const ROTATE_RING = 18;

/**
 * How near the block's middle, in screen pixels, the pointer gives no angle: the angle there is
 * noise, so the turn keeps the last one and a drag through the middle never jumps on its own.
 */
export const DEAD_ZONE = 6;

/**
 * The cursor over the rotate handle and the ring: a curved arrow, with the crosshair where the
 * page cannot draw it.
 */
export const ROTATE_CURSOR = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' " +
  "width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M18 8a8 8 0 1 0 2 6' fill='none' " +
  "stroke='white' stroke-width='4'/%3E%3Cpath d='M18 8a8 8 0 1 0 2 6' fill='none' stroke='black' " +
  "stroke-width='2'/%3E%3Cpath d='M14 8h6V2' fill='none' stroke='black' stroke-width='2'/%3E" +
  '%3C/svg%3E") 12 12, crosshair';

/**
 * The middle of the rotate handle of a block whose box is `rect` turned `degrees`, at `zoom`: off
 * its bottom left corner, turning with it.
 */
export function rotateHandlePoint(rect: TurnRect, degrees: number, zoom: number): TurnPoint {
  const offset = ROTATE_HANDLE_OFFSET / usableZoom(zoom);
  const corner = { x: rect.x - offset, y: rect.y + rect.h + offset };
  return turnPoint(corner, centerOf(rect), degrees);
}

/**
 * Whether a board point starts a turn of a block whose box is `rect` turned `degrees`, at `zoom`:
 * on the rotate handle, or outside the block within ROTATE_RING pixels of one of its corners.
 */
export function startsTurn(
  rect: TurnRect,
  degrees: number,
  point: TurnPoint,
  zoom: number,
): boolean {
  if (![point.x, point.y, rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return false;
  const scale = usableZoom(zoom);
  const handle = rotateHandlePoint(rect, degrees, zoom);
  if (Math.hypot(point.x - handle.x, point.y - handle.y) <= ROTATE_HANDLE_RADIUS / scale) {
    return true;
  }
  // The ring is worked out in the block's own frame, where its corners are the box's.
  const local = turnPoint(point, centerOf(rect), -degrees);
  const inside = local.x >= rect.x && local.x <= rect.x + rect.w && local.y >= rect.y &&
    local.y <= rect.y + rect.h;
  if (inside) return false;
  const reach = ROTATE_RING / scale;
  return [[rect.x, rect.y], [rect.x + rect.w, rect.y], [rect.x, rect.y + rect.h], [
    rect.x + rect.w,
    rect.y + rect.h,
  ]].some(([x = 0, y = 0]) => Math.hypot(local.x - x, local.y - y) <= reach);
}

/**
 * The direction from `center` to `point`, in degrees clockwise from the x axis, or null within
 * `deadZone` board units of the middle, where it is noise.
 */
export function pointerAngle(center: TurnPoint, point: TurnPoint, deadZone: number): number | null {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) <= deadZone) return null;
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

/**
 * The angle a turn shows for `raw` degrees: with Shift the nearest ROTATE_STEP, without it a
 * square angle when within SQUARE_SNAP, or the angle itself; always in (-180, 180].
 */
export function snappedAngle(raw: number, shift: boolean): number {
  if (!Number.isFinite(raw)) return 0;
  if (shift) return normalizeRotation(Math.round(raw / ROTATE_STEP) * ROTATE_STEP);
  const square = Math.round(raw / 90) * 90;
  return normalizeRotation(Math.abs(raw - square) <= SQUARE_SNAP ? square : raw);
}

/**
 * The angle a turn's label reads: whole degrees and a degree sign, `0°` for none.
 */
export function angleLabel(degrees: number): string {
  const whole = Math.round(normalizeRotation(degrees));
  return `${whole === 180 || whole === -180 ? 180 : whole}°`;
}

/**
 * A zoom that can divide: the zoom itself when it is a number above zero, otherwise 1.
 */
function usableZoom(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}
