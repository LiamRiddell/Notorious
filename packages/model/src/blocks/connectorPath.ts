/**
 * @module
 * Where a connector runs (#41, ADR-0083): from the point its `from` end attaches to its block to
 * the point its `to` end attaches, with the cap each end takes (connectorCaps.ts, ADR-0100) sized
 * from the line's width.
 * One pure function every drawing of a connector reads (the canvas below and above the card
 * level, and an image export), so a connector looks the same wherever it is drawn. A side's end
 * sits at that side's middle, an exact end at its fractions of the block, a free end where it is
 * given, and an `auto` end where the line toward the other end leaves its block: toward the
 * other end's point when that end is fixed, toward the other block's middle when both are
 * `auto` (the reference whiteboard's center to center connection). Every end sits on its block's
 * outline (shapeGeometry.ts, #53): a side's middle is where the line from the block's middle
 * towards that side leaves the outline, and an exact point is moved to the nearest point of the
 * outline. A path with no length, or two `auto` ends on blocks that overlap so the line would run
 * backwards, is no path, and nothing is drawn.
 *
 * ```mermaid
 * flowchart LR
 *   ENDS["Ends: a block and an anchor, or a free point"] --> FIXED["Fixed points: side middles, fractions, free"]
 *   FIXED --> AUTO["Auto ends: where the line toward the other end leaves the block"]
 *   AUTO --> PATH["Start, tip, angles"]
 *   PATH --> HEAD["A cap at each end from the width; the line stops inside each"]
 * ```
 */
import { centerOf } from "@notorious/common";
import type { BorderStyle, ConnectorAnchor, ConnectorCap, LineShape } from "@notorious/protocol";
import { lineRuns } from "./lineDashes.ts";
import { nearestOnOutline, outlineAttach, type OutlinedBlock } from "./shapeGeometry.ts";
import { type CapDrawing, placeCap } from "./connectorCaps.ts";
import { turnedBounds, turnPoint, turns } from "./turning.ts";
import { type AxisWay, type ElbowEnd, nearestWay, routeAmong } from "./elbowRoute.ts";
import { curveControls, type CurveWay, flattenCurve } from "./curveRoute.ts";
import { cleanWaypoints, elbowThrough, splineControls } from "./waypointRoute.ts";

export { arrowLength, type CapDrawing, type CapPoint, placeCap } from "./connectorCaps.ts";

/**
 * A point on the board, in board units.
 */
export interface PathPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A block's rectangle on the board, in board units.
 */
export interface PathRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * One end of a connector as a path reads it: attached to a block, where it is drawn, at an
 * anchor, or free at a point (a line being drawn, whose end follows the pointer).
 */
export type PathEnd =
  | { readonly block: OutlinedBlock; readonly anchor: ConnectorAnchor }
  | { readonly point: PathPoint };

/**
 * The caps on a connector's two ends, by the reference whiteboard's names (ADR-0100), and how its
 * line is drawn: solid when left out, dashed or dotted (#96).
 */
export interface PathCaps {
  readonly startCap: ConnectorCap;
  readonly endCap: ConnectorCap;
  readonly stroke?: BorderStyle;
}

/**
 * Where a connector's two ends are and the corners it turns at between them (an elbowed line's,
 * #57; none for a straight one), which do not depend on the width it is drawn at.
 */
export interface ConnectorEnds {
  readonly start: PathPoint;
  readonly end: PathPoint;
  readonly via: readonly PathPoint[];
  /**
   * A curved line's Bezier control points (#85, ADR-0197), two for each segment between its ends
   * and its waypoints (ADR-0198); left out for a straight or an elbowed one.
   */
  readonly controls?: CurveControls;
  /**
   * Whether `via` are waypoints a straight line turns at with sharp corners (ADR-0198), where an
   * elbowed line's corners are rounded; left out for any other line.
   */
  readonly sharp?: true;
}

/**
 * A curve's control points: two for each segment between its ends and its waypoints, so at least
 * two.
 */
export type CurveControls = readonly [PathPoint, PathPoint, ...PathPoint[]];

/**
 * The length of a step `(dx, dy)`: a square root, as `Math.hypot` costs a hub of 10,000 lines a few
 * milliseconds a frame, and `Math.hypot` itself only where the squares would overflow, which no
 * board coordinate comes near but a hostile number does.
 */
