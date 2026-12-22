/// <reference lib="dom" />
/**
 * @module
 * Where a block dragged from the rail will land (#1739, design specification 4.22): the frame under
 * the pointer is tinted, as it is for a card dragged on the board and for files dragged in from
 * another app. The rail's drag knows the board point under the pointer and nothing of the scene, and
 * the board's drop listener knows the scene and nothing of the rail, so they meet on one page
 * event: the drag announces the board point (or none, when it leaves the board or ends), and the
 * listener answers with the same quiet drop the files use, which tints the frame and draws no
 * outline of its own, since the ghost already shows the block.
 *
 * ```mermaid
 * flowchart LR
 *   DRAG["RailDrag over the board at a point"] -->|"announce"| EVENT["page event: board point or none"]
 *   EVENT --> LISTEN["listenForRailDrops"]
 *   LISTEN -->|"show: frameAt(point), quiet"| SCENE["the frame is tinted"]
 * ```
 */
import type { FileDrop, Point } from "@notorious/canvas";

/**
 * The name of the page event a drag from the rail announces its board point with.
 */
export const RAIL_DROP_TARGET_EVENT = "notorious:rail-drop-target";

/**
 * Tells the page the block dragged from the rail is over the board at `point`, or no longer over
 * it for null.
 */
export function announceRailDropTarget(
  page: Pick<Document, "dispatchEvent">,
  point: Point | null,
): void {
  page.dispatchEvent(new CustomEvent<Point | null>(RAIL_DROP_TARGET_EVENT, { detail: point }));
}

/**
 * The board point an announcement carries, or null for none, for anything that is not a pair of
 * finite numbers: a page event is data from outside, so a hostile or broken one is read as none.
 */
export function announcedPoint(event: Event): Point | null {
  if (!(event instanceof CustomEvent)) return null;
  const detail: unknown = event.detail;
  if (typeof detail !== "object" || detail === null) return null;
  const x: unknown = Reflect.get(detail, "x");
  const y: unknown = Reflect.get(detail, "y");
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)
    ? { x, y }
    : null;
}

/**
 * What the listener asks of the board: to show a drop, and which frame lies under a board point.
 */
export interface RailDropPorts {
  ready(): boolean;
  frameAt(point: Point): string | null;
  show(drop: FileDrop | null): void;
}

/**
 * Tints the frame under a block dragged from the rail for as long as the board is on screen; answers
 * the function that stops listening, which also clears the tint.
 */
export function listenForRailDrops(
  page: Pick<Document, "addEventListener" | "removeEventListener">,
  ports: RailDropPorts,
): () => void {
  const listener = (event: Event) => {
    const point = announcedPoint(event);
    if (point === null || !ports.ready()) return ports.show(null);
    ports.show({ point, frame: ports.frameAt(point), quiet: true });
  };
  page.addEventListener(RAIL_DROP_TARGET_EVENT, listener);
  return () => {
    page.removeEventListener(RAIL_DROP_TARGET_EVENT, listener);
    ports.show(null);
  };
}
