/**
 * @module
 * The view with the scene's input (`sceneInput.ts`): panning by a drag, the pinch's least spread
 * (#233), and the view moving when a drag holds the pointer near the board's edge (#1308).
 */
import type { Point } from "./camera.ts";
import type { SceneGesture } from "./selectionReport.ts";
import type { InputContext } from "./inputContext.ts";
import type { Gesture } from "./inputGestures.ts";

/**
 * How close to the board's edge, in screen pixels, a drag starts moving the view.
 */
export const EDGE_ZONE = 32;

/**
 * How fast the view moves at the very edge during a drag, in screen pixels per millisecond.
 */
export const EDGE_SPEED = 0.8;

/**
 * How far apart, in screen pixels, two fingers must be for their spread to zoom: closer than
 * that their distance says too little.
 */
export const PINCH_MIN_DISTANCE = 8;

/**
 * How fast the view moves for a pointer at `position` on an axis of `size` pixels during a
 * drag: nothing away from the edges, rising to EDGE_SPEED at the edge and beyond it, negative
 * towards the start of the axis. Anything that is not finite moves nothing.
 */
export function edgePanSpeed(position: number, size: number): number {
  if (!Number.isFinite(position) || !Number.isFinite(size) || size <= EDGE_ZONE * 2) return 0;
  if (position < EDGE_ZONE) return -EDGE_SPEED * Math.min(1, (EDGE_ZONE - position) / EDGE_ZONE);
  const fromEnd = size - position;
  if (fromEnd < EDGE_ZONE) return EDGE_SPEED * Math.min(1, (EDGE_ZONE - fromEnd) / EDGE_ZONE);
  return 0;
}

/**
 * Starts panning the view from screen point `screen`.
 */
export function startPan(context: InputContext, screen: Point): void {
  context.set({ kind: "pan", last: screen });
  context.setCursor("grabbing");
}

/**
 * Whether the gesture under way scrolls the view at the board's edge: a move, a resize, a
 * marquee, a label slid along its line, and, once they have traveled, a shape or a text box's
 * width being drawn, a lasso's loop, a line's end and a bend handle (#1308). A press that has
 * not traveled never does, so a click near the edge leaves the view where it is. `reported` is
 * the gesture the app last heard of.
 */
export function edgePans(gesture: Gesture, reported: SceneGesture | null): boolean {
  switch (gesture.kind) {
    case "move":
    case "resize":
    case "marquee":
    case "label":
      return true;
    case "draft":
      return gesture.drawn !== null;
    case "lasso":
      return gesture.points.length > 1;
    case "draw":
      return reported === "draw";
    case "connect":
    case "reconnect":
    case "bend":
      return gesture.moved;
    default:
      return false;
  }
}
