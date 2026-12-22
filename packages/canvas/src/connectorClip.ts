/**
 * @module
 * Connectors cut at the edge of a frame that clips (#1102, ADR-0287). A card inside a clipping
 * frame is drawn only where it lies inside the frame (#134); the lines that end on it are cut the
 * same way, so a card dragged half out does not leave its line running across the board. The
 * rules, as pure functions of a path and rectangles:
 *
 * - Each end that sits in a clipping frame (at any depth) adds that frame's remaining rectangle;
 *   a line shows where it lies inside any of them. So a line between two frames shows a stretch
 *   in each and not between, and a line from a frame to a free card is cut to the frame.
 * - A cap shows only whole: one the edge would cut is left off, as is a label whose place is cut.
 * - A line that leaves and comes back in is drawn in pieces; the longest answers hits, flow and
 *   bends, and the rest are drawn.
 * - A frame with no area, or no rectangle left, shows nothing of its line.
 */
import { containsPoint, sameRect } from "@notorious/common";
import type { CapDrawing, ConnectorPath, PathPoint, PathRect } from "@notorious/model/blocks";

/**
 * The rectangles that show a connector whose ends are in clipping frames: those of the ends whose
 * blocks sit in one, `clipOf` answering for a block the rectangle it keeps (null for none that
 * clips), or null when no end is clipped. A rectangle with no area or not a number is left out of
 * the list, so an end clipped to nothing adds nothing to show.
 */
export function clipRectsOf(
  ends: readonly (string | { readonly x: number; readonly y: number })[],
  clipOf: (block: string) => PathRect | null,
): PathRect[] | null {
  const rects: PathRect[] = [];
  let clipped = false;
  for (const end of ends) {
    const rect = typeof end === "string" ? clipOf(end) : null;
    if (rect === null) continue;
    clipped = true;
    const shows = rect.w > 0 && rect.h > 0 && Object.values(rect).every(Number.isFinite);
    if (shows && !rects.some((held) => sameRect(held, rect))) rects.push(rect);
  }
  return clipped ? rects : null;
}

/**
 * Whether a point lies inside any of the rectangles, edges included.
 */
export function shownIn(point: PathPoint, rects: readonly PathRect[]): boolean {
  return rects.some((rect) => containsPoint(rect, point));
}

/**
 * The line of a path before any cut: what its labels and their drags are placed on.
 */
export function wholeLine(path: ConnectorPath): readonly PathPoint[] {
  return path.clip?.whole ?? path.line;
}

function enclosing(rect: PathRect, box: PathRect): boolean {
  return box.x >= rect.x && box.y >= rect.y && box.x + box.w <= rect.x + rect.w &&
    box.y + box.h <= rect.y + rect.h;
}

function meeting(rect: PathRect, box: PathRect): boolean {
  return box.x <= rect.x + rect.w && rect.x <= box.x + box.w && box.y <= rect.y + rect.h &&
    rect.y <= box.y + box.h;
}

/**
 * The parameters in (0, 1) at which the segment from `head` to `tail` crosses an edge of any
 * rectangle, with 0 and 1, in order.
 */
function crossings(head: PathPoint, tail: PathPoint, rects: readonly PathRect[]): number[] {
  const found = [0, 1];
  for (const rect of rects) {
    const axes = [
      { first: head.x, last: tail.x, edges: [rect.x, rect.x + rect.w] },
      { first: head.y, last: tail.y, edges: [rect.y, rect.y + rect.h] },
    ];
    for (const { first, last, edges } of axes) {
      if (first === last) continue;
      for (const edge of edges) {
        const at = (edge - first) / (last - first);
        if (at > 0 && at < 1) found.push(at);
      }
    }
  }
  return found.sort((one, other) => one - other);
}

/**
 * The point a share `at` of the way from `head` to `tail`.
 */
function along(head: PathPoint, tail: PathPoint, at: number): PathPoint {
  if (at <= 0) return head;
  if (at >= 1) return tail;
  return { x: head.x + (tail.x - head.x) * at, y: head.y + (tail.y - head.y) * at };
}

/**
 * Adds the part of the segment from `head` to `tail` that shows to `pieces`, continuing the piece
 * `open` when the part begins where it ended. Answers the piece left open, or null when the
 * segment ends outside the rectangles.
 */
