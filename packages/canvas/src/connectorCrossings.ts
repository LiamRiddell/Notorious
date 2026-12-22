/**
 * @module
 * Which blocks a connector being dragged crosses (#519): given the route of the in-progress line
 * and the spatial index the scene already keeps, the ids of the blocks the line passes through,
 * in the order it meets them, so the scene can highlight them while the drag is on. Pure, so the
 * scene asks with its own index and tests ask with one of their own.
 *
 * A block is crossed when the line passes through the inside of its box. A line that only runs
 * along an edge, or touches a corner, crosses nothing. The two blocks the line starts and ends on
 * are left out by the caller. The box is the block's upright rectangle in the index, so a turned
 * block is judged by the box that holds it.
 *
 * The line is cut into pieces about two grid cells long, and only the blocks near each piece are
 * asked about, so the cost follows the length of the line and never the 10,000 blocks on the
 * board.
 *
 * ```mermaid
 * flowchart LR
 *   ROUTE["Route points"] --> PIECES["Pieces about two cells long"]
 *   PIECES -->|"query the index"| NEAR["Blocks near each piece"]
 *   NEAR -->|"inside test on the whole route"| HITS["Blocks crossed, with where"]
 *   HITS -->|"sorted along the route, capped"| IDS["Ids, and how many were left out"]
 * ```
 */
import type { PathPoint } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import { CELL_SIZE } from "./spatialIndex.ts";

/**
 * The most blocks a drag highlights. The first ones along the route are kept and the count of
 * the rest is reported, so a line across a crowded board neither floods the screen nor the frame.
 */
export const MAX_CROSSED_BLOCKS = 32;

/**
 * The most points of a route that are read. A route with more is read as far as this and no
 * further; an elbowed connector has at most a handful.
 */
export const MAX_ROUTE_POINTS = 64;

/**
 * The furthest a route point may be from the origin, in board units. A route beyond it crosses
 * nothing, as does any coordinate that is not a finite number.
 */
export const MAX_ROUTE_COORDINATE = 2 ** 40;

/**
 * The most pieces a route is cut into, each about two grid cells long. A line longer than this
 * many pieces (about a million board units) crosses nothing, so a hostile length cannot make a
 * frame's work grow without bound.
 */
export const MAX_ROUTE_PIECES = 1024;

/**
 * The length of a piece of the route, in board units.
 */
const PIECE_LENGTH = CELL_SIZE * 2;

/**
 * The part of the spatial index this reads, so a test can stand in a plain one.
 */
export interface CrossingIndex {
  /**
   * Every block whose box overlaps the area.
   */
  query(area: Rect): Iterable<string>;
  /**
   * A block's box, or undefined when it is not indexed.
   */
  rect(id: string): Rect | undefined;
}

/**
 * The blocks a route crosses: at most the limit, in the order the route meets them, and how many
 * more it crosses that were left out.
 */
export interface CrossedBlocks {
  readonly ids: string[];
  readonly leftOut: number;
}

/**
 * A block the route crosses and how far along the route it first does.
 */
interface Crossing {
  readonly id: string;
  readonly distance: number;
}

/**
 * Nothing crossed.
 */
function none(): CrossedBlocks {
  return { ids: [], leftOut: 0 };
}

/**
 * Whether a number can be a coordinate of a route: finite and within MAX_ROUTE_COORDINATE.
 */
function usable(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) &&
    Math.abs(value) <= MAX_ROUTE_COORDINATE;
}

/**
 * The open stretch of a segment's parameter that lies strictly between two edges on one axis,
 * as `[from, to]`, or null when the segment never gets between them. A segment that does not
 * move on the axis is between the edges for all of its length, or for none.
 */
function between(
  origin: number,
  delta: number,
  low: number,
  high: number,
): readonly [number, number] | null {
  if (delta === 0) return origin > low && origin < high ? [-Infinity, Infinity] : null;
  const one = (low - origin) / delta;
  const other = (high - origin) / delta;
  return one < other ? [one, other] : [other, one];
}

/**
 * How far along the segment from `start` to `end`, as a share from 0 to 1, it first goes inside
 * the box, or undefined when it never does. Only the inside counts: running along an edge or
 * touching a corner is not entering. A segment with no length, a box with no area and anything
 * that is not a finite number enter nothing.
 */
