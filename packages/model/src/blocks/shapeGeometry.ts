/**
 * @module
 * A block's outline on the board (#53, ADR-0082): a shape's own outline (shapeOutlines.ts) at its
 * size, or the rectangle of every other kind, and what the canvas, the cards and the connectors
 * ask of it: whether a point hits it, where a connector aimed at a point ends on it, and the
 * nearest point of it to a point. Every block is taken as plain data (`OutlinedBlock`), so the
 * canvas's scene blocks and the model's blocks both fit. A size that is not a number above 0 is
 * drawn at 1 by 1, so nothing here throws or answers a coordinate that is not finite.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["{ kind, x, y, w, h, style }"] --> OUTLINE["outlineOf: a shape's outline,<br/>any other kind's rectangle"]
 *   OUTLINE --> HITS["outlineHits: inside or within reach"]
 *   OUTLINE --> ATTACH["outlineAttach: where the ray from the middle leaves it"]
 *   OUTLINE --> NEAREST["nearestOnOutline"]
 *   OUTLINE --> DRAWN["Canvas polygon, card's SVG path, image export"]
 * ```
 */
import { ellipsePath, roundedRectanglePath } from "./arcPaths.ts";
import { SHAPE_TYPES, type ShapeType } from "@notorious/protocol";
import { type GeometryPoint, type OutlinePoints, outlinePoints } from "./shapeOutlines.ts";

export type { GeometryPoint, GeometryRect } from "./shapeOutlines.ts";

/**
 * A block as its outline needs it: its kind, its place and size, and its style, of which only a
 * shape's outline (`shape`) and corners (`cornerRadius`) are read.
 */
export interface OutlinedBlock {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly style?: unknown;
  /**
   * How far the block is turned, in degrees clockwise about its middle (ADR-0104); its box above
   * is unturned.
   */
  readonly rotation?: number;
  /**
   * Whether a shape is mirrored left to right and top to bottom about its middle (ADR-0218): its
   * outline, its inner lines and its text box mirror with it, so a press, a connector end and its
   * drawing all follow the mirrored outline. Its box above is the same either way.
   */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
}

/**
 * An outline at one size, in the block's own coordinates (0 to its width, 0 to its height): its
 * edge as a polygon, closed unless the outline is a stroke (a brace); the open lines drawn inside
 * it; the box its text sits in; and both as SVG path data, which a card and the image export draw.
 */
export interface ShapeOutline extends OutlinePoints {
  readonly path: string;
  readonly detailPath: string;
}

/**
 * The corners a round rectangle and a callout have when the style sets none, in board units:
 * the reference whiteboard's.
 */
export const ROUND_CORNER_RADIUS = 12;

/**
 * How many outlines are kept made, by outline and size, before the oldest are made again.
 */
const KEPT_OUTLINES = 4096;

/**
 * The outlines made, by outline, size and radius, oldest first.
 */
const MADE = new Map<string, ShapeOutline>();

/**
 * The outline names, for names from outside: a `Map` to the typed name, so a prototype word is
 * no outline and a name is found in one lookup, not a walk of the 30 (#3212).
 */
const SHAPE_NAMES: ReadonlyMap<string, ShapeType> = new Map(
  SHAPE_TYPES.map((name): [string, ShapeType] => [name, name]),
);

/**
 * A side drawn: the side itself when it is a finite number above 0, otherwise 1.
 */