function clipSegment(
  head: PathPoint,
  tail: PathPoint,
  rects: readonly PathRect[],
  pieces: PathPoint[][],
  open: PathPoint[] | null,
): PathPoint[] | null {
  let current = open;
  const cuts = crossings(head, tail, rects);
  // Each stretch between two crossings shows or not as a whole, so its middle decides.
  for (let at = 1; at < cuts.length; at++) {
    const start = along(head, tail, cuts[at - 1] ?? 0);
    const end = along(head, tail, cuts[at] ?? 1);
    if (!shownIn({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, rects)) {
      current = null;
      continue;
    }
    const last: PathPoint | undefined = current?.at(-1);
    if (current === null || last === undefined || last.x !== start.x || last.y !== start.y) {
      current = [start];
      pieces.push(current);
    }
    current.push(end);
  }
  return current;
}

/**
 * The stretches of a polyline that lie inside any of the rectangles, each as its own list of
 * points, in order along the line. A stretch that is a single point is left out.
 */
export function clipPolyline(
  line: readonly PathPoint[],
  rects: readonly PathRect[],
): PathPoint[][] {
  const pieces: PathPoint[][] = [];
  let open: PathPoint[] | null = null;
  for (let index = 1; index < line.length; index++) {
    const head = line[index - 1];
    const tail = line[index];
    if (head !== undefined && tail !== undefined) {
      open = clipSegment(head, tail, rects, pieces, open);
    }
  }
  return pieces.filter((piece) => piece.length >= 2);
}

/**
 * How long a polyline is.
 */
function lengthOf(piece: readonly PathPoint[]): number {
  let total = 0;
  for (let at = 1; at < piece.length; at++) {
    const one = piece[at - 1];
    const other = piece[at];
    if (one !== undefined && other !== undefined) {
      total += Math.hypot(other.x - one.x, other.y - one.y);
    }
  }
  return total;
}

function capShows(cap: CapDrawing, rects: readonly PathRect[]): boolean {
  return [...cap.solid, ...cap.hollow, ...cap.strokes].every((points) =>
    points.every((point) => shownIn(point, rects))
  );
}

function runsClipped(runs: Float64Array, rects: readonly PathRect[]): Float64Array {
  const kept: number[] = [];
  for (let at = 0; at + 3 < runs.length; at += 4) {
    const head = { x: runs[at] ?? 0, y: runs[at + 1] ?? 0 };
    const tail = { x: runs[at + 2] ?? 0, y: runs[at + 3] ?? 0 };
    for (const piece of clipPolyline([head, tail], rects)) {
      const [first, last] = [piece[0], piece.at(-1)];
      if (first !== undefined && last !== undefined) kept.push(first.x, first.y, last.x, last.y);
    }
  }
  return Float64Array.from(kept);
}

function boundsOver(
  points: readonly PathPoint[],
  caps: readonly CapDrawing[],
  width: number,
): PathRect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const take = (point: PathPoint) => {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  };
  points.forEach(take);
  for (const cap of caps) {
    for (const part of [cap.solid, cap.hollow, cap.strokes]) {
      for (const outline of part) outline.forEach(take);
    }
  }
  const pad = width / 2;
  return { x: left - pad, y: top - pad, w: right - left + width, h: bottom - top + width };
}

/**
 * The path as the rectangles show it: the path itself when one holds all of it, null when none of
 * it shows, otherwise a path cut to them (see the module). The cut path keeps its corners,
 * control points and width, so it works out again at another width as the whole one does.
 */
export function clipPath(path: ConnectorPath, rects: readonly PathRect[]): ConnectorPath | null {
  if (rects.length === 0) return null;
  const box = path.bounds;
  if (![box.x, box.y, box.w, box.h].every(Number.isFinite)) return path;
  if (rects.some((rect) => enclosing(rect, box))) return path;
  const near = rects.filter((rect) => meeting(rect, box));
  if (near.length === 0) return null;
  const pieces = clipPolyline(path.line, near);
  const main = pieces.reduce<PathPoint[] | undefined>(
    (best, piece) => best === undefined || lengthOf(piece) > lengthOf(best) ? piece : best,
    undefined,
  );
  const first = main?.[0];
  const last = main?.at(-1);
  if (main === undefined || first === undefined || last === undefined) return null;
  const caps = path.caps.filter((cap) => capShows(cap, near));
  const whole = path.clip?.whole ?? path.line;
  // An end keeps its tip when the line still runs to it and its cap, if any, shows whole.
  const startKept = first.x === path.lineStart.x && first.y === path.lineStart.y;
  const endKept = last.x === path.lineEnd.x && last.y === path.lineEnd.y;
  const start = startKept && shownIn(path.start, near) ? path.start : first;
  const end = endKept && shownIn(path.end, near) ? path.end : last;
  const several = pieces.length > 1;
  const runs = path.runs !== null
    ? runsClipped(path.runs, near)
    : several
    ? Float64Array.from(pieces.flatMap((piece) =>
      piece.slice(1).flatMap((
        point,
        at,
      ) => [piece[at]?.x ?? 0, piece[at]?.y ?? 0, point.x, point.y])
    ))
    : null;
  return {
    ...path,
    start,
    end,
    lineStart: first,
    lineEnd: last,
    line: main,
    runs,
    caps,
    bounds: boundsOver(pieces.flat().concat(start, end), caps, path.width),
    clip: { whole, rects: near },
  };
}