export function segmentEntry(start: PathPoint, end: PathPoint, box: Rect): number | undefined {
  const values = [start.x, start.y, end.x, end.y, box.x, box.y, box.w, box.h];
  if (!values.every(Number.isFinite) || !(box.w > 0) || !(box.h > 0)) return undefined;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if ((dx === 0 && dy === 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) return undefined;

  const across = between(start.x, dx, box.x, box.x + box.w);
  const down = between(start.y, dy, box.y, box.y + box.h);
  if (across === null || down === null) return undefined;
  // The segment is inside from the later of the two entries (and its start) to the earlier of
  // the two exits (and its end); it enters the inside only if that stretch has length.
  const entry = Math.max(across[0], down[0], 0);
  const exit = Math.min(across[1], down[1], 1);
  return entry < exit ? entry : undefined;
}

/**
 * The route's points as far as they read, or null when any of the points read is not usable.
 */
function readRoute(route: readonly PathPoint[]): PathPoint[] | null {
  if (!Array.isArray(route)) return null;
  const points: PathPoint[] = [];
  for (let index = 0; index < route.length && index < MAX_ROUTE_POINTS; index++) {
    const point = route[index];
    if (point === null || typeof point !== "object") return null;
    if (!usable(point.x) || !usable(point.y)) return null;
    points.push({ x: point.x, y: point.y });
  }
  return points.length >= 2 ? points : null;
}

/**
 * How many pieces a segment is cut into: one for each two cells of its longer side, at least one.
 */
function piecesOf(start: PathPoint, end: PathPoint): number {
  const longer = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
  return Math.max(1, Math.ceil(longer / PIECE_LENGTH));
}

/**
 * The distance along the route at which it first goes inside the box, or undefined. `lengths`
 * holds the length of the route before each segment.
 */
function firstEntry(
  points: readonly PathPoint[],
  lengths: readonly number[],
  box: Rect,
): number | undefined {
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    if (start === undefined || end === undefined) continue;
    const share = segmentEntry(start, end, box);
    if (share === undefined) continue;
    return (lengths[index - 1] ?? 0) + share * Math.hypot(end.x - start.x, end.y - start.y);
  }
  return undefined;
}

/**
 * The box of the piece of a segment from share `from` to share `to`.
 */
function pieceArea(start: PathPoint, end: PathPoint, from: number, to: number): Rect {
  const left = start.x + (end.x - start.x) * from;
  const right = start.x + (end.x - start.x) * to;
  const top = start.y + (end.y - start.y) * from;
  const bottom = start.y + (end.y - start.y) * to;
  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    w: Math.abs(right - left),
    h: Math.abs(bottom - top),
  };
}

/**
 * Two ids in plain text order, the tie break between blocks met at the same distance.
 */
function byDistanceThenId(left: Crossing, right: Crossing): number {
  if (left.distance !== right.distance) return left.distance - right.distance;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/**
 * Every block near the route that it goes inside, each with how far along it first does. The
 * index is asked about each piece of the route, and a block asked about twice is judged once.
 */
function crossings(
  points: readonly PathPoint[],
  index: CrossingIndex,
  excluded: ReadonlySet<string>,
): Crossing[] | null {
  const lengths: number[] = [0];
  let total = 0;
  for (let at = 1; at < points.length; at++) {
    const start = points[at - 1];
    const end = points[at];
    if (start === undefined || end === undefined) continue;
    total += piecesOf(start, end);
    lengths.push((lengths[at - 1] ?? 0) + Math.hypot(end.x - start.x, end.y - start.y));
  }
  // A route too long to walk piece by piece crosses nothing (MAX_ROUTE_PIECES).
  if (total > MAX_ROUTE_PIECES) return null;

  const judged = new Set<string>();
  const found: Crossing[] = [];
  for (let at = 1; at < points.length; at++) {
    const start = points[at - 1];
    const end = points[at];
    if (start === undefined || end === undefined) continue;
    const pieces = piecesOf(start, end);
    for (let piece = 0; piece < pieces; piece++) {
      const area = pieceArea(start, end, piece / pieces, (piece + 1) / pieces);
      for (const id of index.query(area)) {
        if (judged.has(id) || excluded.has(id)) continue;
        judged.add(id);
        const box = index.rect(id);
        const distance = box === undefined ? undefined : firstEntry(points, lengths, box);
        if (distance !== undefined) found.push({ id, distance });
      }
    }
  }
  return found;
}

/**
 * The limit read: a whole number from 0 to MAX_CROSSED_BLOCKS, or MAX_CROSSED_BLOCKS when it is
 * anything else.
 */
function limitOf(limit: unknown): number {
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0) {
    return MAX_CROSSED_BLOCKS;
  }
  return Math.min(limit, MAX_CROSSED_BLOCKS);
}

/**
 * The blocks the route goes inside, in the order it meets them (blocks met at the same distance
 * in plain text order of id), at most `limit` of them (and never more than MAX_CROSSED_BLOCKS),
 * with the count of those left out. `excluded` names blocks to pass over, the two the line is
 * attached to. A route with fewer than two points or with a point that is not a usable number, a
 * route too long (MAX_ROUTE_PIECES) and a line with no length cross nothing. It never throws,
 * whatever it is given, and it does not read its inputs beyond the points it names.
 */
export function blocksCrossed(
  route: readonly PathPoint[],
  index: CrossingIndex,
  excluded: readonly string[] = [],
  limit: number = MAX_CROSSED_BLOCKS,
): CrossedBlocks {
  try {
    const points = readRoute(route);
    if (points === null) return none();
    const skipped = new Set<string>(Array.isArray(excluded) ? excluded : []);
    const found = crossings(points, index, skipped);
    if (found === null) return none();

    found.sort(byDistanceThenId);
    const kept = found.slice(0, limitOf(limit));
    return { ids: kept.map((crossing) => crossing.id), leftOut: found.length - kept.length };
  } catch (error) {
    // An index or a point whose getter throws is not a reason to break a frame; the failure
    // goes to the page's watchdog.
    reportError(error);
    return none();
  }
}
