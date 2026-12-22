/**
 * @module
 * Each of the reference whiteboard's 21 basic outlines and nine flowchart outlines (#131) as points
 * (#53, ADR-0082), the rest of the reference whiteboard's flowchart set through
 * flowchartOutlines.ts, basic UML through umlOutlines.ts network shapes through networkOutlines.ts
 * (#994), BPMN through bpmnOutlines.ts (#1030) and bpmnSymbols.ts (#1251), and
 * wireframes through wireframeOutlines.ts (#1031, ADR-0241):
 * a closed polygon in a block's own coordinates, from 0 to its width across and 0 to its height
 * down, curves flattened into short straight segments; the lines drawn inside it that are not its
 * edge (a can's rim, a predefined process's sides); and the box its text sits in. A brace is a
 * stroke, not an area, so its polygon is an open line. Pure, so the canvas, the cards, the image
 * export and the connectors share one geometry (shapeGeometry.ts).
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["Outline name, width, height,<br/>corner radius"] --> UNIT["Polygon in the unit box<br/>or built at its size"]
 *   UNIT --> SCALED["Polygon, details, text box<br/>in the block's own units"]
 * ```
 */
import type { ShapeType } from "@notorious/protocol";
import { bpmnOutline } from "./bpmnOutlines.ts";
import { bpmnSymbolOutline } from "./bpmnSymbols.ts";
import { flowchartOutline } from "./flowchartOutlines.ts";
import { networkOutline } from "./networkOutlines.ts";
import { umlOutline } from "./umlOutlines.ts";
import { wireframeOutline } from "./wireframeOutlines.ts";
import {
  arc,
  bottomWave,
  curve,
  ellipse,
  type OutlinePoints,
  point,
  roundedRect,
  scaled,
  scaledBox,
} from "./outlineParts.ts";

export type { GeometryPoint, GeometryRect, OutlinePoints } from "./outlineParts.ts";
export { arc, roundedRect } from "./outlineParts.ts";

/**
 * A regular polygon or star with `count` outer points, the first straight up, stretched to fill
 * the unit box; `inner` is the inner points' radius for a star (0 for a polygon).
 */
function radial(count: number, inner: number): [number, number][] {
  const raw: [number, number][] = [];
  const step = inner > 0 ? Math.PI / count : (2 * Math.PI) / count;
  const corners = inner > 0 ? count * 2 : count;
  for (let index = 0; index < corners; index++) {
    const radius = inner > 0 && index % 2 === 1 ? inner : 1;
    const angle = -Math.PI / 2 + index * step;
    raw.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  return toUnitBox(raw);
}

/**
 * Points stretched so their bounds are the unit box.
 */
function toUnitBox(raw: readonly (readonly [number, number])[]): [number, number][] {
  const xs = raw.map(([x]) => x);
  const ys = raw.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left || 1;
  const height = Math.max(...ys) - top || 1;
  return raw.map(([x, y]) => [(x - left) / width, (y - top) / height]);
}

/**
 * The outlines that are straight lines in the unit box, each with its text box in the unit box:
 * left, top, right and bottom.
 */
const POLYGONS: Readonly<
  Partial<Record<ShapeType, { readonly unit: [number, number][]; readonly text: number[] }>>
> = Object.freeze({
  triangle: { unit: [[0.5, 0], [1, 1], [0, 1]], text: [0.25, 0.5, 0.75, 1] },
  rhombus: { unit: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], text: [0.2, 0.25, 0.8, 0.75] },
  parallelogram: { unit: [[0.25, 0], [1, 0], [0.75, 1], [0, 1]], text: [0.25, 0, 0.75, 1] },
  trapezoid: { unit: [[0.25, 0], [0.75, 0], [1, 1], [0, 1]], text: [0.25, 0, 0.75, 1] },
  pentagon: { unit: radial(5, 0), text: [0.2, 0.38, 0.8, 0.95] },
  hexagon: {
    unit: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
    text: [0.25, 0, 0.75, 1],
  },
  octagon: {
    unit: [[0.29, 0], [0.71, 0], [1, 0.29], [1, 0.71], [0.71, 1], [0.29, 1], [0, 0.71], [0, 0.29]],
    text: [0.15, 0.15, 0.85, 0.85],
  },
  star: { unit: radial(5, 0.382), text: [0.31, 0.39, 0.69, 0.76] },
  cross: {
    unit: [
      [1 / 3, 0],
      [2 / 3, 0],
      [2 / 3, 1 / 3],
      [1, 1 / 3],
      [1, 2 / 3],
      [2 / 3, 2 / 3],
      [2 / 3, 1],
      [1 / 3, 1],
      [1 / 3, 2 / 3],
      [0, 2 / 3],
      [0, 1 / 3],
      [1 / 3, 1 / 3],
    ],
    text: [0, 1 / 3, 1, 2 / 3],
  },
  right_arrow: {
    unit: [[0, 0.25], [0.65, 0.25], [0.65, 0], [1, 0.5], [0.65, 1], [0.65, 0.75], [0, 0.75]],
    text: [0, 0.25, 0.8, 0.75],
  },
  left_arrow: {
    unit: [[0, 0.5], [0.35, 0], [0.35, 0.25], [1, 0.25], [1, 0.75], [0.35, 0.75], [0.35, 1]],
    text: [0.2, 0.25, 1, 0.75],
  },
  flow_chart_decision: {
    unit: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
    text: [0.25, 0.25, 0.75, 0.75],
  },
  flow_chart_input_output: { unit: [[0.2, 0], [1, 0], [0.8, 1], [0, 1]], text: [0.2, 0, 0.8, 1] },
  flow_chart_manual_input: { unit: [[0, 0.25], [1, 0], [1, 1], [0, 1]], text: [0, 0.25, 1, 1] },
  flow_chart_preparation: {
    unit: [[0.15, 0], [0.85, 0], [1, 0.5], [0.85, 1], [0.15, 1], [0, 0.5]],
    text: [0.15, 0, 0.85, 1],
  },
  flow_chart_offpage_connector: {
    unit: [[0, 0], [1, 0], [1, 0.6], [0.5, 1], [0, 0.6]],
    text: [0, 0, 1, 0.6],
  },
  left_right_arrow: {
    unit: [
      [0, 0.5],
      [0.3, 0],
      [0.3, 0.25],
      [0.7, 0.25],
      [0.7, 0],
      [1, 0.5],
      [0.7, 1],
      [0.7, 0.75],
      [0.3, 0.75],
      [0.3, 1],
    ],
    text: [0.15, 0.25, 0.85, 0.75],
  },
});

