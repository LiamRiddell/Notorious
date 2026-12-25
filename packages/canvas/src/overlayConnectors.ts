/**
 * @module
 * Selected and hovered connectors as the overlay draws them (#44), over the connectors and the
 * cards: a hovered connector one pixel wider than it is drawn, in the selection blue; a selected
 * one in the selection blue with a handle at each end and each waypoint, drawn by the painter of a
 * block's handles (#1831, ADR-0697). A selected connector has no box and no resize handles. Drawn
 * in screen pixels from the paths in board units.
 *
 * ```mermaid
 * flowchart LR
 *   PATHS["Selected and hovered paths"] --> LINE["Line and caps in the selection blue"]
 *   LINE --> ENDS["Selected: a block's handle at each end"]
 * ```
 */
import type { ConnectorPath, PathPoint } from "@notorious/model/blocks";
import { type CapPart, traceCaps } from "./connectorDrawing.ts";
import type { Camera } from "./camera.ts";
import type { BendHandle } from "./bendHandles.ts";
import { drawRestHandles, type HandleContext, type HandleLook } from "./overlay/overlayShapes.ts";

/**
 * What the overlay draws of the connectors: those selected and the one under the pointer, each
 * at the width its path was worked out at.
 */
export interface OverlayConnectors {
  readonly selected: readonly ConnectorPath[];
  readonly hovered: ConnectorPath | null;
  /**
   * The bend handles of the selected connectors (#102, ADR-0198); none when left out.
   */
  readonly bends?: readonly BendHandle[];
  /**
   * The selected paths that are locked in place (#1099): drawn selected, with no end handles; none
   * when left out.
   */
  readonly locked?: readonly ConnectorPath[];
}

/**
 * How the marks on a line are drawn: the line's color, its end and bend handles, which are a
 * block's (#1831), and the size and edge of the marks in the middle of a stretch, in screen pixels.
 */
export interface LineMarkLook {
  readonly line: string;
  readonly handle: HandleLook;
  readonly stretchSize: number;
  readonly segmentLength: number;
  readonly edge: number;
}

/**
 * The 2D context calls the connector marks draw with.
 */
export interface MarkContext extends HandleContext {
  lineTo(x: number, y: number): void;
  closePath(): void;
  lineCap: CanvasLineCap;
}

/**
 * Where the ends of a selected connector's handles sit, in board units: its start and its tip.
 */
export function endHandles(path: ConnectorPath): readonly [PathPoint, PathPoint] {
  return [path.start, path.end];
}

/**
 * Draws one connector's line and caps in `color`, `width` screen pixels wide: its solid caps
 * filled, its open caps and runs edged.
 */
function drawPath(
  context: MarkContext,
  path: ConnectorPath,
  screen: (point: PathPoint) => PathPoint,
  width: number,
  color: string,
): void {
  // The line through every corner, in screen pixels.
  context.lineWidth = width;
  context.lineCap = "butt";
  context.strokeStyle = color;
  context.fillStyle = color;
  context.beginPath();
  path.line.forEach((point, at) => {
    const shown = screen(point);
    if (at === 0) context.moveTo(shown.x, shown.y);
    else context.lineTo(shown.x, shown.y);
  });
  context.stroke();
  // The caps, traced through the camera: the solid ones filled, the rest edged.
  const target = {
    moveTo: (x: number, y: number) => {
      const point = screen({ x, y });
      context.moveTo(point.x, point.y);
    },
    lineTo: (x: number, y: number) => {
      const point = screen({ x, y });
      context.lineTo(point.x, point.y);
    },
    closePath: () => context.closePath(),
  };
  const parts: readonly [CapPart, "fill" | "stroke"][] = [
    ["solid", "fill"],
    ["hollow", "stroke"],
    ["strokes", "stroke"],
  ];
  for (const [part, how] of parts) {
    if (!path.caps.some((cap) => cap[part].length > 0)) continue;
    context.beginPath();
    traceCaps(target, [path], part);
    if (how === "fill") context.fill();
    else context.stroke();
  }
}

/**
 * The middles of the handles of the frame being drawn, x then y; filled again for each frame, so
 * handles cost no memory however many lines are selected.
 */
