/**
 * @module
 * The line round a block that follows its true edge (#1825): an oval's, a rhombus's, a stroke's,
 * where the reference whiteboard outlines the box. A kind that has an edge other than its box hands
 * the scene the edge as one closed polygon in its own coordinates (`BlockDrawing.outlineRing`),
 * made once and kept; the overlay then traces that polygon on the screen for the hover line, the
 * selection line and the find ring, each pushed in or out by its own offset in screen pixels, so a
 * line holds its size at every zoom. Tracing walks the kept points and writes straight to the
 * context: nothing is allocated in a frame. The selection's box and handles stay rectangular.
 *
 * ```mermaid
 * flowchart LR
 *   KIND["Kind's outlineRing: polygon in block coordinates"] --> KEPT["OutlineRings: kept per block, size"]
 *   KEPT --> FRAME["Overlay frame: ring on the hover, selection and find marks"]
 *   FRAME --> TRACE["traceRing: camera, offset in pixels, no allocation"]
 *   TRACE --> PATH["One closed subpath on the context"]
 * ```
 */
import type { BlockDrawing, OutlineRing } from "./blocks/drawing.ts";
import type { Camera, Point, Rect } from "./camera.ts";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";

/**
 * How many points of rings one frame traces at most, so a selection of many large strokes falls
 * back to boxes instead of costing a frame: a ring over what is left is drawn as its box.
 */
export const RING_POINT_BUDGET = 12_000;

/**
 * How far a corner's tip may reach past the offset, as a multiple of it: a sharp corner is cut
 * at this so an offset line never spikes.
 */
const MITER_LIMIT = 2;

/**
 * Screen pixels under which a point is not drawn after the one before it, so a stroke far out does
 * not trace thousands of points a pixel apart.
 */
const MERGE_PIXELS = 0.5;

/**
 * How many rings are kept before the oldest go: enough for every block of a 10,000 block board
 * selected at once, so a summary of the selection worked out again after a change draws them
 * from here and does not make 10,000 of them again (#3212).
 */
const KEPT_RINGS = 16_384;

/**
 * Which way each polygon runs, found once: 1 when it runs clockwise on the screen, -1 against.
 */
const DIRECTIONS = new WeakMap<readonly number[], 1 | -1>();

/**
 * The point count of a ring, which is what tracing it costs.
 */
export function ringCost(ring: OutlineRing): number {
  return ring.points.length / 2;
}

/**
 * Which way the polygon runs on the screen, where y grows downward: 1 clockwise, -1 against, from
 * the sign of its area. Kept per polygon.
 */
function directionOf(points: readonly number[]): 1 | -1 {
  const known = DIRECTIONS.get(points);
  if (known !== undefined) return known;
  let twice = 0;
  const count = points.length / 2;
  for (let index = 0; index < count; index++) {
    const next = (index + 1) % count;
    twice += (points[index * 2] ?? 0) * (points[next * 2 + 1] ?? 0) -
      (points[next * 2] ?? 0) * (points[index * 2 + 1] ?? 0);
  }
  const direction = twice >= 0 ? 1 : -1;
  DIRECTIONS.set(points, direction);
  return direction;
}

/**
 * Where the offset pushes a corner, in board directions, per unit of offset: a miter when the
 * corner is blunt, and when it is sharper than the limit and the offset opens the corner, two
 * points, one square to each edge, so a point of a star is cut flat and never a spike. Every point
 * stays the offset away from the edges it belongs to.
 */
interface Push {
  x: number;
  y: number;
  /**
   * The second point of a cut corner, when `cut`.
   */
  secondX: number;
  secondY: number;
  cut: boolean;
}

/**
 * The scratch the push is written into, so tracing allocates nothing.
 */
const PUSH: Push = { x: 0, y: 0, secondX: 0, secondY: 0, cut: false };

/**
 * Works out where the offset pushes corner `index`, into `PUSH`.
 */
