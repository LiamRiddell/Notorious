/**
 * @module
 * Lines drawn as filled bands for the kit's icons, which fill their drawing and never stroke it
 * (ADR-0082, #90): every edge becomes a band either side of it and every sharp corner a small
 * octagon, all wound the same way so one fill draws them as one line. A shape's outline icons and a
 * line's cap icons are drawn with them, in Material's `0 -960 960 960` box.
 */

/**
 * A point in the icon's box.
 */
export interface BandPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Turns sharper than this, in radians, get a corner piece so the line has no notch there.
 */
const SHARP_TURN = 0.3;

/**
 * A number as the path writes it: whole, so the drawing stays short.
 */
export function whole(value: number): string {
  return `${Math.round(value)}`;
}

/**
 * A closed polygon as path data, wound clockwise on screen whichever way it was given, so every
 * piece adds to the line and none cuts a hole in another.
 */
export function piece(points: readonly BandPoint[]): string {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const from = points[index];
    const to = points[(index + 1) % points.length];
    if (from === undefined || to === undefined) continue;
    area += from.x * to.y - to.x * from.y;
  }
  const ordered = area < 0 ? [...points].reverse() : points;
  const steps = ordered.map((each, index) =>
    `${index === 0 ? "M" : "L"}${whole(each.x)} ${whole(each.y)}`
  );
  return `${steps.join("")}Z`;
}

/**
 * The band an edge from `from` to `to` draws, `half` either side of it; nothing for an edge of no
 * length.
 */
export function band(from: BandPoint, to: BandPoint, half: number): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return "";
  const nx = (-dy / length) * half;
  const ny = (dx / length) * half;
  return piece([
    { x: from.x + nx, y: from.y + ny },
    { x: to.x + nx, y: to.y + ny },
    { x: to.x - nx, y: to.y - ny },
    { x: from.x - nx, y: from.y - ny },
  ]);
}

/**
 * A small octagon about a corner, filling the notch two bands leave at a sharp turn.
 */
export function corner(at: BandPoint, half: number): string {
  const points: BandPoint[] = [];
  for (let step = 0; step < 8; step++) {
    const angle = (step * Math.PI) / 4 + Math.PI / 8;
    points.push({ x: at.x + Math.cos(angle) * half, y: at.y + Math.sin(angle) * half });
  }
  return piece(points);
}

/**
 * How far a line turns at `at`, coming from `before` and going to `after`, in radians.
 */
function turn(before: BandPoint, at: BandPoint, after: BandPoint): number {
  const one = Math.atan2(at.y - before.y, at.x - before.x);
  const two = Math.atan2(after.y - at.y, after.x - at.x);
  const change = Math.abs(two - one) % (2 * Math.PI);
  return change > Math.PI ? 2 * Math.PI - change : change;
}

/**
 * A line through `points` as bands and corner pieces, closed back to its start when asked.
 */
export function stroke(points: readonly BandPoint[], closed: boolean, half: number): string[] {
  const parts: string[] = [];
  const count = points.length;
  const edges = closed ? count : count - 1;
  for (let index = 0; index < edges; index++) {
    const from = points[index];
    const to = points[(index + 1) % count];
    if (from !== undefined && to !== undefined) parts.push(band(from, to, half));
  }
  for (let index = 0; index < count; index++) {
    const at = points[index];
    if (at === undefined) continue;
    const ends = !closed && (index === 0 || index === count - 1);
    const before = points[(index - 1 + count) % count];
    const after = points[(index + 1) % count];
    const sharp = before !== undefined && after !== undefined &&
      turn(before, at, after) > SHARP_TURN;
    if (ends || sharp) parts.push(corner(at, half));
  }
  return parts.filter((part) => part !== "");
}