function side(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/**
 * A number with at most two decimals, as SVG path data writes it.
 */
function short(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * SVG path data for a line through `points`, closed with `Z` when asked.
 */
export function pathData(points: readonly GeometryPoint[], closed: boolean): string {
  if (points.length === 0) return "";
  const steps = points.map((each, index) =>
    `${index === 0 ? "M" : "L"}${short(each.x)} ${short(each.y)}`
  );
  return `${steps.join(" ")}${closed ? " Z" : ""}`;
}

/**
 * `points` mirrored in a box `w` by `h`: left to right with `flipX`, top to bottom with `flipY`
 * (ADR-0218), the polygon, the inner lines and the text box alike; as they are with neither.
 */
function mirroredPoints(
  points: OutlinePoints,
  w: number,
  h: number,
  flipX: boolean,
  flipY: boolean,
): OutlinePoints {
  if (!flipX && !flipY) return points;
  const mirror = (at: GeometryPoint): GeometryPoint => ({
    x: flipX ? w - at.x + 0 : at.x,
    y: flipY ? h - at.y + 0 : at.y,
  });
  const box = points.textBox;
  return {
    polygon: points.polygon.map(mirror),
    closed: points.closed,
    details: points.details.map((line) => line.map(mirror)),
    textBox: {
      x: flipX ? w - box.x - box.w + 0 : box.x,
      y: flipY ? h - box.y - box.h + 0 : box.y,
      w: box.w,
      h: box.h,
    },
  };
}

/**
 * The outline's path as true arcs when it is a curve (an ellipse, a rectangle's rounded corners), or
 * the empty string when its polygon is its path (#1825). A mirrored ellipse or rectangle is the
 * same path, so the flips do not matter here.
 */
function truePath(
  ellipse: boolean,
  shape: ShapeType,
  w: number,
  h: number,
  radius: number,
): string {
  if (ellipse) return ellipsePath(w, h);
  if (shape === "rectangle" || shape === "round_rectangle") {
    return radius > 0 ? roundedRectanglePath(w, h, radius) : "";
  }
  return "";
}

/**
 * The outline of `shape` at `w` by `h` board units with corners of `radius` (a rectangle's, a
 * round rectangle's and a callout's), mirrored left to right with `flipX` and top to bottom with
 * `flipY` (ADR-0218), made once per outline, size and flip and kept.
 */
export function shapeOutline(
  shape: ShapeType,
  w: number,
  h: number,
  radius = 0,
  flipX = false,
  flipY = false,
): ShapeOutline {
  const width = side(w);
  const height = side(h);
  const corners = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const mirrored = `${flipX === true ? "x" : ""}${flipY === true ? "y" : ""}`;
  const key = `${shape} ${width} ${height} ${corners} ${mirrored}`;
  const known = MADE.get(key);
  if (known !== undefined) return known;
  const upright = outlinePoints(shape, width, height, corners);
  const points = mirroredPoints(upright, width, height, flipX === true, flipY === true);
  const made: ShapeOutline = Object.freeze({
    ...points,
    path: truePath(upright.ellipse === true, shape, width, height, corners) ||
      pathData(points.polygon, points.closed),
    detailPath: points.details.map((line) => pathData(line, false)).join(" "),
  });
  // The oldest outline goes first when the cache is full; a board rarely holds that many sizes.
  if (MADE.size >= KEPT_OUTLINES) {
    const [oldest] = MADE.keys();
    if (oldest !== undefined) MADE.delete(oldest);
  }
  MADE.set(key, made);
  return made;
}

/**
 * A style's field, read without reaching anything inherited.
 */
function styleField(style: unknown, field: string): unknown {
  if (typeof style !== "object" || style === null || !Object.hasOwn(style, field)) return null;
  return Reflect.get(style, field);
}

/**
 * The outline a block's style names: its own when it is one of the 30, a rectangle otherwise.
 */
export function outlineNameOf(style: unknown): ShapeType {
  const named = styleField(style, "shape");
  return typeof named === "string" ? SHAPE_NAMES.get(named) ?? "rectangle" : "rectangle";
}

/**
 * The corners a shape is drawn with: its style's radius, or a round rectangle's and a callout's
 * own, 12 units, or none.
 */
export function cornerRadiusOf(shape: ShapeType, style: unknown): number {
  const set = styleField(style, "cornerRadius");
  if (typeof set === "number" && Number.isFinite(set) && set >= 0) return set;
  const rounded = shape === "round_rectangle" || shape === "wedge_round_rectangle_callout";
  return rounded ? ROUND_CORNER_RADIUS : 0;
}

/**
 * A block's outline in its own coordinates: a shape's, from its style and mirrored as it is
 * flipped (ADR-0218), or the rectangle of any other kind.
 */
export function outlineOf(block: OutlinedBlock): ShapeOutline {
  if (block.kind !== "shape") return shapeOutline("rectangle", block.w, block.h);
  const shape = outlineNameOf(block.style);
  const radius = cornerRadiusOf(shape, block.style);
  return shapeOutline(shape, block.w, block.h, radius, block.flipX === true, block.flipY === true);
}

/**
 * A point in a block's own coordinates.
 */
function local(block: OutlinedBlock, at: GeometryPoint): GeometryPoint {
  const x = Number.isFinite(block.x) ? block.x : 0;
  const y = Number.isFinite(block.y) ? block.y : 0;
  return { x: at.x - x, y: at.y - y };
}

/**
 * A point in a block's own coordinates on the board.
 */
function onBoard(block: OutlinedBlock, at: GeometryPoint): GeometryPoint {
  const x = Number.isFinite(block.x) ? block.x : 0;
  const y = Number.isFinite(block.y) ? block.y : 0;
  return { x: at.x + x, y: at.y + y };
}

/**
 * Whether a point lies inside a closed polygon (even-odd rule).
 */
export function insidePolygon(polygon: readonly GeometryPoint[], at: GeometryPoint): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; index++) {
    const start = polygon[index];
    const end = polygon[previous];
    previous = index;
    if (start === undefined || end === undefined || (start.y > at.y) === (end.y > at.y)) continue;
    const crossing = start.x + ((at.y - start.y) * (end.x - start.x)) / (end.y - start.y);
    if (at.x < crossing) inside = !inside;
  }
  return inside;
}

/**
 * The nearest point to `at` on the segment from `start` to `end`.
 */
