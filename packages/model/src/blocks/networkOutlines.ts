/**
 * @module
 * Basic network outlines (#994, ADR-0241), under names of our own with a `network_` prefix, as
 * the reference whiteboard's API has none: a server tower, a database, a router, a switch, a
 * firewall, a laptop, a phone and a user. Each is a polygon in a block's own coordinates, the lines
 * drawn inside it, and the box its text sits in, as the basic outlines are (shapeOutlines.ts).
 *
 * ```mermaid
 * flowchart LR
 *   NAME["network_* name, width, height"] --> PICK{"Built here?"}
 *   PICK -->|"yes"| POINTS["Polygon, details, text box"]
 *   PICK -->|"no"| NULL["null: another library draws it"]
 * ```
 */
import type { ShapeType } from "@notorious/protocol";
import { arc, type GeometryPoint, type OutlinePoints, point, roundedRect } from "./outlineParts.ts";

/**
 * A box filling `w` by `h`.
 */
function box(w: number, h: number): GeometryPoint[] {
  return [point(0, 0), point(w, 0), point(w, h), point(0, h)];
}

/**
 * A cylinder seen from the side, its ends ellipses `depth` of its height deep: the top's front
 * half drawn as its rim, and, for a router, two lines crossing on its top.
 */
function cylinder(w: number, h: number, depth: number, crossed: boolean): OutlinePoints {
  const ry = Math.min(h * depth, w * 0.25);
  const half = Math.PI;
  const top = point(w / 2, ry);
  const bottom = point(w / 2, h - ry);
  const cross = crossed
    ? [[point(w * 0.3, ry * 0.5), point(w * 0.7, ry * 1.5)], [
      point(w * 0.3, ry * 1.5),
      point(w * 0.7, ry * 0.5),
    ]]
    : [];
  return {
    polygon: [
      ...arc(bottom, w / 2, ry, { from: 0, to: half }, 24),
      ...arc(top, w / 2, ry, { from: half, to: 2 * half }, 24),
    ],
    closed: true,
    details: [arc(top, w / 2, ry, { from: half, to: 0 }, 24), ...cross],
    textBox: { x: 0, y: 2 * ry, w, h: Math.max(0, h - 3 * ry) },
  };
}

/**
 * A server tower: a box with three slots across its top half, its name in the bottom half.
 */
function server(w: number, h: number): OutlinePoints {
  const slot = (at: number) => [point(w * 0.15, h * at), point(w * 0.85, h * at)];
  return {
    polygon: box(w, h),
    closed: true,
    details: [slot(0.15), slot(0.27), slot(0.39)],
    textBox: { x: 0, y: h * 0.5, w, h: h * 0.5 },
  };
}

/**
 * A switch: a flat box with an arrow right along its top and one left along its bottom, its name
 * between them.
 */
function networkSwitch(w: number, h: number): OutlinePoints {
  const head = Math.min(w * 0.06, h * 0.12);
  const right = (y: number) => [
    point(w * 0.15, y),
    point(w * 0.85, y),
    point(w * 0.85 - head, y - head),
    point(w * 0.85, y),
    point(w * 0.85 - head, y + head),
  ];
  const left = (y: number) => [
    point(w * 0.85, y),
    point(w * 0.15, y),
    point(w * 0.15 + head, y - head),
    point(w * 0.15, y),
    point(w * 0.15 + head, y + head),
  ];
  return {
    polygon: box(w, h),
    closed: true,
    details: [right(h * 0.2), left(h * 0.8)],
    textBox: { x: 0, y: h * 0.3, w, h: h * 0.4 },
  };
}

/**
 * A firewall: a brick wall, three courses of bricks, each course's joints halfway along the one
 * below.
 */
function firewall(w: number, h: number): OutlinePoints {
  const courses = [1 / 3, 2 / 3].map((at) => [point(0, h * at), point(w, h * at)]);
  const joint = (
    x: number,
    from: number,
    to: number,
  ) => [point(w * x, h * from), point(w * x, h * to)];
  return {
    polygon: box(w, h),
    closed: true,
    details: [
      ...courses,
      joint(0.5, 0, 1 / 3),
      joint(0.25, 1 / 3, 2 / 3),
      joint(0.75, 1 / 3, 2 / 3),
      joint(0.5, 2 / 3, 1),
    ],
    textBox: { x: 0, y: 0, w, h },
  };
}

/**
 * A laptop: its screen above a wider base, its name on the screen.
 */
function laptop(w: number, h: number): OutlinePoints {
  const at = (x: number, y: number) => point(w * x, h * y);
  return {
    polygon: [
      at(0.1, 0),
      at(0.9, 0),
      at(0.9, 0.75),
      at(1, 0.9),
      at(1, 1),
      at(0, 1),
      at(0, 0.9),
      at(
        0.1,
        0.75,
      ),
    ],
    closed: true,
    details: [[at(0.1, 0.75), at(0.9, 0.75)], [at(0, 0.9), at(1, 0.9)]],
    textBox: { x: w * 0.15, y: h * 0.05, w: w * 0.7, h: h * 0.65 },
  };
}

/**
 * A phone: a tall box with round corners, a speaker line at its top and a button line at its
 * bottom, its name between them.
 */
function phone(w: number, h: number): OutlinePoints {
  const radius = Math.min(w, h) * 0.15;
  return {
    polygon: roundedRect({ x: 0, y: 0, w, h }, radius),
    closed: true,
    details: [
      [point(w * 0.4, h * 0.06), point(w * 0.6, h * 0.06)],
      [point(w * 0.42, h * 0.93), point(w * 0.58, h * 0.93)],
    ],
    textBox: { x: 0, y: h * 0.12, w, h: h * 0.74 },
  };
}

/**
 * A user: a head over rounded shoulders in the top three quarters, drawn as a stroke hit anywhere
 * in its box, as the actor is, its name under it.
 */
function user(w: number, h: number): OutlinePoints {
  const head = Math.min(w * 0.18, h * 0.16);
  const shoulders = h * 0.75;
  const quarter = Math.PI / 2;
  const dome = arc(point(w / 2, shoulders), w * 0.4, h * 0.3, {
    from: 2 * quarter,
    to: 4 * quarter,
  }, 24);
  return {
    polygon: [...dome, point(w * 0.1, shoulders)],
    closed: false,
    details: [arc(point(w / 2, h * 0.02 + head), head, head, { from: 0, to: 2 * Math.PI }, 32)],
    textBox: { x: 0, y: h * 0.78, w, h: h * 0.22 },
  };
}

/**
 * The points of a network outline at `w` by `h`, or null for any other name.
 */
export function networkOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  switch (shape) {
    case "network_server":
      return server(w, h);
    case "network_database":
      return cylinder(w, h, 0.12, false);
    case "network_router":
      return cylinder(w, h, 0.25, true);
    case "network_switch":
      return networkSwitch(w, h);
    case "network_firewall":
      return firewall(w, h);
    case "network_laptop":
      return laptop(w, h);
    case "network_phone":
      return phone(w, h);
    case "network_user":
      return user(w, h);
    default:
      return null;
  }
}
