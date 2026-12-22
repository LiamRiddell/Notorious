/**
 * @module
 * The outline of a pen or highlighter line (#167, ADR-0106): the one place the canvas uses
 * perfect-freehand, which turns a line's points, with the pen's pressure, into the polygon that is
 * filled to draw it. Nothing else imports the library; a stroke's drawing, its far tile, the image
 * export and the live line under the pen all ask here. The outline is worked out once per stroke
 * and size and kept, so a pan draws nothing again.
 */
import { getStroke } from "perfect-freehand";

/**
 * One point of a line: where, and the pen's pressure there from 0 to 1.
 */
export interface FreehandPoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

/**
 * How a line is drawn: its width, whether its pressure was measured by a pen (rather than made up
 * from its speed), and whether it is the highlighter's, which keeps one width end to end.
 */
export interface FreehandLine {
  readonly width: number;
  readonly pressure: boolean;
  readonly highlighter: boolean;
  /**
   * Whether the line is finished; a line still being drawn keeps its end round as it grows.
   */
  readonly done: boolean;
}

/**
 * The most outline points kept for one line, so a hostile list can never build a polygon the GPU
 * cannot fill in one go.
 */
const MAX_OUTLINE = 200_000;

/**
 * The outline polygon of a line through `points`, as one flat list of x and y, ready to fill. A
 * single point makes a dot. Points that are not finite are left out, and a width that is not a
 * positive number draws nothing.
 */
export function freehandOutline(
  points: readonly FreehandPoint[],
  line: FreehandLine,
): number[] {
  if (!(line.width > 0) || !Number.isFinite(line.width)) return [];
  const input = points.flatMap((point) =>
    Number.isFinite(point.x) && Number.isFinite(point.y)
      ? [[point.x, point.y, Number.isFinite(point.pressure) ? point.pressure : 0.5]]
      : []
  );
  if (input.length === 0) return [];
  const outline = getStroke(input, {
    size: line.width,
    // The highlighter keeps one width, as a marker does; the pen thins with the pressure it was
    // given, or with its speed when no pen measured any.
    thinning: line.highlighter ? 0 : 0.5,
    smoothing: 0.5,
    streamline: line.done ? 0.2 : 0.5,
    simulatePressure: !line.pressure && !line.highlighter,
    last: line.done,
  });
  const flat: number[] = [];
  for (const [x, y] of outline.slice(0, MAX_OUTLINE)) {
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    flat.push(x, y);
  }
  return flat;
}

/**
 * Whether a line's points carry a pressure a pen measured: any point whose pressure is not the
 * 0.5 kept where a device reports none.
 */
export function measuredPressure(points: readonly FreehandPoint[]): boolean {
  return points.some((point) => point.pressure !== 0.5);
}