/**
 * An outline drawn from straight lines in the unit box, at `w` by `h`.
 */
function polygonOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  const known = POLYGONS[shape];
  if (known === undefined) return null;
  const [left = 0, top = 0, right = 1, bottom = 1] = known.text;
  return {
    polygon: scaled(known.unit, w, h),
    closed: true,
    details: [],
    textBox: scaledBox(left, top, right, bottom, w, h),
  };
}

/**
 * A can (a cylinder seen from the side): a top and a bottom ellipse joined by straight sides, the
 * front half of the top ellipse drawn as its rim, its text between the rims.
 */
function can(w: number, h: number): OutlinePoints {
  const ry = Math.min(h * 0.12, w * 0.25);
  const half = Math.PI;
  const top = point(w / 2, ry);
  const bottom = point(w / 2, h - ry);
  return {
    polygon: [
      ...arc(bottom, w / 2, ry, { from: 0, to: half }, 24),
      ...arc(top, w / 2, ry, { from: half, to: 2 * half }, 24),
    ],
    closed: true,
    details: [arc(top, w / 2, ry, { from: half, to: 0 }, 24)],
    textBox: { x: 0, y: 2 * ry, w, h: Math.max(0, h - 3 * ry) },
  };
}

/**
 * A rounded speech bubble over the top four fifths of the box, its wedge pointing down at the
 * bottom left, its text in the bubble.
 */
function callout(w: number, h: number, radius: number): OutlinePoints {
  const bodyHeight = h * 0.8;
  const body = roundedRect({ x: 0, y: 0, w, h: bodyHeight }, radius);
  // The wedge goes into the bottom edge, which the rounded rectangle walks right to left.
  const bottomRight = body.findIndex((each) => each.y >= bodyHeight && each.x < w);
  const at = bottomRight < 0 ? body.length : bottomRight + 1;
  const wedge = [point(w * 0.35, bodyHeight), point(w * 0.15, h), point(w * 0.2, bodyHeight)];
  return {
    polygon: [...body.slice(0, at), ...wedge, ...body.slice(at)],
    closed: true,
    details: [],
    textBox: { x: 0, y: 0, w, h: bodyHeight },
  };
}

/**
 * A cloud: nine bumps around an ellipse, each a half wave outward between two points of it,
 * stretched to fill the box, its text in the middle.
 */
function cloud(w: number, h: number): OutlinePoints {
  const bumps = 9;
  const base = arc(point(0, 0), 1, 0.8, { from: 0, to: 2 * Math.PI }, bumps);
  const raw: [number, number][] = [];
  for (let bump = 0; bump < bumps; bump++) {
    const from = base[bump] ?? point(0, 0);
    const to = base[bump + 1] ?? point(0, 0);
    // The outward normal of the chord, and a bulge of half its length.
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    for (let step = 0; step < 8; step++) {
      const along = step / 8;
      const bulge = (length / 2) * Math.sin(Math.PI * along);
      raw.push([
        from.x + dx * along + (dy / length) * bulge,
        from.y + dy * along - (dx / length) * bulge,
      ]);
    }
  }
  return {
    polygon: scaled(toUnitBox(raw), w, h),
    closed: true,
    details: [],
    textBox: scaledBox(0.2, 0.25, 0.8, 0.75, w, h),
  };
}

