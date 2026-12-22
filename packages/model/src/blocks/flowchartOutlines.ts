/**
 * @module
 * The rest of the reference whiteboard's flowchart outlines (#994, ADR-0241), under the reference
 * whiteboard's names so a board imported from the reference whiteboard keeps each one: connectors
 * (a circle, or, summing junction), storage (direct access, internal and stored data), display,
 * manual operation, merge, multiple documents, an annotation bracket and the second predefined
 * process. Each is a polygon in a block's own coordinates, the lines drawn inside it, and the box
 * its text sits in, as the basic outlines are (shapeOutlines.ts, which also gives a database the
 * can's outline and the curly notes the braces').
 *
 * ```mermaid
 * flowchart LR
 *   NAME["flow_chart_* name, width, height"] --> PICK{"Built here?"}
 *   PICK -->|"yes"| POINTS["Polygon, details, text box"]
 *   PICK -->|"no"| NULL["null: shapeOutlines.ts draws it"]
 * ```
 */
import type { ShapeType } from "@notorious/protocol";
import {
  arc,
  bottomWave,
  ellipse,
  type GeometryPoint,
  type OutlinePoints,
  point,
  scaled,
  scaledBox,
} from "./outlineParts.ts";

/**
 * The outlines that are straight lines in the unit box, each with its text box in the unit box:
 * left, top, right and bottom.
 */
const POLYGONS: Readonly<
  Partial<Record<ShapeType, { readonly unit: [number, number][]; readonly text: number[] }>>
> = Object.freeze({
  flow_chart_manual_operation: {
    unit: [[0, 0], [1, 0], [0.8, 1], [0.2, 1]],
    text: [0.2, 0, 0.8, 1],
  },
  flow_chart_merge: { unit: [[0, 0], [1, 0], [0.5, 1]], text: [0.25, 0, 0.75, 0.5] },
});

/**
 * A circle with lines through its middle: a plus for an or, an X for a summing junction, none for
 * an on-page connector. The lines end on the edge.
 */
function markedCircle(w: number, h: number, mark: "plus" | "cross" | "none"): OutlinePoints {
  const circle = ellipse(w, h);
  const center = point(w / 2, h / 2);
  const onEdge = (angle: number) =>
    point(center.x + (w / 2) * Math.cos(angle), center.y + (h / 2) * Math.sin(angle));
  // Two lines through the middle, upright and level for a plus, at 45 degrees for an X.
  const tilt = mark === "cross" ? Math.PI / 4 : 0;
  const details = mark === "none" ? [] : [
    [onEdge(tilt), onEdge(tilt + Math.PI)],
    [onEdge(tilt + Math.PI / 2), onEdge(tilt + (3 * Math.PI) / 2)],
  ];
  return { ...circle, details };
}

/**
 * A cylinder on its side (direct access storage): a left and a right half ellipse joined by
 * straight edges, the near half of the right end drawn as its rim, its text between the ends.
 */
function drum(w: number, h: number): OutlinePoints {
  const rx = Math.min(w * 0.12, h * 0.25);
  const quarter = Math.PI / 2;
  const left = point(rx, h / 2);
  const right = point(w - rx, h / 2);
  return {
    polygon: [
      ...arc(left, rx, h / 2, { from: quarter, to: 3 * quarter }, 24),
      ...arc(right, rx, h / 2, { from: -quarter, to: quarter }, 24),
    ],
    closed: true,
    details: [arc(right, rx, h / 2, { from: quarter, to: 3 * quarter }, 24)],
    textBox: { x: rx, y: 0, w: Math.max(0, w - 3 * rx), h },
  };
}

/**
 * Internal storage: a box with a line across near its top and one down near its left, its text in
 * the corner they leave.
 */
function internalStorage(w: number, h: number): OutlinePoints {
  const across = h * 0.15;
  const down = w * 0.15;
  return {
    polygon: scaled([[0, 0], [1, 0], [1, 1], [0, 1]], w, h),
    closed: true,
    details: [[point(0, across), point(w, across)], [point(down, 0), point(down, h)]],
    textBox: { x: down, y: across, w: w - down, h: h - across },
  };
}

/**
 * Stored data: a box whose left end bows out and whose right end bows in, the same curve, its
 * text between them.
 */
