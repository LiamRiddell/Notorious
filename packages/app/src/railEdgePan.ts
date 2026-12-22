/**
 * @module
 * The board follows a block carried to its edge (#1739, design specification 4.22): while the ghost
 * is within 48 pixels of the board's edge the view pans toward that edge, faster the nearer the
 * pointer is, so a block can be carried further than the screen shows. It is the same pan the
 * `app.view.pan` command makes, so an agent can make it too; the board shows no other sign, since
 * the board itself moving is one.
 *
 * ```mermaid
 * flowchart LR
 *   POINTER["pointer over the board"] --> BAND["within 48 px of an edge?"]
 *   BAND -->|"no"| NOTHING["no pan"]
 *   BAND -->|"yes"| SPEED["speed from how deep in the band"]
 *   SPEED --> STEP["distance for the frame's time"]
 *   STEP --> PAN["app.view.pan { x, y, unit: pixels }"]
 * ```
 */
import type { PageCall } from "./toolSlots.ts";

/**
 * How near an edge of the board, in pixels, the pointer must be for the view to pan.
 */
export const EDGE_BAND = 48;

/**
 * How fast the view pans with the pointer at the very edge, in pixels a second.
 */
export const EDGE_SPEED = 960;

/**
 * The longest time one frame counts for, in milliseconds, so a frame that was late (a busy page, a
 * tab put to the back) never throws the view a long way.
 */
export const LONGEST_FRAME_MS = 50;

/**
 * A page point.
 */
interface Pixels {
  readonly x: number;
  readonly y: number;
}

/**
 * The edges of the board on the page, in pixels.
 */
export interface EdgeSurface {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * How deep into the band along one axis the pointer is, from 0 at the band's inner side to 1 at the
 * edge, signed by the edge it is near: negative near the start, positive near the end, 0 between.
 * A board narrower than two bands gives each edge half its width.
 */
function depth(at: number, start: number, end: number): number {
  const band = Math.min(EDGE_BAND, Math.max(0, (end - start) / 2));
  if (!(band > 0)) return 0;
  if (at <= start + band) return -Math.min(1, (start + band - at) / band);
  if (at >= end - band) return Math.min(1, (at - (end - band)) / band);
  return 0;
}

/**
 * The velocity the view pans at, in pixels a second, for a pointer at `at` over a board with
 * `surface`'s edges: toward an edge it is near, up to EDGE_SPEED at the edge; nothing for a point
 * that is no point or a board that is not a rectangle.
 */
export function edgePanVelocity(at: Pixels, surface: EdgeSurface): Pixels {
  const numbers = [at.x, at.y, surface.left, surface.right, surface.top, surface.bottom];
  if (!numbers.every(Number.isFinite)) return { x: 0, y: 0 };
  return {
    x: depth(at.x, surface.left, surface.right) * EDGE_SPEED,
    y: depth(at.y, surface.top, surface.bottom) * EDGE_SPEED,
  };
}

/**
 * The distance the view pans in a frame that took `elapsed` milliseconds at `velocity`, in pixels,
 * kept in fractions so a slow pan near the band's inner side still moves; a time that is no time,
 * or negative, pans nothing, and a long one counts as LONGEST_FRAME_MS.
 */
export function edgePanDistance(velocity: Pixels, elapsed: number): Pixels {
  if (!Number.isFinite(elapsed) || elapsed <= 0) return { x: 0, y: 0 };
  const seconds = Math.min(elapsed, LONGEST_FRAME_MS) / 1000;
  return { x: velocity.x * seconds, y: velocity.y * seconds };
}

/**
 * The call that pans the view by `distance`, or none when it is no distance.
 */
export function edgePanCall(distance: Pixels): PageCall | null {
  if (distance.x === 0 && distance.y === 0) return null;
  return { command: "app.view.pan", input: { x: distance.x, y: distance.y, unit: "pixels" } };
}