function nearestOnSegment(
  start: GeometryPoint,
  end: GeometryPoint,
  at: GeometryPoint,
): GeometryPoint {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  const projected = ((at.x - start.x) * dx + (at.y - start.y) * dy) / length;
  const along = length > 0 ? Math.min(1, Math.max(0, projected)) : 0;
  return { x: start.x + dx * along, y: start.y + dy * along };
}

/**
 * Each edge of an outline: its polygon's segments, and the closing one when it is closed.
 */
function* edges(outline: OutlinePoints): Generator<readonly [GeometryPoint, GeometryPoint]> {
  const polygon = outline.polygon;
  for (let index = 1; index < polygon.length; index++) {
    const start = polygon[index - 1];
    const end = polygon[index];
    if (start !== undefined && end !== undefined) yield [start, end];
  }
  const first = polygon[0];
  const last = polygon.at(-1);
  if (outline.closed && first !== undefined && last !== undefined) yield [last, first];
}

/**
 * The nearest point of an outline's edge to `at`, both in the block's own coordinates.
 */
function nearestEdgePoint(outline: OutlinePoints, at: GeometryPoint): GeometryPoint {
  let best: GeometryPoint = outline.polygon[0] ?? { x: 0, y: 0 };
  let distance = Number.POSITIVE_INFINITY;
  for (const [start, end] of edges(outline)) {
    const candidate = nearestOnSegment(start, end, at);
    const away = Math.hypot(candidate.x - at.x, candidate.y - at.y);
    if (away < distance) {
      distance = away;
      best = candidate;
    }
  }
  return best;
}

/**
 * Whether a board point hits a block: inside its outline or within `tolerance` board units of its
 * edge (the canvas passes 4 screen pixels in board units). A brace, a stroke, is hit anywhere in
 * its box, since its line alone is too thin to take. A point that is not finite hits nothing.
 */
export function outlineHits(block: OutlinedBlock, at: GeometryPoint, tolerance: number): boolean {
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return false;
  const reach = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : 0;
  const outline = outlineOf(block);
  const point = local(block, at);
  if (!outline.closed) {
    const w = side(block.w);
    const h = side(block.h);
    return point.x >= -reach && point.y >= -reach && point.x <= w + reach && point.y <= h + reach;
  }
  if (insidePolygon(outline.polygon, point)) return true;
  const edge = nearestEdgePoint(outline, point);
  return Math.hypot(edge.x - point.x, edge.y - point.y) <= reach;
}

/**
 * How far along the ray from `origin` in `direction` it crosses the segment from `start` to
 * `end`, in lengths of `direction`, or null when it does not.
 */
function rayCrossing(
  origin: GeometryPoint,
  direction: GeometryPoint,
  start: GeometryPoint,
  end: GeometryPoint,
): number | null {
  const ex = end.x - start.x;
  const ey = end.y - start.y;
  const denominator = direction.x * ey - direction.y * ex;
  if (Math.abs(denominator) < 1e-12) return null;
  const along = ((start.x - origin.x) * ey - (start.y - origin.y) * ex) / denominator;
  const onEdge = ((start.x - origin.x) * direction.y - (start.y - origin.y) * direction.x) /
    denominator;
  return along >= 0 && onEdge >= -1e-9 && onEdge <= 1 + 1e-9 ? along : null;
}

/**
 * Where a connector aimed at `toward` ends on a block, on the board: where the ray from the
 * block's middle towards `toward` last leaves its outline, so a star's or a cross's dent never
 * catches it. A `toward` at the middle, or one that is not finite, ends at the top middle of the
 * outline. A brace ends on its box.
 */
export function outlineAttach(block: OutlinedBlock, toward: GeometryPoint): GeometryPoint {
  const outline = block.kind === "shape" && !outlineOf(block).closed
    ? shapeOutline("rectangle", block.w, block.h)
    : outlineOf(block);
  const middle = { x: side(block.w) / 2, y: side(block.h) / 2 };
  const target = local(block, toward);
  let direction = { x: target.x - middle.x, y: target.y - middle.y };
  const usable = Number.isFinite(direction.x) && Number.isFinite(direction.y) &&
    Math.hypot(direction.x, direction.y) > 1e-9;
  if (!usable) direction = { x: 0, y: -1 };
  let farthest: number | null = null;
  for (const [start, end] of edges(outline)) {
    const crossing = rayCrossing(middle, direction, start, end);
    if (crossing !== null && (farthest === null || crossing > farthest)) farthest = crossing;
  }
  if (farthest === null) return onBoard(block, nearestEdgePoint(outline, middle));
  return onBoard(block, {
    x: middle.x + direction.x * farthest,
    y: middle.y + direction.y * farthest,
  });
}

/**
 * The nearest point of a block's outline to a board point, on the board: where a connector end
 * dragged along a shape stays. A point that is not finite answers the top middle.
 */
export function nearestOnOutline(block: OutlinedBlock, at: GeometryPoint): GeometryPoint {
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) {
    return outlineAttach(block, { x: Number.NaN, y: Number.NaN });
  }
  return onBoard(block, nearestEdgePoint(outlineOf(block), local(block, at)));
}