function span(dx: number, dy: number): number {
  const squared = dx * dx + dy * dy;
  return squared < Number.MAX_VALUE ? Math.sqrt(squared) : Math.hypot(dx, dy);
}

/**
 * No corners: a straight line.
 */
const STRAIGHT: readonly PathPoint[] = Object.freeze([]);

/**
 * The radius an elbowed line's corners are rounded to, in board units: six pixels at 100%.
 */
export const CORNER_RADIUS = 6;

/**
 * How many straight pieces a rounded corner is drawn with.
 */
const CORNER_STEPS = 3;

/**
 * A connector's caps when it names none: no start cap and an arrowhead at the end.
 */
export const DEFAULT_CAPS: PathCaps = Object.freeze({ startCap: "none", endCap: "stealth" });

/**
 * What a clipping frame (#1102) left of a connector's path: the path as it ran before it was
 * cut, and the rectangles it is cut to. A path carrying it draws, hits and flows only where it
 * lies inside one of the rectangles; its labels sit on `whole`, so a cut never slides one.
 */
export interface PathClip {
  /**
   * The drawn line before the cut.
   */
  readonly whole: readonly PathPoint[];
  /**
   * The rectangles that show it, in board units: a point of the path shows inside any of them.
   */
  readonly rects: readonly PathRect[];
}

/**
 * Where a connector runs and how its caps sit, all in board units.
 */
export interface ConnectorPath {
  /**
   * Where the line leaves its `from` end.
   */
  readonly start: PathPoint;
  /**
   * Where it meets its `to` end.
   */
  readonly end: PathPoint;
  /**
   * Where the drawn line starts and stops, inside the caps, so a wide line never pokes through
   * one.
   */
  readonly lineStart: PathPoint;
  readonly lineEnd: PathPoint;
  /**
   * The corners it turns at between `start` and `end`, before they are rounded: none for a
   * straight line, whose waypoints (ADR-0198) are its corners, sharp; a curved line's waypoints
   * are the points its curve passes through. A path is worked out again at another width from its
   * ends and these.
   */
  readonly via: readonly PathPoint[];
  /**
   * A curved line's Bezier control points (#85), two for each segment between its ends and its
   * waypoints; left out for a straight or an elbowed one. A path is worked out again at another
   * width from its ends, `via` and these.
   */
  readonly controls?: CurveControls;
  /**
   * Whether `via` are waypoints a straight line turns at with sharp corners (ADR-0198); left out
   * for any other line.
   */
  readonly sharp?: true;
  /**
   * The drawn line from `lineStart` to `lineEnd` through every corner, an elbowed line's rounded
   * (#57): two points for a straight line.
   */
  readonly line: readonly PathPoint[];
  /**
   * The stretches of a dashed or dotted line drawn between them, four numbers a run
   * (`x0, y0, x1, y1`), one per dash or dot (#96); null for a solid line, drawn whole.
   */
  readonly runs: Float64Array | null;
  /**
   * How each end's cap is drawn, the start's first; an end with no cap has none.
   */
  readonly caps: readonly CapDrawing[];
  /**
   * The width it was worked out at, in board units: what its line is drawn at.
   */
  readonly width: number;
  /**
   * The direction the line runs into its end, in radians from the x axis.
   */
  readonly angle: number;
  /**
   * The rectangle the line and its caps cover, half the width wider on each side.
   */
  readonly bounds: PathRect;
  /**
   * Set when a clipping frame cut the path (#1102): `start`, `end`, `line`, `runs`, `caps` and
   * `bounds` then describe only what shows, and this holds what was cut away; left out for a
   * path that shows whole.
   */
  readonly clip?: PathClip;
}

/**
 * The width a connector is drawn at when it names none, in board units (#109 adds a width per
 * connector).
 */
export const CONNECTOR_WIDTH = 2;

/**
 * The narrowest a connector is drawn on screen, in pixels, however far out the view is.
 */
export const MIN_SCREEN_WIDTH = 1;

/**
 * Paths shorter than this, in board units, are no path.
 */
const SHORTEST = 1e-6;