function pushOf(
  points: readonly number[],
  index: number,
  direction: 1 | -1,
  outward: boolean,
): void {
  const count = points.length / 2;
  const before = ((index - 1 + count) % count) * 2;
  const here = index * 2;
  const after = ((index + 1) % count) * 2;
  const inX = (points[here] ?? 0) - (points[before] ?? 0);
  const inY = (points[here + 1] ?? 0) - (points[before + 1] ?? 0);
  const outX = (points[after] ?? 0) - (points[here] ?? 0);
  const outY = (points[after + 1] ?? 0) - (points[here + 1] ?? 0);
  const inLength = Math.hypot(inX, inY);
  const outLength = Math.hypot(outX, outY);
  // An edge of no length has no side: the other edge's normal serves.
  const firstX = inLength > 0
    ? (direction * inY) / inLength
    : (direction * outY) / (outLength || 1);
  const firstY = inLength > 0
    ? (-direction * inX) / inLength
    : (-direction * outX) / (outLength || 1);
  const secondX = outLength > 0 ? (direction * outY) / outLength : firstX;
  const secondY = outLength > 0 ? (-direction * outX) / outLength : firstY;
  const sumX = firstX + secondX;
  const sumY = firstY + secondY;
  const together = 1 + firstX * secondX + firstY * secondY;
  // The miter is the sum over (1 + cos): its length per unit offset is the root of 2 over that.
  const reach = together > 1e-9 ? Math.sqrt(2 / together) : Number.POSITIVE_INFINITY;
  PUSH.cut = false;
  if (reach <= MITER_LIMIT) {
    PUSH.x = sumX / together;
    PUSH.y = sumY / together;
    return;
  }
  // A corner the offset opens is cut flat; one it closes is held to the limit.
  const opens = direction * (inX * outY - inY * outX) > 0 === outward;
  if (opens) {
    PUSH.x = firstX;
    PUSH.y = firstY;
    PUSH.secondX = secondX;
    PUSH.secondY = secondY;
    PUSH.cut = true;
    return;
  }
  const along = Math.hypot(sumX, sumY) || 1;
  PUSH.x = (sumX / along) * MITER_LIMIT;
  PUSH.y = (sumY / along) * MITER_LIMIT;
}

/**
 * Adds the ring to the context's current path as one closed subpath: the polygon in the block's
 * own coordinates placed at `origin` on the board, under `camera`, pushed `offset` screen pixels
 * outward (negative for inward). Points less than half a pixel from the last one drawn are left
 * out. Nothing is drawn for a polygon of fewer than three points or a camera that is not finite.
 */
export function traceRing(
  context: Pick<CanvasRenderingContext2D, "moveTo" | "lineTo" | "closePath">,
  camera: Camera,
  origin: Point,
  ring: OutlineRing,
  offset: number,
): void {
  const points = ring.points;
  const count = points.length / 2;
  const zoom = camera.zoom;
  if (count < 3 || !Number.isFinite(zoom + camera.x + camera.y + origin.x + origin.y + offset)) {
    return;
  }
  // Which way the polygon runs says which side of each edge is outward.
  const direction = directionOf(points);
  const moved = offset !== 0;
  let drawn = 0;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  for (let index = 0; index < count; index++) {
    const x = (origin.x + (points[index * 2] ?? 0) - camera.x) * zoom;
    const y = (origin.y + (points[index * 2 + 1] ?? 0) - camera.y) * zoom;
    if (moved) pushOf(points, index, direction, offset > 0);
    // A cut corner is two points, one square to each of its edges; every other corner is one.
    const steps = moved && PUSH.cut ? 2 : 1;
    for (let step = 0; step < steps; step++) {
      const pushX = step === 0 ? PUSH.x : PUSH.secondX;
      const pushY = step === 0 ? PUSH.y : PUSH.secondY;
      const pointX = moved ? x + pushX * offset : x;
      const pointY = moved ? y + pushY * offset : y;
      // A point under half a pixel from the last one drawn adds nothing to the line.
      if (drawn > 0 && Math.abs(pointX - lastX) + Math.abs(pointY - lastY) < MERGE_PIXELS) continue;
      if (drawn === 0) context.moveTo(pointX, pointY);
      else context.lineTo(pointX, pointY);
      drawn++;
      lastX = pointX;
      lastY = pointY;
    }
  }
  context.closePath();
}

/**
 * What a ring was made for: the block it came from and the size it was made at.
 */
interface KeptRing {
  readonly block: SceneBlock;
  readonly w: number;
  readonly h: number;
  readonly ring: OutlineRing | null;
}

/**
 * The rings of the blocks the overlay marks, kept by id for as long as the block, its size and
 * its kind's answer stay the same, so a frame asks and gets the same object back and a drag or a
 * resize is the only thing that makes one again.
 */
export class OutlineRings {
  readonly #kept = new Map<string, KeptRing>();
  #made = 0;

  /**
   * How many rings were made, for tests.
   */
  get made(): number {
    return this.#made;
  }

  /**
   * The ring of block `id` at the size of `rect`, or null when its edge is its box. `block` is
   * the block as it is drawn now; the same object and size answer from the kept ring.
   */
  read(
    id: string,
    block: SceneBlock,
    rect: Rect,
    drawing: Pick<BlockDrawing, "outlineRing">,
  ): OutlineRing | null {
    if (drawing.outlineRing === undefined) return null;
    const kept = this.#kept.get(id);
    if (kept !== undefined && kept.block === block && kept.w === rect.w && kept.h === rect.h) {
      return kept.ring;
    }
    this.#made++;
    const ring = drawing.outlineRing({ ...block, x: rect.x, y: rect.y, w: rect.w, h: rect.h });
    if (this.#kept.size >= KEPT_RINGS) this.#kept.clear();
    this.#kept.set(id, { block, w: rect.w, h: rect.h, ring });
    return ring;
  }
}
