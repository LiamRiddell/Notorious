/**
 * @module
 * Selected and hovered connectors as the overlay draws them (#44), over the connectors and the
 * cards: a hovered connector one pixel wider than it is drawn, in the selection blue; a selected
 * one in the selection blue with a white circle, edged in blue, at each end. A selected connector
 * has no box and no resize handles. Drawn in screen pixels from the paths in board units.
 *
 * ```mermaid
 * flowchart LR
 *   PATHS["Selected and hovered paths"] --> LINE["Line and caps in the selection blue"]
 *   LINE --> ENDS["Selected: a white circle at each end"]
 * ```
 */
import type { ConnectorPath, PathPoint } from "@notorious/model/blocks";
import { type CapPart, traceCaps } from "./connectorDrawing.ts";
import type { Camera } from "./camera.ts";
import { type BendHandle, STRETCH_HANDLE_RADIUS, WAYPOINT_HANDLE_RADIUS } from "./bendHandles.ts";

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
 * The radius of a selected connector's end handle, in screen pixels: the reference whiteboard's 10
 * pixel circle.
 */
export const END_HANDLE_RADIUS = 5;

/**
 * The 2D context calls the connector marks draw with.
 */
export interface MarkContext {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  stroke(): void;
  fill(): void;
  lineWidth: number;
  lineCap: CanvasLineCap;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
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
  // The line, in screen pixels.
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
 * Draws the hovered connector and the selected ones over the board, in the selection blue, with
 * white end handles on the selected ones.
 */
export function drawConnectorMarks(
  context: MarkContext,
  marks: OverlayConnectors,
  camera: Camera,
  colors: { readonly line: string; readonly handle: string },
): void {
  const screen = (point: PathPoint) => ({
    x: (point.x - camera.x) * camera.zoom,
    y: (point.y - camera.y) * camera.zoom,
  });
  const drawn = (path: ConnectorPath) => Math.max(1, path.width * camera.zoom);
  const hovered = marks.hovered;
  if (hovered !== null) drawPath(context, hovered, screen, drawn(hovered) + 1, colors.line);
  for (const path of marks.selected) drawPath(context, path, screen, drawn(path), colors.line);
  if (marks.selected.length === 0) return;
  // A line locked in place is marked but has no end to drag (#1099).
  const handled = marks.locked === undefined || marks.locked.length === 0
    ? marks.selected
    : marks.selected.filter((path) => !marks.locked?.includes(path));
  if (handled.length === 0) return;
  // Every end handle in one path: filled white once, then edged in blue once.
  context.beginPath();
  for (const path of handled) {
    for (const end of endHandles(path).map(screen)) {
      context.moveTo(end.x + END_HANDLE_RADIUS, end.y);
      context.arc(end.x, end.y, END_HANDLE_RADIUS, 0, Math.PI * 2);
    }
  }
  context.fillStyle = colors.handle;
  context.fill();
  context.lineWidth = 1.5;
  context.strokeStyle = colors.line;
  context.stroke();
  drawBendHandles(context, marks.bends ?? [], screen, colors);
}

/**
 * Draws the bend handles of the selected connectors (#102): a waypoint's as a white circle edged
 * in blue, as an end's, and a stretch's as a smaller circle filled blue and edged white, so the
 * two read apart at a glance.
 */
function drawBendHandles(
  context: MarkContext,
  bends: readonly BendHandle[],
  screen: (point: PathPoint) => PathPoint,
  colors: { readonly line: string; readonly handle: string },
): void {
  drawSegmentHandles(context, bends, screen, colors);
  for (const kind of ["stretch", "waypoint"] as const) {
    // A kind with no handle draws nothing, so a line without bends costs no stroke.
    if (!bends.some((bend) => bend.kind === kind)) continue;
    const radius = kind === "waypoint" ? WAYPOINT_HANDLE_RADIUS : STRETCH_HANDLE_RADIUS;
    context.beginPath();
    for (const bend of bends) {
      if (bend.kind !== kind) continue;
      const at = screen(bend.at);
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
      context.moveTo(at.x + radius, at.y);
      context.arc(at.x, at.y, radius, 0, Math.PI * 2);
    }
    context.fillStyle = kind === "waypoint" ? colors.handle : colors.line;
    context.fill();
    context.lineWidth = 1.5;
    context.strokeStyle = kind === "waypoint" ? colors.line : colors.handle;
    context.stroke();
  }
}

/**
 * Half the length of a segment handle's bar, in screen pixels.
 */
const SEGMENT_HANDLE_HALF = 6;

/**
 * Draws the segment handles of elbowed connectors (ADR-0198 addendum): a short rounded bar lying
 * along its piece, filled blue and edged white like a stretch's handle, so it reads as a handle
 * that slides the piece sideways rather than one that adds a point.
 */
function drawSegmentHandles(
  context: MarkContext,
  bends: readonly BendHandle[],
  screen: (point: PathPoint) => PathPoint,
  colors: { readonly line: string; readonly handle: string },
): void {
  if (!bends.some((bend) => bend.kind === "segment")) return;
  context.lineCap = "round";
  for (const [width, color] of [[8, colors.handle], [5, colors.line]] as const) {
    context.beginPath();
    for (const bend of bends) {
      if (bend.kind !== "segment") continue;
      const at = screen(bend.at);
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
      // A level piece (it moves along y) gets a level bar, an upright one an upright bar.
      const dx = bend.axis === "y" ? SEGMENT_HANDLE_HALF : 0;
      const dy = bend.axis === "y" ? 0 : SEGMENT_HANDLE_HALF;
      context.moveTo(at.x - dx, at.y - dy);
      context.lineTo(at.x + dx, at.y + dy);
    }
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  }
}

/**
 * The radius of a snap point a dragged end can take, in screen pixels.
 */
export const SNAP_POINT_RADIUS = 4;

/**
 * Draws the points a dragged connector end snaps to (#48): small white circles edged in blue.
 */
export function drawSnapPoints(
  context: MarkContext,
  points: readonly PathPoint[],
  camera: Camera,
  colors: { readonly line: string; readonly handle: string },
): void {
  if (points.length === 0) return;
  context.beginPath();
  for (const point of points) {
    const x = (point.x - camera.x) * camera.zoom;
    const y = (point.y - camera.y) * camera.zoom;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    context.moveTo(x + SNAP_POINT_RADIUS, y);
    context.arc(x, y, SNAP_POINT_RADIUS, 0, Math.PI * 2);
  }
  context.fillStyle = colors.handle;
  context.fill();
  context.lineWidth = 1.5;
  context.strokeStyle = colors.line;
  context.stroke();
}