/**
 * The width to draw a connector `width` board units wide at `zoom`, in board units: its own,
 * or as wide as one pixel on screen when that is wider, so a line never thins out of sight. A
 * zoom that is no number above zero draws the width as it is.
 */
export function drawnWidth(width: number, zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return width;
  return Math.max(width, MIN_SCREEN_WIDTH / zoom);
}

/**
 * Whether a block's outline is its box: every kind but a shape. Its points are worked out on the
 * box directly, with no outline built, so routing 10,000 connectors fits a frame (#52).
 */
function boxOutline(block: OutlinedBlock): boolean {
  return block.kind !== "shape";
}

/**
 * Where the line from a box's middle towards `toward` crosses its edge, or its top middle when
 * `toward` is the middle, as `outlineAttach` answers for a box.
 */
function boxExit(block: OutlinedBlock, toward: PathPoint): PathPoint {
  const middle = { x: block.x + block.w / 2, y: block.y + block.h / 2 };
  const dx = toward.x - middle.x;
  const dy = toward.y - middle.y;
  if (span(dx, dy) <= 1e-9) return { x: middle.x, y: block.y };
  // The ray leaves through whichever pair of sides it reaches first.
  const across = dx === 0 ? Infinity : block.w / 2 / Math.abs(dx);
  const down = dy === 0 ? Infinity : block.h / 2 / Math.abs(dy);
  const scale = Math.min(across, down);
  return { x: middle.x + dx * scale, y: middle.y + dy * scale };
}

/**
 * The nearest point of a box's edge to a point inside or on it, as `nearestOnOutline` answers.
 */
function boxNearest(block: OutlinedBlock, at: PathPoint): PathPoint {
  const x = Math.min(block.x + block.w, Math.max(block.x, at.x));
  const y = Math.min(block.y + block.h, Math.max(block.y, at.y));
  const distances = [y - block.y, block.x + block.w - x, block.y + block.h - y, x - block.x];
  const nearest = Math.min(...distances);
  if (nearest === distances[0]) return { x, y: block.y };
  if (nearest === distances[1]) return { x: block.x + block.w, y };
  if (nearest === distances[2]) return { x, y: block.y + block.h };
  return { x: block.x, y };
}

/**
 * Where a connector aimed at `toward` leaves a block's outline. A turned block (ADR-0104) is worked
 * out upright, the aim turned back into its frame and the answer turned with it.
 */
function attach(block: OutlinedBlock, toward: PathPoint): PathPoint {
  const degrees = block.rotation;
  if (turns(degrees)) {
    const middle = centerOf(block);
    const upright = { ...block, rotation: 0 };
    return turnPoint(attach(upright, turnPoint(toward, middle, -degrees)), middle, degrees);
  }
  return boxOutline(block) ? boxExit(block, toward) : outlineAttach(block, toward);
}

/**
 * The nearest point of a block's outline to a point.
 */
function nearestOnEdge(block: OutlinedBlock, at: PathPoint): PathPoint {
  return boxOutline(block) ? boxNearest(block, at) : nearestOnOutline(block, at);
}

/**
 * The point a fixed anchor names on a block's outline: where the line from its middle towards a
 * side's middle leaves the outline, or the outline's nearest point to the fractions of its box.
 * Null for `auto`, which depends on the other end. A turned block's sides turn with it (ADR-0104):
 * its top is the side drawn on top before it turned.
 */
export function fixedPoint(block: OutlinedBlock, anchor: ConnectorAnchor): PathPoint | null {
  const degrees = block.rotation;
  if (turns(degrees)) {
    const point = fixedPoint({ ...block, rotation: 0 }, anchor);
    return point === null ? null : turnPoint(point, centerOf(block), degrees);
  }
  const { x, y, w, h } = block;
  switch (anchor) {
    case "auto":
      return null;
    case "top":
      return attach(block, { x: x + w / 2, y });
    case "right":
      return attach(block, { x: x + w, y: y + h / 2 });
    case "bottom":
      return attach(block, { x: x + w / 2, y: y + h });
    case "left":
      return attach(block, { x, y: y + h / 2 });
    default:
      return nearestOnEdge(block, { x: x + anchor.x * w, y: y + anchor.y * h });
  }
}

/**
 * Where an end is fixed without the other end: its free point, its anchor's point, or null for
 * an `auto` end.
 */
