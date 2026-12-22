/**
 * @module
 * The parts every shape outline is built from (ADR-0082): points and boxes in a block's own
 * coordinates, arcs and curves flattened into short straight segments, and the unit box scaled to
 * a size. Shared by the basic outlines (shapeOutlines.ts) and the flowchart library
 * (flowchartOutlines.ts, ADR-0241), so neither imports the other's geometry.
 */

/**
 * A point in a block's own coordinates, or in the unit box from 0 to 1 each way.
 */
export interface GeometryPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * A box in a block's own coordinates: its top left corner and its size.
 */
export interface GeometryRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * An outline's points at one size: the edge as a polygon, closed unless the outline is a stroke
 * (a brace); the open lines drawn inside it; and the box its text sits in.
 */
export interface OutlinePoints {
  readonly polygon: readonly GeometryPoint[];
  readonly closed: boolean;
  readonly details: readonly (readonly GeometryPoint[])[];
  readonly textBox: GeometryRect;
  /**
   * True when the polygon is an ellipse filling the box, which a card draws as true arcs (#1825).
   */
  readonly ellipse?: true;
}

/**
 * A point.
 */
export function point(x: number, y: number): GeometryPoint {
  return { x, y };
}

/**
 * Points in the unit box scaled to `w` by `h`.
 */
export function scaled(
  unit: readonly (readonly [number, number])[],
  w: number,
  h: number,
): GeometryPoint[] {
  return unit.map(([x, y]) => point(x * w, y * h));
}

/**
 * A box in the unit box scaled to `w` by `h`.
 */
export function scaledBox(
  left: number,
  top: number,
  right: number,
  bottom: number,
  w: number,
  h: number,
): GeometryRect {
  return { x: left * w, y: top * h, w: (right - left) * w, h: (bottom - top) * h };
}

/**
 * An arc of an ellipse centered on (`cx`, `cy`) with radii `rx` and `ry`, from angle `from` to
 * `to` in radians (0 is right, a quarter turn is down), in `segments` steps, both ends included.
 */
export function arc(
  center: GeometryPoint,
  rx: number,
  ry: number,
  angles: { readonly from: number; readonly to: number },
  segments: number,
): GeometryPoint[] {
  const points: GeometryPoint[] = [];
  for (let step = 0; step <= segments; step++) {
    const angle = angles.from + ((angles.to - angles.from) * step) / segments;
    points.push(point(center.x + rx * Math.cos(angle), center.y + ry * Math.sin(angle)));
  }
  return points;
}

/**
 * How many straight segments a quarter of a circle is drawn with at the least.
 */
const QUARTER_SEGMENTS = 8;

/**
 * The most a curve may stand from its polygon, in board units: half a screen pixel at the largest
 * zoom (400%), so no facet shows at any zoom (#1825).
 */
export const CURVE_ERROR = 0.5 / 4;

/**
 * The most segments a whole circle is cut into, however large.
 */
export const MOST_CIRCLE_SEGMENTS = 1_024;

/**
 * How many straight segments cut a whole circle or ellipse of `radius` (its larger one) so that no
 * point of the curve stands further than `CURVE_ERROR` from the polygon: the sagitta of a segment
 * is `radius * (1 - cos(half its angle))`. Never fewer than `least`, never more than
 * `MOST_CIRCLE_SEGMENTS`; a radius that is no number or is not above 0 gives `least`.
 */
export function circleSegments(radius: number, least: number): number {
  if (!Number.isFinite(radius) || !(radius > CURVE_ERROR)) return least;
  const half = Math.acos(1 - CURVE_ERROR / radius);
  const needed = Math.ceil(Math.PI / half);
  return Math.min(MOST_CIRCLE_SEGMENTS, Math.max(least, needed));
}

/**
 * A rectangle `w` by `h` from (`left`, `top`) with corners of `radius`, held to half the shorter
 * side, clockwise from the top left corner's end; a radius of 0 gives the four corners.
 */
export function roundedRect(box: GeometryRect, radius: number): GeometryPoint[] {
  const corner = Math.max(0, Math.min(radius, box.w / 2, box.h / 2));
  const { x, y, w, h } = box;
  if (!(corner > 0)) return [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)];
  const quarter = Math.PI / 2;
  const quarterSegments = Math.max(QUARTER_SEGMENTS, Math.ceil(circleSegments(corner, 0) / 4));
  // One quarter circle per corner, clockwise from the top right.
  const round = (cx: number, cy: number, from: number) =>
    arc(point(cx, cy), corner, corner, { from, to: from + quarter }, quarterSegments);
  return [
    ...round(x + w - corner, y + corner, -quarter),
    ...round(x + w - corner, y + h - corner, 0),
    ...round(x + corner, y + h - corner, quarter),
    ...round(x + corner, y + corner, 2 * quarter),
  ];
}

/**
 * A quadratic curve from `from` to `to` bent towards `control`, in `segments` steps, both ends
 * included.
 */
export function curve(
  from: GeometryPoint,
  control: GeometryPoint,
  to: GeometryPoint,
  segments: number,
): GeometryPoint[] {
  const points: GeometryPoint[] = [];
  for (let step = 0; step <= segments; step++) {
    const along = step / segments;
    const fromWeight = (1 - along) * (1 - along);
    const controlWeight = 2 * (1 - along) * along;
    const toWeight = along * along;
    points.push(point(
      fromWeight * from.x + controlWeight * control.x + toWeight * to.x,
      fromWeight * from.y + controlWeight * control.y + toWeight * to.y,
    ));
  }
  return points;
}

/**
 * An ellipse filling the box, its text in the largest box inside it.
 */
export function ellipse(w: number, h: number): OutlinePoints {
  const inset = (1 - Math.SQRT1_2) / 2;
  return {
    polygon: arc(
      point(w / 2, h / 2),
      w / 2,
      h / 2,
      { from: 0, to: 2 * Math.PI },
      circleSegments(Math.max(w, h) / 2, 64),
    ).slice(0, -1),
    closed: true,
    details: [],
    textBox: scaledBox(inset, inset, 1 - inset, 1 - inset, w, h),
    ellipse: true,
  };
}

/**
 * A wave along a box's bottom edge from `right` back to `left`, as an outline walks clockwise:
 * down on the left and up on the right, its middle at `base` of the box's height `h` from `top`.
 */
export function bottomWave(
  left: number,
  right: number,
  top: number,
  h: number,
  base: number,
): GeometryPoint[] {
  const wave: GeometryPoint[] = [];
  for (let step = 0; step <= 24; step++) {
    const along = 1 - step / 24;
    const y = top + h * (base - 0.1 * Math.sin(2 * Math.PI * along));
    wave.push(point(left + (right - left) * along, y));
  }
  return wave;
}
