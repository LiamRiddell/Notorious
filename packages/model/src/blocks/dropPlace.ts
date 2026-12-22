/**
 * @module
 * Where a block goes at the free end of a line drawn from another block (#118, #528, ADR-0209):
 * the side of the new block facing back along the line, and its box placed with that side's
 * middle on the end. The block picker adds the chosen block here, and the canvas draws its ghost
 * here while the line is dragged over the empty board and while the picker is open, so what the
 * person sees is where the block lands.
 *
 * ```mermaid
 * flowchart LR
 *   START["The start block and its anchor"] --> ORIGIN["Where the line leaves it"]
 *   ORIGIN --> SIDE["The new block's side facing back"]
 *   SIDE --> BOX["Its box, that side's middle on the end"]
 * ```
 */
import type { ConnectorAnchor, ConnectorSide } from "@notorious/protocol";
import { fixedPoint } from "./connectorPath.ts";
import type { OutlinedBlock } from "./shapeGeometry.ts";

/**
 * A point on the board, in board units.
 */
interface DropPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Where a dropped line's block goes: the side facing back along the line and its box.
 */
export interface DropPlace {
  readonly side: ConnectorSide;
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

/**
 * The side of the new block that faces back along the line from `origin` to `point`: its top
 * when the line runs mostly down, its left when it runs mostly right, and so on. A level tie
 * goes to the sides, as a line drawn across reads.
 */
export function facingBackSide(origin: DropPoint, point: DropPoint): ConnectorSide {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "left" : "right";
  return dy >= 0 ? "top" : "bottom";
}

/**
 * Where a block `w` by `h` is held by the middle of its `side`, from its top left corner.
 */
export function sideOrigin(side: ConnectorSide, w: number, h: number): DropPoint {
  switch (side) {
    case "top":
      return { x: w / 2, y: 0 };
    case "bottom":
      return { x: w / 2, y: h };
    case "left":
      return { x: 0, y: h / 2 };
    case "right":
      return { x: w, y: h / 2 };
  }
}

/**
 * Where the line leaves the start block: its anchor's point, or for `auto` its middle.
 */
export function lineOrigin(start: OutlinedBlock, anchor: ConnectorAnchor): DropPoint {
  return fixedPoint(start, anchor) ?? { x: start.x + start.w / 2, y: start.y + start.h / 2 };
}

/**
 * Where a block `size` big goes at `point`, the free end of a line leaving `start` at `anchor`:
 * the side facing back along the line, and the box with that side's middle on the point. Null
 * when a number is not finite or the size is not above zero.
 */
export function dropPlace(
  start: OutlinedBlock,
  anchor: ConnectorAnchor,
  point: DropPoint,
  size: { readonly w: number; readonly h: number },
): DropPlace | null {
  const numbers = [point.x, point.y, size.w, size.h, start.x, start.y, start.w, start.h];
  if (!numbers.every(Number.isFinite) || !(size.w > 0) || !(size.h > 0)) return null;
  const side = facingBackSide(lineOrigin(start, anchor), point);
  const origin = sideOrigin(side, size.w, size.h);
  return {
    side,
    rect: { x: point.x - origin.x, y: point.y - origin.y, w: size.w, h: size.h },
  };
}