function fixedEnd(end: PathEnd): PathPoint | null {
  return "point" in end ? end.point : fixedPoint(end.block, end.anchor);
}

/**
 * What an `auto` end aims at: the other end's point when it is fixed, otherwise the other
 * block's middle.
 */
function aimOf(other: PathEnd, otherFixed: PathPoint | null): PathPoint {
  if (otherFixed !== null) return otherFixed;
  return "point" in other ? other.point : centerOf(other.block);
}

/**
 * Whether two rectangles overlap with some area.
 */
function overlap(one: PathRect, other: PathRect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

/**
 * Whether every number a path reads is finite.
 */
function finiteEnd(end: PathEnd): boolean {
  const values = "point" in end
    ? [end.point.x, end.point.y]
    : [end.block.x, end.block.y, end.block.w, end.block.h];
  return values.every(Number.isFinite);
}

/**
 * Where a connector from `from` to `to` runs, drawn `width` board units wide (`drawnWidth`) and
 * bent through `waypoints` (ADR-0198), or null when it has no length, when two `auto` ends sit on overlapping blocks, or when a number
 * is not finite.
 */
export function connectorPath(
  from: PathEnd,
  to: PathEnd,
  width: number,
  caps: PathCaps = DEFAULT_CAPS,
  shape: LineShape = "straight",
  waypoints: readonly PathPoint[] = STRAIGHT,
): ConnectorPath | null {
  if (!Number.isFinite(width) || width <= 0) return null;
  const ends = connectorEnds(from, to, shape, waypoints);
  return ends === null
    ? null
    : pathBetween(ends.start, ends.end, width, caps, ends.via, ends.controls, ends.sharp === true);
}

/**
 * Where a connector from `from` to `to` leaves its `from` end and meets its `to` end, which
 * does not depend on the width it is drawn at, so a canvas can keep the ends while only the zoom
 * changes (#159); null when it has no length, when two `auto` ends sit on overlapping blocks, or
 * when a number is not finite.
 */
export function connectorEnds(
  from: PathEnd,
  to: PathEnd,
  shape: LineShape = "straight",
  waypoints: readonly PathPoint[] = STRAIGHT,
): ConnectorEnds | null {
  if (!finiteEnd(from) || !finiteEnd(to)) return null;
  if (shape === "elbowed") return elbowEnds(from, to, waypoints);
  const fromFixed = fixedEnd(from);
  const toFixed = fixedEnd(to);
  // Two auto ends on blocks that overlap would draw a line running back into both.
  if (waypoints.length === 0 && fromFixed === null && toFixed === null) {
    if ("block" in from && "block" in to && overlap(from.block, to.block)) return null;
  }
  // An auto end aims at the waypoint nearest it along the line, else at the other end.
  const firstSpot = waypoints.find((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  const lastSpot = waypoints.findLast((point) =>
    Number.isFinite(point.x) && Number.isFinite(point.y)
  );
  const start = fromFixed ??
    ("block" in from ? attach(from.block, firstSpot ?? aimOf(to, toFixed)) : from.point);
  const end = toFixed ??
    ("block" in to ? attach(to.block, lastSpot ?? aimOf(from, fromFixed)) : to.point);
  const via = cleanWaypoints(start, end, waypoints);
  const length = span(end.x - start.x, end.y - start.y);
  if (via.length === 0 && !(length > SHORTEST)) return null;
  const sharp = via.length === 0 ? {} : { sharp: true } as const;
  if (shape !== "curved") return { start, end, via: via.length === 0 ? STRAIGHT : via, ...sharp };
  const controls = via.length === 0
    ? curveControls(start, endWay(from, start), end, endWay(to, end))
    : splineControls(start, endWay(from, start), via, end, endWay(to, end));
  return controls === null
    ? null
    : { start, end, via: via.length === 0 ? STRAIGHT : via, controls };
}

/**
 * The way a curved line leaves an end on a block (#85): straight out of the side its anchor names,
 * or of the side `point` lies on for an `auto` end, turned with a turned block (ADR-0104). Null
 * for a free end, which leaves toward the other end.
 */
function endWay(end: PathEnd, point: PathPoint): CurveWay | null {
  if ("point" in end) return null;
  const { block, anchor } = end;
  let side: keyof typeof SIDE_WAYS;
  if (anchor === "auto") {
    const upright = turns(block.rotation)
      ? turnPoint(point, centerOf(block), -block.rotation)
      : point;
    const middle = centerOf(block);
    // Compared as shares of the box, so a wide block's top is not mistaken for its side.
    const way = nearestWay(
      (upright.x - middle.x) / Math.max(block.w, 1e-9),
      (upright.y - middle.y) / Math.max(block.h, 1e-9),
    );
    side = way.x < 0 ? "left" : way.x > 0 ? "right" : way.y < 0 ? "top" : "bottom";
  } else {
    side = typeof anchor === "string" ? anchor : nearestSide(anchor);
  }
  const way = SIDE_WAYS[side];
  return turns(block.rotation) ? turnPoint(way, { x: 0, y: 0 }, block.rotation) : way;
}

/**
 * The sides of a block, by the way out of each in the block's own frame.
 */
const SIDE_WAYS = Object.freeze(
  {
    top: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
  } as const,
);

/**
 * The way out of a block's side on the board: its side's way turned with the block (ADR-0104),
 * then the axis nearest it, since an elbowed line runs along the axes.
 */
function sideWay(block: OutlinedBlock, side: keyof typeof SIDE_WAYS): AxisWay {
  const way = SIDE_WAYS[side];
  const degrees = block.rotation;
  if (!turns(degrees)) return way;
  const turned = turnPoint(way, { x: 0, y: 0 }, degrees);
  return nearestWay(turned.x, turned.y);
}

/**
 * The side a point given as fractions of a box lies nearest: the top when it is as near two.
 */
function nearestSide(anchor: { readonly x: number; readonly y: number }): keyof typeof SIDE_WAYS {
  const distances: readonly [keyof typeof SIDE_WAYS, number][] = [
    ["top", anchor.y],
    ["right", 1 - anchor.x],
    ["bottom", 1 - anchor.y],
    ["left", anchor.x],
  ];
  let nearest: [keyof typeof SIDE_WAYS, number] = ["top", Infinity];
  for (const entry of distances) if (entry[1] < nearest[1]) nearest = entry;
  return nearest[0];
}

/**
 * Every side of a block, in the order an `auto` end tries them.
 */
const SIDES = Object.freeze(["top", "right", "bottom", "left"] as const);

/**
 * The ways an elbowed line may leave one end (#57): a free end any way, a side or an exact point
 * straight out of that side, and an `auto` end out of any of its four sides, the router keeping
 * the one with the fewest bends (a side facing away sometimes has fewest, as when the other end
 * is beside and behind it).
 */
function elbowChoices(end: PathEnd): ElbowEnd[] {
  if ("point" in end) return [{ point: end.point, way: null, box: null }];
  const { block, anchor } = end;
  const box = turnedBounds(block, block.rotation);
  if (anchor !== "auto") {
    const side = typeof anchor === "string" ? anchor : nearestSide(anchor);
    const point = fixedPoint(block, anchor);
    return point === null ? [] : [{ point, way: sideWay(block, side), box }];
  }
  const choices: ElbowEnd[] = [];
  for (const side of SIDES) {
    const way = sideWay(block, side);
    const point = fixedPoint(block, side);
    if (point !== null) choices.push({ point, way, box });
  }
  return choices;
}

/**
 * Where an elbowed connector's ends are and the corners between them (#57): every way each end
 * may leave tried, the route with the fewest bends, then the shortest, kept.
 */
function elbowEnds(
  from: PathEnd,
  to: PathEnd,
  waypoints: readonly PathPoint[],
): ConnectorEnds | null {
  const spots = waypoints.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (spots.length > 0) {
    // Through waypoints (ADR-0198): each leg is routed at right angles, in turn.
    const through = elbowThrough(elbowChoices(from), spots, elbowChoices(to));
    if (through === null) return null;
    return { start: through.start, end: through.end, via: through.corners };
  }
  const chosen = routeAmong(elbowChoices(from), elbowChoices(to));
  if (chosen === null) return null;
  const { start, end } = chosen;
  if (span(end.point.x - start.point.x, end.point.y - start.point.y) <= SHORTEST) return null;
  return { start: start.point, end: end.point, via: chosen.route.points.slice(1, -1) };
}

/**
 * The path from `start` to `end` drawn `width` board units wide, with the cap each end takes, or
 * null when it has no length or a number is not finite.
 */
export function pathBetween(
  start: PathPoint,
  end: PathPoint,
  width: number,
  caps: PathCaps = DEFAULT_CAPS,
  via: readonly PathPoint[] = STRAIGHT,
  controls?: CurveControls,
  sharp = false,
): ConnectorPath | null {
  const numbers = [start.x, start.y, end.x, end.y, width];
  if (!numbers.every(Number.isFinite) || width <= 0) return null;
  if (!via.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) return null;
  const length = span(end.x - start.x, end.y - start.y);
  if (via.length === 0 && !(length > SHORTEST)) return null;
  if (controls !== undefined) {
    // A curve has a pair of control points for each of its segments, between the ends and via.
    if (controls.length !== 2 * (via.length + 1)) return null;
    const finite = controls.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    return finite ? withCaps(start, end, via, width, caps, controls) : null;
  }
  return withCaps(start, end, via, width, caps, undefined, sharp);
}

/**
 * A curve through `via` cut into straight pieces: each segment between the ends and the waypoints
 * (ADR-0198) is one Bezier with its pair of `controls`, joined end to end.
 */
function flattenSpline(
  start: PathPoint,
  via: readonly PathPoint[],
  end: PathPoint,
  controls: CurveControls,
): PathPoint[] {
  const anchors = [start, ...via, end];
  const points: PathPoint[] = [];
  for (let at = 0; at + 1 < anchors.length; at++) {
    const from = anchors[at];
    const to = anchors[at + 1];
    const one = controls[2 * at];
    const two = controls[2 * at + 1];
    if (from === undefined || to === undefined || one === undefined || two === undefined) continue;
    // Each piece after the first drops its first point, which the one before ended on.
    points.push(...flattenCurve(from, [one, two], to).slice(at === 0 ? 0 : 1));
  }
  return points;
}

/**
 * A run of points with each corner rounded to CORNER_RADIUS, or less where a piece is short, as
 * a few straight pieces along the arc.
 */
function rounded(start: PathPoint, via: readonly PathPoint[], end: PathPoint): PathPoint[] {
  const out: PathPoint[] = [start];
  let before = start;
  for (let index = 0; index < via.length; index++) {
    const at = via[index] ?? start;
    const after = via[index + 1] ?? end;
    const inLength = span(at.x - before.x, at.y - before.y);
    const outLength = span(after.x - at.x, after.y - at.y);
    const radius = Math.min(CORNER_RADIUS, inLength / 2, outLength / 2);
    const inX = (at.x - before.x) / inLength;
    const inY = (at.y - before.y) / inLength;
    before = at;
    if (!(radius > 0)) {
      out.push(at);
      continue;
    }
    // A quadratic curve through the corner from `radius` before it to `radius` after it, which
    // for a right angle is near a quarter circle.
    const outX = (after.x - at.x) / outLength;
    const outY = (after.y - at.y) / outLength;
    for (let step = 0; step <= CORNER_STEPS; step++) {
      const share = step / CORNER_STEPS;
      const rest = 1 - share;
      // The curve's points: (1 - t)² enter + 2(1 - t)t corner + t² leave, written from the corner.
      const back = rest * rest * radius;
      const ahead = share * share * radius;
      out.push({ x: at.x - inX * back + outX * ahead, y: at.y - inY * back + outY * ahead });
    }
  }
  out.push(end);
  return out;
}

/**
 * The length of a run of points.
 */
function runLength(points: readonly PathPoint[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (from !== undefined && to !== undefined) length += span(to.x - from.x, to.y - from.y);
  }
  return length;
}

/**
 * A path from `start` to `end` through `via`, its corners, with its caps: a cap takes at most half
 * the line and no more than the piece it sits on, so a short connector still shows its line and
 * both its caps and a cap never bends round a corner. A straight line, nearly every line, builds
 * no list of corners, as a block at the hub of 10,000 lines routes them all each frame it moves.
 */
function withCaps(
  start: PathPoint,
  end: PathPoint,
  via: readonly PathPoint[],
  width: number,
  caps: PathCaps,
  controls?: CurveControls,
  sharp = false,
): ConnectorPath | null {
  // A curve is cut into pieces; its caps follow the curve's own direction at each end (#85).
  const cut = controls === undefined ? null : flattenSpline(start, via, end, controls);
  if (cut !== null && !cut.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    return null;
  }
  const shaped = cut ??
    (via.length === 0 ? null : sharp ? [start, ...via, end] : rounded(start, via, end));
  const second = controls?.[0] ?? shaped?.[1] ?? end;
  const beforeEnd = controls?.at(-1) ?? shaped?.at(-2) ?? start;
  const firstLength = span(second.x - start.x, second.y - start.y) || 1;
  const lastLength = span(end.x - beforeEnd.x, end.y - beforeEnd.y) || 1;
  const sx = (second.x - start.x) / firstLength;
  const sy = (second.y - start.y) / firstLength;
  const ex = (end.x - beforeEnd.x) / lastLength;
  const ey = (end.y - beforeEnd.y) / lastLength;
  const half = (shaped === null ? firstLength : runLength(shaped)) / 2;
  // A cap sits on the stretch to its control point, which it follows as it follows a straight line.
  const first = placeCap(caps.startCap, start, -sx, -sy, width, Math.min(half, firstLength));
  const last = placeCap(caps.endCap, end, ex, ey, width, Math.min(half, lastLength));
  const lineStart = { x: start.x + sx * first.inset, y: start.y + sy * first.inset };
  const lineEnd = { x: end.x - ex * last.inset, y: end.y - ey * last.inset };
  // The rounded corners are the path's own, so the line takes them with its ends moved in.
  const line = shaped ?? [lineStart, lineEnd];
  line[0] = lineStart;
  line[line.length - 1] = lineEnd;
  const drawings: CapDrawing[] = [];
  if (first.drawing !== null) drawings.push(first.drawing);
  if (last.drawing !== null) drawings.push(last.drawing);
  return {
    start,
    end,
    lineStart,
    lineEnd,
    via: shaped === null ? STRAIGHT : via,
    ...(controls === undefined ? {} : { controls }),
    ...(sharp && controls === undefined && via.length > 0 ? { sharp: true as const } : {}),
    line,
    // A solid line, nearly every line, is drawn whole, with nothing cut or kept.
    runs: (caps.stroke ?? "solid") === "solid"
      ? null
      : lineRuns(line, width, caps.stroke ?? "solid"),
    caps: drawings,
    width,
    angle: Math.atan2(ey, ex),
    bounds: boundsOf(start, end, shaped, drawings, width),
  };
}

/**
 * The bounds of a path: its line and every point of its caps, half the width out, walked without
 * copying the points.
 */
function boundsOf(
  start: PathPoint,
  end: PathPoint,
  shaped: readonly PathPoint[] | null,
  drawings: readonly CapDrawing[],
  width: number,
): PathRect {
  const box = {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    right: Math.max(start.x, end.x),
    bottom: Math.max(start.y, end.y),
  };
  if (shaped !== null) { for (const point of shaped) grow(box, point); }
  for (const drawing of drawings) growBy(box, drawing);
  const pad = width / 2;
  const left = box.left - pad;
  const top = box.top - pad;
  return { x: left, y: top, w: box.right + pad - left, h: box.bottom + pad - top };
}

/**
 * Grows a box to hold a point.
 */
function grow(
  box: { left: number; top: number; right: number; bottom: number },
  point: PathPoint,
): void {
  if (point.x < box.left) box.left = point.x;
  if (point.x > box.right) box.right = point.x;
  if (point.y < box.top) box.top = point.y;
  if (point.y > box.bottom) box.bottom = point.y;
}

/**
 * Grows a box to hold every point of a cap's drawing.
 */
function growBy(
  box: { left: number; top: number; right: number; bottom: number },
  drawing: CapDrawing,
): void {
  for (const part of [drawing.solid, drawing.hollow, drawing.strokes]) {
    for (const points of part) {
      for (const point of points) {
        if (point.x < box.left) box.left = point.x;
        if (point.x > box.right) box.right = point.x;
        if (point.y < box.top) box.top = point.y;
        if (point.y > box.bottom) box.bottom = point.y;
      }
    }
  }
}
