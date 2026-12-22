/**
 * @module
 * BPMN basics (#1030, ADR-0241), our own drawings under names with a `bpmn_` prefix: start,
 * intermediate and end events, a task and a subprocess, the exclusive, parallel and inclusive
 * gateways, a data object, a data store, a pool and a lane. Each is a polygon in a block's own
 * coordinates, the lines drawn inside it, and the box its text sits in, as the basic outlines are
 * (shapeOutlines.ts). The rest of the common set (events with triggers, typed and marked tasks,
 * the event-based and complex gateways, data input and output, #1251) builds on these in
 * bpmnSymbols.ts. Message flows and other line ends belong to connectors, not here.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["bpmn_* name, width, height"] --> PICK{"Built here?"}
 *   PICK -->|"yes"| POINTS["Polygon, details, text box"]
 *   PICK -->|"no"| NULL["null: another library draws it"]
 * ```
 */
import type { ShapeType } from "@notorious/protocol";
import {
  arc,
  ellipse,
  type GeometryPoint,
  type OutlinePoints,
  point,
  roundedRect,
  scaledBox,
} from "./outlineParts.ts";

/**
 * A ring inside an event's circle, `scale` of its size, about the same middle.
 */
function ring(w: number, h: number, scale: number): GeometryPoint[] {
  const full = { from: 0, to: 2 * Math.PI };
  return arc(point(w / 2, h / 2), (w / 2) * scale, (h / 2) * scale, full, 64);
}

/**
 * An event: a circle, with one ring inside it for an intermediate event and two close rings for
 * an end event's thick edge.
 */
export function event(w: number, h: number, rings: readonly number[]): OutlinePoints {
  return { ...ellipse(w, h), details: rings.map((scale) => ring(w, h, scale)) };
}

/**
 * A task: a box with rounded corners, a tenth of its shorter side.
 */
export function task(w: number, h: number): OutlinePoints {
  const box = { x: 0, y: 0, w, h };
  return {
    polygon: roundedRect(box, Math.min(w, h) * 0.1),
    closed: true,
    details: [],
    textBox: box,
  };
}

/**
 * A subprocess: a task with a small box holding a plus at the middle of its bottom edge, its text
 * above it.
 */
function subprocess(w: number, h: number): OutlinePoints {
  const side = Math.min(w, h) * 0.18;
  const left = (w - side) / 2;
  const top = h - side - Math.min(w, h) * 0.04;
  const marker = [
    point(left, top),
    point(left + side, top),
    point(left + side, top + side),
    point(left, top + side),
    point(left, top),
  ];
  const middle = point(w / 2, top + side / 2);
  const reach = side * 0.3;
  return {
    ...task(w, h),
    details: [
      marker,
      [point(middle.x - reach, middle.y), point(middle.x + reach, middle.y)],
      [point(middle.x, middle.y - reach), point(middle.x, middle.y + reach)],
    ],
    textBox: { x: 0, y: 0, w, h: top },
  };
}

/**
 * A gateway: a diamond with its marker in the middle, an X for exclusive, a plus for parallel and
 * a circle for inclusive.
 */
export function gateway(w: number, h: number, marker: "cross" | "plus" | "circle"): OutlinePoints {
  // The marker fills the middle fifth each way of the diamond.
  const middle = point(w / 2, h / 2);
  const rx = w * 0.2;
  const ry = h * 0.2;
  const lines = marker === "circle"
    ? [arc(middle, rx, ry, { from: 0, to: 2 * Math.PI }, 48)]
    : marker === "plus"
    ? [
      [point(middle.x - rx, middle.y), point(middle.x + rx, middle.y)],
      [point(middle.x, middle.y - ry), point(middle.x, middle.y + ry)],
    ]
    : [
      [
        point(middle.x - rx * 0.7, middle.y - ry * 0.7),
        point(middle.x + rx * 0.7, middle.y + ry * 0.7),
      ],
      [
        point(middle.x - rx * 0.7, middle.y + ry * 0.7),
        point(middle.x + rx * 0.7, middle.y - ry * 0.7),
      ],
    ];
  return {
    polygon: [point(w / 2, 0), point(w, h / 2), point(w / 2, h), point(0, h / 2)],
    closed: true,
    details: lines,
    textBox: scaledBox(0.25, 0.25, 0.75, 0.75, w, h),
  };
}

/**
 * A data object: a page with its top right corner folded, a third of its shorter side.
 */
export function dataObject(w: number, h: number): OutlinePoints {
  const fold = Math.min(w, h) * 0.3;
  return {
    polygon: [point(0, 0), point(w - fold, 0), point(w, fold), point(w, h), point(0, h)],
    closed: true,
    details: [[point(w - fold, 0), point(w - fold, fold), point(w, fold)]],
    textBox: { x: 0, y: fold, w, h: h - fold },
  };
}

/**
 * A data store: a cylinder with two more rims under its top one, its text below them.
 */
function dataStore(w: number, h: number): OutlinePoints {
  const ry = Math.min(h * 0.1, w * 0.25);
  const half = Math.PI;
  const top = point(w / 2, ry);
  const bottom = point(w / 2, h - ry);
  const rim = (y: number) => arc(point(w / 2, y), w / 2, ry, { from: half, to: 0 }, 24);
  return {
    polygon: [
      ...arc(bottom, w / 2, ry, { from: 0, to: half }, 24),
      ...arc(top, w / 2, ry, { from: half, to: 2 * half }, 24),
    ],
    closed: true,
    details: [rim(ry), rim(ry * 1.6), rim(ry * 2.2)],
    textBox: { x: 0, y: ry * 3.4, w, h: Math.max(0, h - ry * 4.4) },
  };
}

/**
 * A pool: a box with a band down its left for the participant's name; a lane shows the pool
 * split in two lanes across the rest. The text sits right of the band.
 */
function pool(w: number, h: number, lanes: boolean): OutlinePoints {
  const band = Math.min(w * 0.08, h * 0.5);
  const split = lanes ? [[point(band, h / 2), point(w, h / 2)]] : [];
  return {
    polygon: [point(0, 0), point(w, 0), point(w, h), point(0, h)],
    closed: true,
    details: [[point(band, 0), point(band, h)], ...split],
    textBox: { x: band, y: 0, w: w - band, h: lanes ? h / 2 : h },
  };
}

/**
 * The points of a BPMN outline at `w` by `h`, or null for any other name.
 */
export function bpmnOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  // Events, activities, gateways, data, then the pool and its lanes.
  switch (shape) {
    case "bpmn_start_event":
      return event(w, h, []);
    case "bpmn_intermediate_event":
      return event(w, h, [0.82]);
    case "bpmn_end_event":
      return event(w, h, [0.92, 0.86]);
    case "bpmn_task":
      return task(w, h);
    case "bpmn_subprocess":
      return subprocess(w, h);
    case "bpmn_gateway_exclusive":
      return gateway(w, h, "cross");
    case "bpmn_gateway_parallel":
      return gateway(w, h, "plus");
    case "bpmn_gateway_inclusive":
      return gateway(w, h, "circle");
    case "bpmn_data_object":
      return dataObject(w, h);
    case "bpmn_data_store":
      return dataStore(w, h);
    case "bpmn_pool":
      return pool(w, h, false);
    case "bpmn_lane":
      return pool(w, h, true);
    default:
      return null;
  }
}
