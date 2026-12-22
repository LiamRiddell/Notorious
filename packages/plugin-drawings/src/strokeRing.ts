/**
 * @module
 * The edge the lines round a stroke follow (#1825): the stroke's line grown by half its width, as
 * one closed polygon in the stroke's own coordinates, with round caps and round outer corners. It
 * is made from the stroke's line and not from the filled outline the ink is drawn from, because
 * that outline is a ribbon whose caps and tapers overlap themselves, and a line pushed out from an
 * overlapping outline loops. The inner side of a bend is cut at the point its two sides meet, held
 * to three times the radius, so a sharp bend never throws a spike.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["The stroke's points in its box"] --> LEFT["Left side: round outside a bend, cut inside"]
 *   LEFT --> END["Round cap at the end"]
 *   END --> RIGHT["Right side, walking back"]
 *   RIGHT --> START["Round cap at the start"]
 *   START --> RING["One closed polygon"]
 * ```
 */
import type { StrokePoint } from "@notorious/model/blocks";

/**
 * How many points a half turn of a round cap or corner is cut into.
 */
const ARC_STEPS = 12;

/**
 * How far past the radius the cut inside a bend may reach, as a multiple of it.
 */
const INNER_LIMIT = 3;

/**
 * Points closer than this to the one before them, in the stroke's units, add nothing to its line.
 */
const SAME = 0.01;

/**
 * The points that are not on top of the one before them, as flat pairs.
 */
function apart(points: readonly StrokePoint[]): { x: number; y: number }[] {
  const kept: { x: number; y: number }[] = [];
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    const last = kept.at(-1);
    if (last === undefined || Math.hypot(point.x - last.x, point.y - last.y) > SAME) {
      kept.push({ x: point.x, y: point.y });
    }
  }
  return kept;
}

/**
 * Adds the points of an arc of radius `radius` round (`x`, `y`), starting along the unit vector
 * (`fromX`, `fromY`) and turning by `turn` radians, to `out`, ends included.
 */
function arc(
  out: number[],
  at: { readonly x: number; readonly y: number },
  radius: number,
  from: { readonly x: number; readonly y: number },
  turn: number,
): void {
  const steps = Math.max(1, Math.ceil((Math.abs(turn) / Math.PI) * ARC_STEPS));
  for (let step = 0; step <= steps; step++) {
    const angle = (turn * step) / steps;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    out.push(
      at.x + radius * (from.x * cos - from.y * sin),
      at.y + radius * (from.x * sin + from.y * cos),
    );
  }
}

/**
 * The left side of the line walked forward, `radius` out of it: round outside a bend, cut inside.
 */
function leftSide(line: readonly { x: number; y: number }[], radius: number): number[] {
  const out: number[] = [];
  // The unit direction and left normal of each segment.
  const normals = line.slice(1).map((point, index) => {
    const from = line[index] ?? point;
    const length = Math.hypot(point.x - from.x, point.y - from.y) || 1;
    const dx = (point.x - from.x) / length;
    const dy = (point.y - from.y) / length;
    return { dx, dy, nx: -dy, ny: dx };
  });
  const first = normals[0];
  const start = line[0];
  if (first === undefined || start === undefined) return out;
  out.push(start.x + first.nx * radius, start.y + first.ny * radius);
  for (let index = 1; index < normals.length; index++) {
    const before = normals[index - 1];
    const after = normals[index];
    const at = line[index];
    if (before === undefined || after === undefined || at === undefined) continue;
    const cross = before.dx * after.dy - before.dy * after.dx;
    const dot = before.nx * after.nx + before.ny * after.ny;
    if (cross < 0) {
      // A turn to the right opens the left side: round it.
      arc(out, at, radius, { x: before.nx, y: before.ny }, Math.atan2(cross, dot));
      continue;
    }
    // A turn to the left closes the left side: the two sides meet, cut at the limit.
    const together = 1 + dot;
    let reachX = before.nx + after.nx;
    let reachY = before.ny + after.ny;
    const scale = together > 1e-9 ? 1 / together : INNER_LIMIT;
    reachX *= scale;
    reachY *= scale;
    const length = Math.hypot(reachX, reachY);
    const held = length > INNER_LIMIT ? INNER_LIMIT / length : 1;
    out.push(at.x + reachX * held * radius, at.y + reachY * held * radius);
  }
  const last = normals.at(-1);
  const end = line.at(-1);
  if (last !== undefined && end !== undefined) {
    out.push(end.x + last.nx * radius, end.y + last.ny * radius);
  }
  return out;
}

/**
 * The stroke's line grown by `radius`, as the flat points of one closed polygon: a circle for a
 * dot, and for a line its left side, a round cap at its end, its right side walked back and a
 * round cap at its start. Empty for a stroke with no point that is a number or a radius that is not
 * above 0.
 */
export function grownLine(points: readonly StrokePoint[], radius: number): number[] {
  const line = apart(points);
  const [first] = line;
  if (first === undefined || !Number.isFinite(radius) || !(radius > 0)) return [];
  const out: number[] = [];
  if (line.length === 1) {
    arc(out, first, radius, { x: 1, y: 0 }, Math.PI * 2);
    return out.slice(0, -2);
  }
  const forward = leftSide(line, radius);
  const backward = leftSide([...line].reverse(), radius);
  const last = line.at(-1) ?? first;
  const second = line.at(-2) ?? first;
  // The cap at the end turns from the left normal, through the direction the line runs, to the right.
  const endLength = Math.hypot(last.x - second.x, last.y - second.y) || 1;
  const endNormal = { x: -(last.y - second.y) / endLength, y: (last.x - second.x) / endLength };
  const next = line[1] ?? first;
  const startLength = Math.hypot(next.x - first.x, next.y - first.y) || 1;
  const startNormal = { x: (next.y - first.y) / startLength, y: -(next.x - first.x) / startLength };
  out.push(...forward.slice(0, -2));
  arc(out, last, radius, endNormal, -Math.PI);
  out.push(...backward.slice(2, -2));
  arc(out, first, radius, startNormal, -Math.PI);
  return out;
}
