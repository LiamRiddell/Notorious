/**
 * @module
 * The four connection dots a block shows while it is hovered or selected alone (#113), as the
 * reference whiteboard shows them: one 16 screen pixels outside the middle of each side, 8 pixels
 * across, taken by a press within 7 pixels of its middle (a 14 pixel hit area). A block under 24
 * pixels on screen shows none; a frame shows them when it is selected, so it stays easy to click,
 * its top dot above the band its name is drawn in, so a double click on the name renames it rather
 * than pressing the dot. Dragging a dot draws a connector from that side. With the Line tool in
 * hand the block under the pointer shows the same dots, and keeps them while the pointer crosses to
 * one (ADR-0697).
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["Hovered or selected block"] -->|"24 px or more on screen"| DOTS["Four dots outside its sides"]
 *   DOTS -->|"press within 7 px"| DRAG["A connector from that side"]
 * ```
 */
import { CONNECTOR_SIDES, type ConnectorSide } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";

/**
 * How far past a block's selection line its dot sits, in screen pixels: `connection-dot-offset`
 * 20, the reference whiteboard's measured 19 rounded onto the 4 px grid (#1872).
 */
export const DOT_OFFSET = 20;

/**
 * A dot's radius, in screen pixels: an 8 pixel dot.
 */
export const DOT_RADIUS = 4;

/**
 * How near a dot's middle a press takes it, in screen pixels: a 14 pixel hit area.
 */
export const DOT_REACH = 7;

/**
 * The smallest a block is on screen, in pixels across and down, for it to show its dots.
 */
export const DOT_MIN_SIZE = 24;

/**
 * How near a frame's border a dragged connector end takes the frame, in screen pixels (#47). A
 * frame's inside is board, so only its border and its name band take a line, never its middle.
 */
export const CONNECT_EDGE_PIXELS = 12;

/**
 * One connection dot: the side it draws a connector from and where it sits on the board.
 */
export interface ConnectionDot {
  readonly side: ConnectorSide;
  readonly point: Point;
}

/**
 * The dots of a block drawn at `rect` at `zoom`, top, right, bottom, then left; none for a block
 * under DOT_MIN_SIZE pixels on screen, or a rectangle or zoom that is no number. `band` is the
 * height in screen pixels of a name drawn above the block (a frame's), which its top dot clears.
 * `line` is how far outside the block its selection line sits, in screen pixels (ADR-0418): the
 * dots sit DOT_OFFSET past that line, so on a sticky, a shape, a picture or a drawing they stand
 * clear of the line as the reference whiteboard's do, and on a card DOT_OFFSET past its edge.
 */
export function dotsOf(rect: Rect, zoom: number, band = 0, line = 0): ConnectionDot[] {
  const usable = [rect.x, rect.y, rect.w, rect.h, zoom].every(Number.isFinite) && zoom > 0;
  if (!usable || rect.w * zoom < DOT_MIN_SIZE || rect.h * zoom < DOT_MIN_SIZE) return [];
  const away = pastEdge(line) / zoom;
  const above = (pastEdge(line) + usableBand(band)) / zoom;
  const middle = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const points: Readonly<Record<ConnectorSide, Point>> = {
    top: { x: middle.x, y: rect.y - above },
    right: { x: rect.x + rect.w + away, y: middle.y },
    bottom: { x: middle.x, y: rect.y + rect.h + away },
    left: { x: rect.x - away, y: middle.y },
  };
  return CONNECTOR_SIDES.map((side) => ({ side, point: points[side] }));
}

/**
 * How far past a block's edge its dots' middles sit, in screen pixels, its selection line `line`
 * pixels out.
 */
function pastEdge(line: number): number {
  return DOT_OFFSET + (Number.isFinite(line) && line > 0 ? Math.min(line, 64) : 0);
}

/**
 * The height of a name band in screen pixels; 0 for one that is no height.
 */
function usableBand(band: number): number {
  return Number.isFinite(band) && band > 0 ? band : 0;
}

/**
 * Whether a board point is on a block drawn at `rect` or between it and its dots: inside the block
 * grown to the far edge of where a press takes each dot. The Line tool keeps a block's dots up
 * while this holds, so the pointer reaches a dot across the gap before it (ADR-0697). Asked on
 * every move of the pointer, so it allocates nothing.
 */
export function nearDots(rect: Rect, point: Point, zoom: number, band = 0, line = 0): boolean {
  if (!(zoom > 0) || rect.w * zoom < DOT_MIN_SIZE || rect.h * zoom < DOT_MIN_SIZE) return false;
  const away = (pastEdge(line) + DOT_REACH) / zoom;
  const above = away + usableBand(band) / zoom;
  return point.x >= rect.x - away && point.x <= rect.x + rect.w + away &&
    point.y >= rect.y - above && point.y <= rect.y + rect.h + away;
}

/**
 * The side whose dot a press at a board point takes on a block drawn at `rect`, or undefined:
 * within DOT_REACH screen pixels, or `pixels` when that is further (a finger's reach, #233).
 * `band` is the name band its top dot clears and `line` the selection line's offset, as
 * `dotsOf` takes them.
 */
export function dotAt(
  rect: Rect,
  point: Point,
  zoom: number,
  pixels = DOT_REACH,
  band = 0,
  line = 0,
): ConnectorSide | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  const reach = (Number.isFinite(pixels) ? Math.max(pixels, DOT_REACH) : DOT_REACH) / zoom;
  let found: ConnectorSide | undefined;
  let nearest = reach;
  for (const dot of dotsOf(rect, zoom, band, line)) {
    const distance = Math.hypot(dot.point.x - point.x, dot.point.y - point.y);
    if (distance <= nearest) {
      nearest = distance;
      found = dot.side;
    }
  }
  return found;
}
