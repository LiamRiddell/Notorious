/**
 * @module
 * One connector as SVG path data (#187, ADR-0125): what the card layer draws a buried connector
 * with, between the kit's cards. The marks are traced by the same functions that draw a line on
 * the Pixi layer and on the canvas over the cards (`traceLines`, `traceCaps`), in board units, so
 * a connector looks the same wherever it is drawn: its line stroked, its solid caps filled in its
 * color, its open caps filled in the board's color and edged, and its open runs stroked.
 *
 * ```mermaid
 * flowchart LR
 *   GROUP["LineGroup of one path"] --> TRACE["traceLines, traceCaps"]
 *   TRACE --> DATA["Path data: line, solid, hollow, strokes"]
 *   DATA --> SVG["The card layer's svg"]
 * ```
 */
import {
  hasCapPart,
  type LineGroup,
  type PathTarget,
  traceCaps,
  traceLines,
} from "./connectorDrawing.ts";
import type { Rect } from "./camera.ts";

/**
 * A connector's marks as SVG draws them: the path data of its line and of each part of its caps
 * (empty when it has none), the width, color and opacity it is drawn in, whether its runs have
 * round ends, the board's color its open caps are filled with, and the rectangle it covers, all
 * in board units.
 */
export interface LineMarks {
  readonly line: string;
  readonly solid: string;
  readonly hollow: string;
  readonly strokes: string;
  readonly width: number;
  readonly color: string;
  readonly opacity: number;
  readonly round: boolean;
  readonly board: string;
  readonly bounds: Rect;
}

/**
 * A number as path data writes it: at most two decimals (a number too large to scale is written
 * whole), and 0 for one that is not finite, so a broken point never ends the path data early.
 */
export function pathNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  const shown = Number.isFinite(rounded) ? rounded : value;
  return String(Object.is(shown, -0) ? 0 : shown);
}

/**
 * Path data written by the calls a path is traced with.
 */
export class PathData implements PathTarget {
  readonly #parts: string[] = [];

  moveTo(x: number, y: number): void {
    this.#parts.push(`M${pathNumber(x)} ${pathNumber(y)}`);
  }

  lineTo(x: number, y: number): void {
    this.#parts.push(`L${pathNumber(x)} ${pathNumber(y)}`);
  }

  closePath(): void {
    this.#parts.push("Z");
  }

  /**
   * The path data traced so far.
   */
  toString(): string {
    return this.#parts.join("");
  }
}

/**
 * The marks of the lines in `group` (the card layer draws one connector a group), on a board of
 * `board`'s color.
 */
export function lineMarks(group: LineGroup, board: string): LineMarks {
  const { paths } = group;
  const line = new PathData();
  traceLines(line, paths);
  const part = (name: "solid" | "hollow" | "strokes") => {
    if (!hasCapPart(paths, name)) return "";
    const data = new PathData();
    traceCaps(data, paths, name);
    return data.toString();
  };
  return {
    line: line.toString(),
    solid: part("solid"),
    hollow: part("hollow"),
    strokes: part("strokes"),
    width: group.width,
    color: group.color,
    opacity: group.opacity,
    round: group.round === true,
    board,
    bounds: boundsOf(group),
  };
}

/**
 * The rectangle every path of a group covers, or an empty one at the origin for no path.
 */
function boundsOf(group: LineGroup): Rect {
  const [first, ...rest] = group.paths;
  if (first === undefined) return { x: 0, y: 0, w: 0, h: 0 };
  let { x: left, y: top } = first.bounds;
  let right = left + first.bounds.w;
  let bottom = top + first.bounds.h;
  for (const { bounds } of rest) {
    left = Math.min(left, bounds.x);
    top = Math.min(top, bounds.y);
    right = Math.max(right, bounds.x + bounds.w);
    bottom = Math.max(bottom, bounds.y + bounds.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}