const centers: number[] = [];

/**
 * Draws the hovered connector and the selected ones over the board, in the selection blue, with
 * a block's handles at the ends and the waypoints of the selected ones.
 */
export function drawConnectorMarks(
  context: MarkContext,
  marks: OverlayConnectors,
  camera: Camera,
  look: LineMarkLook,
): void {
  const screen = (point: PathPoint) => ({
    x: (point.x - camera.x) * camera.zoom,
    y: (point.y - camera.y) * camera.zoom,
  });
  const drawn = (path: ConnectorPath) => Math.max(1, path.width * camera.zoom);
  const hovered = marks.hovered;
  if (hovered !== null) drawPath(context, hovered, screen, drawn(hovered) + 1, look.line);
  for (const path of marks.selected) drawPath(context, path, screen, drawn(path), look.line);
  const bends = marks.bends ?? [];
  drawSegmentHandles(context, bends, camera, look);
  drawStretchHandles(context, bends, camera, look);
  centers.length = 0;
  for (const path of marks.selected) {
    // A line locked in place is marked but has no end to drag (#1099).
    if (marks.locked?.includes(path) === true) continue;
    addCenter(path.start, camera);
    addCenter(path.end, camera);
  }
  for (const bend of bends) if (bend.kind === "waypoint") addCenter(bend.at, camera);
  drawRestHandles(context, centers, look.handle);
}

/**
 * Adds where `point` is on screen to the handles to draw.
 */
function addCenter(point: PathPoint, camera: Camera): void {
  centers.push((point.x - camera.x) * camera.zoom, (point.y - camera.y) * camera.zoom);
}

/**
 * Draws the handle in the middle of each stretch of the selected connectors (#102): smaller than a
 * waypoint's, filled blue and edged white, so the two read apart at a glance.
 */
function drawStretchHandles(
  context: MarkContext,
  bends: readonly BendHandle[],
  camera: Camera,
  look: LineMarkLook,
): void {
  // Without a stretch nothing is drawn, so a line without bends costs no stroke.
  if (!bends.some((bend) => bend.kind === "stretch")) return;
  const radius = Math.max(look.edge, look.stretchSize - look.edge) / 2;
  context.beginPath();
  for (const bend of bends) {
    if (bend.kind !== "stretch") continue;
    const x = (bend.at.x - camera.x) * camera.zoom, y = (bend.at.y - camera.y) * camera.zoom;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    context.moveTo(x + radius, y);
    context.arc(x, y, radius, 0, Math.PI * 2);
  }
  context.fillStyle = look.line;
  context.fill();
  context.lineWidth = look.edge;
  context.strokeStyle = look.handle.fill;
  context.stroke();
}

/**
 * Draws the handle of each straight piece of a selected elbowed connector (ADR-0198): a short bar
 * along its piece, filled blue and edged white like a stretch's handle, so it reads as a handle
 * that slides the piece sideways rather than one that adds a point.
 */
function drawSegmentHandles(
  context: MarkContext,
  bends: readonly BendHandle[],
  camera: Camera,
  look: LineMarkLook,
): void {
  if (!bends.some((bend) => bend.kind === "segment")) return;
  const half = look.segmentLength / 2;
  context.lineCap = "round";
  context.beginPath();
  for (const bend of bends) {
    if (bend.kind !== "segment") continue;
    const x = (bend.at.x - camera.x) * camera.zoom, y = (bend.at.y - camera.y) * camera.zoom;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    // A level piece (it moves along y) gets a level bar, an upright one an upright bar.
    const dx = bend.axis === "y" ? half : 0;
    const dy = bend.axis === "y" ? 0 : half;
    context.moveTo(x - dx, y - dy);
    context.lineTo(x + dx, y + dy);
  }
  // The same bars twice: the edge's color at the full width, then the blue inside it.
  context.lineWidth = look.stretchSize;
  context.strokeStyle = look.handle.fill;
  context.stroke();
  context.lineWidth = Math.max(look.edge, look.stretchSize - look.edge * 2);
  context.strokeStyle = look.line;
  context.stroke();
}