function storedData(w: number, h: number): OutlinePoints {
  const depth = Math.min(w * 0.15, h * 0.3);
  const quarter = Math.PI / 2;
  const leftEnd = arc(point(depth, h / 2), depth, h / 2, { from: quarter, to: 3 * quarter }, 24);
  const rightEnd = arc(point(w, h / 2), depth, h / 2, { from: -quarter, to: -3 * quarter }, 24);
  return {
    polygon: [...leftEnd, ...rightEnd],
    closed: true,
    details: [],
    textBox: { x: depth, y: 0, w: Math.max(0, w - 2 * depth), h },
  };
}

/**
 * A display: a point on the left, straight top and bottom, and a round right end, its text
 * between the point and the curve.
 */
function display(w: number, h: number): OutlinePoints {
  const tip = w * 0.2;
  const rx = Math.min(w * 0.2, h / 2);
  const quarter = Math.PI / 2;
  return {
    polygon: [
      point(0, h / 2),
      point(tip, 0),
      ...arc(point(w - rx, h / 2), rx, h / 2, { from: -quarter, to: quarter }, 24),
      point(tip, h),
    ],
    closed: true,
    details: [],
    textBox: { x: tip, y: 0, w: Math.max(0, w - tip - rx * 0.5), h },
  };
}

/**
 * Multiple documents: three pages stacked down to the left, the front one's bottom a wave; the
 * edges of the back pages that show inside the stack are drawn as lines, the text on the front.
 */
function multidocument(w: number, h: number): OutlinePoints {
  // Each page is 0.8 of the box; the back one at the top right, each next a tenth down and left.
  const at = (x: number, y: number) => point(w * x, h * y);
  // Clockwise round the stack: the steps up the left, the back page's top and right, the
  // middle's and the front's lower right corners, then the front's wave back to the left.
  const polygon: GeometryPoint[] = [
    at(0, 0.2),
    at(0.1, 0.2),
    at(0.1, 0.1),
    at(0.2, 0.1),
    at(0.2, 0),
    at(1, 0),
    at(1, 0.8),
    at(0.9, 0.8),
    at(0.9, 0.9),
    at(0.8, 0.9),
    ...bottomWave(0, w * 0.8, h * 0.2, h * 0.8, 0.88),
  ];
  return {
    polygon,
    closed: true,
    // The front and middle pages' tops and right sides, inside the stack.
    details: [[at(0.1, 0.2), at(0.8, 0.2), at(0.8, 0.9)], [
      at(0.2, 0.1),
      at(0.9, 0.1),
      at(0.9, 0.8),
    ]],
    textBox: scaledBox(0, 0.2, 0.8, 0.82, w, h),
  };
}

/**
 * An annotation: a square bracket down the left of the box, opening right, a stroke and not an
 * area, its text beside it.
 */
function annotation(w: number, h: number): OutlinePoints {
  const arm = w * 0.15;
  return {
    polygon: [point(arm, 0), point(0, 0), point(0, h), point(arm, h)],
    closed: false,
    details: [],
    textBox: { x: arm * 1.2, y: 0, w: w - arm * 1.2, h },
  };
}

/**
 * The second predefined process: a box with a line across near its top and near its bottom, its
 * text between them.
 */
function predefinedAcross(w: number, h: number): OutlinePoints {
  const inset = h * 0.15;
  return {
    polygon: scaled([[0, 0], [1, 0], [1, 1], [0, 1]], w, h),
    closed: true,
    details: [[point(0, inset), point(w, inset)], [point(0, h - inset), point(w, h - inset)]],
    textBox: { x: 0, y: inset, w, h: h - 2 * inset },
  };
}

/**
 * The points of a flowchart outline built here at `w` by `h`, or null for any other name.
 */
export function flowchartOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  switch (shape) {
    case "flow_chart_connector":
      return markedCircle(w, h, "none");
    case "flow_chart_or":
      return markedCircle(w, h, "plus");
    case "flow_chart_summing_junction":
      return markedCircle(w, h, "cross");
    case "flow_chart_magnetic_drum":
      return drum(w, h);
    case "flow_chart_internal_storage":
      return internalStorage(w, h);
    case "flow_chart_online_storage":
      return storedData(w, h);
    case "flow_chart_display":
      return display(w, h);
    case "flow_chart_multidocument":
      return multidocument(w, h);
    case "flow_chart_note_square":
      return annotation(w, h);
    case "flow_chart_predefined_process_2":
      return predefinedAcross(w, h);
    default: {
      // The straight-edged ones from the unit box.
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
  }
}
