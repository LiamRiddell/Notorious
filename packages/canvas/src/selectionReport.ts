/**
 * @module
 * What the scene tells the app about the selection and the gestures (#177), for the context
 * toolbar, which sits above the selection and hides while a gesture runs, as in the reference
 * whiteboard. The scene hands the selection's rectangle on screen to `SelectionFrameReporter` once
 * a frame, after the camera, and the reporter sends it on only when it changed; the gestures report
 * their start and end through `SceneInput`. Neither is board data: the selection is app state, so
 * nothing here is a command or a format change.
 *
 * The rectangle is the selection as it is drawn: the union of the selected blocks' rectangles,
 * raised over a frame's name where that name is drawn above it. The handles are centered on
 * that rectangle's edge and reach 5 pixels past it; the toolbar's 8 pixel growth of its anchor
 * already clears them, so the rectangle leaves them out rather than count them twice (ADR-0050).
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["SceneInput"] -->|"gesture(kind), on start and end"| APP["App: context toolbar"]
 *   SCENE["Scene frame: overlay, camera"] -->|"bounds, name tops"| RECT["selectionScreenRect"]
 *   RECT --> REPORTER["SelectionFrameReporter: only when changed"]
 *   REPORTER -->|"selectionFrame(rect or null)"| APP
 * ```
 */
import { sameRect } from "@notorious/common";
import type { Camera, Rect } from "./camera.ts";

/**
 * A gesture under way, as the app hears of it: blocks being moved or resized, a marquee, the
 * view being dragged, a connector being drawn, a box an add tool draws (#58), or a block being
 * turned by its rotate handle (#97). A press that has not traveled is no gesture yet.
 */
export type SceneGesture = "move" | "resize" | "marquee" | "pan" | "connect" | "draw" | "rotate";

/**
 * Every gesture the scene reports, in the order the app's docs list them.
 */
export const SCENE_GESTURES: readonly SceneGesture[] = Object.freeze([
  "move",
  "resize",
  "marquee",
  "pan",
  "connect",
  "draw",
  "rotate",
]);

/**
 * Whether a number can be drawn: finite.
 */
function finite(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The selection's rectangle on screen, in canvas pixels: `bounds` (the selected blocks' union, in
 * board units) seen through `camera`, its top raised to `nameTop` (a board y) when a name drawn
 * above a selected block reaches higher, and grown by `line` screen pixels on every side where the
 * selection line sits outside the blocks (an outset kind's, ADR-0418), so the rectangle is the
 * selection as drawn and the connection dots sit DOT_OFFSET beyond it on every kind (#1794). Null
 * when there are no bounds or anything is not a finite number, or the zoom is not above 0, so a
 * broken camera never moves the toolbar.
 */
export function selectionScreenRect(
  bounds: Rect | undefined,
  camera: Camera,
  nameTop: number | null,
  line = 0,
): Rect | null {
  if (bounds === undefined || !finite(camera.zoom) || camera.zoom <= 0) return null;
  const numbers = [bounds.x, bounds.y, bounds.w, bounds.h, camera.x, camera.y];
  if (!numbers.every(finite) || bounds.w < 0 || bounds.h < 0) return null;
  const top = nameTop !== null && finite(nameTop) ? Math.min(bounds.y, nameTop) : bounds.y;
  const zoom = camera.zoom;
  const pad = finite(line) && line > 0 ? Math.min(line, 64) : 0;
  const rect = {
    x: (bounds.x - camera.x) * zoom - pad,
    y: (top - camera.y) * zoom - pad,
    w: bounds.w * zoom + pad * 2,
    h: (bounds.y + bounds.h - top) * zoom + pad * 2,
  };
  return [rect.x, rect.y, rect.w, rect.h].every(finite) ? rect : null;
}

/**
 * Sends the selection's rectangle on screen to the app only when it changed since the one sent
 * last. The scene calls it once a frame, so the app hears at most once a frame; a frame in which
 * nothing about the selection or the camera moved sends nothing.
 */
export class SelectionFrameReporter {
  readonly #send: (frame: Rect | null) => void;
  /**
   * The rectangle sent last; null before the first one, which is the selection being empty.
   */
  #last: Rect | null = null;

  constructor(send: (frame: Rect | null) => void) {
    this.#send = send;
  }

  /**
   * Hands `frame` on when it differs from the last one sent; true when it was sent.
   */
  report(frame: Rect | null): boolean {
    if (sameRect(frame, this.#last)) return false;
    this.#last = frame === null ? null : { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
    this.#send(this.#last);
    return true;
  }

  /**
   * The rectangle sent last, or null.
   */
  get last(): Rect | null {
    return this.#last;
  }
}