/**
 * A flowchart terminator: a rectangle with fully round ends, its text between them.
 */
function terminator(w: number, h: number): OutlinePoints {
  const radius = Math.min(w, h) / 2;
  const across = w >= h ? radius : 0;
  const down = w >= h ? 0 : radius;
  return {
    polygon: roundedRect({ x: 0, y: 0, w, h }, radius),
    closed: true,
    details: [],
    textBox: { x: across * 0.6, y: down * 0.6, w: w - across * 1.2, h: h - down * 1.2 },
  };
}

/**
 * A flowchart document: a box whose bottom edge is one wave, down on the left and up on the
 * right, its text above the wave.
 */
function documentShape(w: number, h: number): OutlinePoints {
  return {
    polygon: [point(0, 0), point(w, 0), ...bottomWave(0, w, 0, h, 0.88)],
    closed: true,
    details: [],
    textBox: scaledBox(0, 0, 1, 0.78, w, h),
  };
}

/**
 * A flowchart delay: a box whose right end is a half ellipse, its text in the straight part and a
 * little of the curve.
 */
function delay(w: number, h: number): OutlinePoints {
  const rx = Math.min(w / 2, h / 2);
  const quarter = Math.PI / 2;
  return {
    polygon: [
      point(0, 0),
      ...arc(point(w - rx, h / 2), rx, h / 2, { from: -quarter, to: quarter }, 24),
      point(0, h),
    ],
    closed: true,
    details: [],
    textBox: { x: 0, y: 0, w: w - rx * 0.3, h },
  };
}

/**
 * A curly brace down the left quarter of the box, `{` opening right, or the right quarter, `}`
 * opening left: a stroke, not an area, its text in the rest of the box, beside it.
 */
function brace(w: number, h: number, opensRight: boolean): OutlinePoints {
  const width = w / 4;
  const outer = opensRight ? width : w - width;
  const middle = opensRight ? width / 2 : w - width / 2;
  const tip = opensRight ? 0 : w;
  const parts = [
    curve(point(outer, 0), point(middle, 0), point(middle, h * 0.1), 6),
    curve(point(middle, h * 0.4), point(middle, h * 0.5), point(tip, h * 0.5), 6),
    curve(point(tip, h * 0.5), point(middle, h * 0.5), point(middle, h * 0.6), 6),
    curve(point(middle, h * 0.9), point(middle, h), point(outer, h), 6),
  ];
  const gap = width * 1.2;
  return {
    polygon: parts.flat(),
    closed: false,
    details: [],
    textBox: { x: opensRight ? gap : 0, y: 0, w: w - gap, h },
  };
}

/**
 * The points of `shape` at `w` by `h` board units, with the corner radius a rectangle, a round
 * rectangle and a callout are drawn with. The sizes are finite and above 0 (shapeGeometry.ts
 * makes them so).
 */
export function outlinePoints(
  shape: ShapeType,
  w: number,
  h: number,
  radius: number,
): OutlinePoints {
  const box = { x: 0, y: 0, w, h };
  // Rectangles, curves and strokes are built at their size; the rest are polygons in the unit box.
  switch (shape) {
    case "rectangle":
    case "round_rectangle":
      return { polygon: roundedRect(box, radius), closed: true, details: [], textBox: box };
    case "flow_chart_process":
      return { polygon: roundedRect(box, 0), closed: true, details: [], textBox: box };
    case "flow_chart_terminator":
      return terminator(w, h);
    case "flow_chart_document":
      return documentShape(w, h);
    case "flow_chart_delay":
      return delay(w, h);
    case "flow_chart_predefined_process":
      return {
        polygon: roundedRect(box, 0),
        closed: true,
        details: [[point(w * 0.1, 0), point(w * 0.1, h)], [point(w * 0.9, 0), point(w * 0.9, h)]],
        textBox: { x: w * 0.1, y: 0, w: w * 0.8, h },
      };
    case "circle":
      return ellipse(w, h);
    case "can":
      return can(w, h);
    case "wedge_round_rectangle_callout":
      return callout(w, h, radius);
    case "cloud":
      return cloud(w, h);
    case "left_brace":
      return brace(w, h, true);
    case "right_brace":
      return brace(w, h, false);
    case "flow_chart_magnetic_disk":
      return can(w, h);
    case "flow_chart_note_curly_left":
      return brace(w, h, true);
    case "flow_chart_note_curly_right":
      return brace(w, h, false);
    default:
      return flowchartOutline(shape, w, h) ?? umlOutline(shape, w, h) ??
        networkOutline(shape, w, h) ?? bpmnOutline(shape, w, h) ??
        bpmnSymbolOutline(shape, w, h) ??
        wireframeOutline(shape, w, h) ??
        polygonOutline(shape, w, h) ??
        { polygon: roundedRect(box, 0), closed: true, details: [], textBox: box };
  }
}
