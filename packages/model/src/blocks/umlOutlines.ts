/**
 * @module
 * Basic UML outlines (#994, ADR-0241), under names of our own with a `uml_` prefix, as the
 * reference whiteboard's API has none: a class and an interface with their compartments, an actor,
 * a use case, a component, a package, a note with its corner folded, a lifeline and a state. Each
 * is a polygon in a block's own coordinates, the lines drawn inside it, and the box its text sits
 * in, as the basic outlines are (shapeOutlines.ts).
 *
 * ```mermaid
 * flowchart LR
 *   NAME["uml_* name, width, height"] --> PICK{"Built here?"}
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
} from "./outlineParts.ts";

/**
 * A box filling `w` by `h`.
 */
function box(w: number, h: number): GeometryPoint[] {
  return [point(0, 0), point(w, 0), point(w, h), point(0, h)];
}

/**
 * A class: a box with its name in the top compartment, then lines closing its attributes and its
 * operations compartments; an interface has the name compartment alone.
 */
function compartments(w: number, h: number, lines: readonly number[]): OutlinePoints {
  const [first = 1] = lines;
  return {
    polygon: box(w, h),
    closed: true,
    details: lines.map((at) => [point(0, h * at), point(w, h * at)]),
    textBox: { x: 0, y: 0, w, h: h * first },
  };
}

/**
 * An actor: a stick figure in the top three quarters, drawn as one stroke with its head as a
 * circle, its name under it.
 */
function actor(w: number, h: number): OutlinePoints {
  const at = (x: number, y: number) => point(w * x, h * y);
  const head = Math.min(w * 0.15, h * 0.08);
  const neck = h * 0.04 + 2 * head;
  // Legs from the left foot up to the hip and down to the right, then back up the body to the
  // neck, along the arms and back.
  const figure = [
    at(0.25, 0.75),
    at(0.5, 0.5),
    at(0.75, 0.75),
    at(0.5, 0.5),
    point(w * 0.5, neck),
    at(0.5, 0.3),
    at(0.15, 0.3),
    at(0.85, 0.3),
    at(0.5, 0.3),
  ];
  return {
    polygon: figure,
    closed: false,
    details: [arc(point(w / 2, h * 0.04 + head), head, head, { from: 0, to: 2 * Math.PI }, 32)],
    textBox: { x: 0, y: h * 0.78, w, h: h * 0.22 },
  };
}

/**
 * A component: a box with two small boxes across its left edge, its name beside them.
 */
function component(w: number, h: number): OutlinePoints {
  const tab = { w: Math.min(w * 0.16, 24), h: Math.min(h * 0.14, 14) };
  const tabAt = (top: number) => [
    point(0, top),
    point(tab.w, top),
    point(tab.w, top + tab.h),
    point(0, top + tab.h),
  ];
  const inset = tab.w / 2;
  return {
    polygon: [point(inset, 0), point(w, 0), point(w, h), point(inset, h)],
    closed: true,
    details: [tabAt(h * 0.25), tabAt(h * 0.6)],
    textBox: { x: tab.w, y: 0, w: w - tab.w, h },
  };
}

/**
 * A package: a folder with a tab on its top left, its name in the body.
 */
function packageShape(w: number, h: number): OutlinePoints {
  const tab = h * 0.2;
  return {
    polygon: [
      point(0, 0),
      point(w * 0.4, 0),
      point(w * 0.4, tab),
      point(w, tab),
      point(w, h),
      point(0, h),
    ],
    closed: true,
    details: [[point(0, tab), point(w * 0.4, tab)]],
    textBox: { x: 0, y: tab, w, h: h - tab },
  };
}

/**
 * A note: a box with its top right corner folded down, the fold drawn inside.
 */
function note(w: number, h: number): OutlinePoints {
  const fold = Math.min(w, h) * 0.2;
  return {
    polygon: [point(0, 0), point(w - fold, 0), point(w, fold), point(w, h), point(0, h)],
    closed: true,
    details: [[point(w - fold, 0), point(w - fold, fold), point(w, fold)]],
    textBox: { x: 0, y: fold, w, h: h - fold },
  };
}

/**
 * A lifeline: a box at the top holding the name, and a line down the middle from it to the
 * bottom.
 */
function lifeline(w: number, h: number): OutlinePoints {
  const head = Math.min(h * 0.25, w * 0.5);
  return {
    polygon: box(w, head),
    closed: true,
    details: [[point(w / 2, head), point(w / 2, h)]],
    textBox: { x: 0, y: 0, w, h: head },
  };
}

/**
 * A state: a box with well rounded corners, a line under its name.
 */
function state(w: number, h: number): OutlinePoints {
  const line = h * 0.35;
  return {
    polygon: roundedRect({ x: 0, y: 0, w, h }, Math.min(w, h) * 0.25),
    closed: true,
    details: [[point(0, line), point(w, line)]],
    textBox: { x: 0, y: 0, w, h: line },
  };
}

/**
 * The points of a UML outline at `w` by `h`, or null for any other name.
 */
export function umlOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  switch (shape) {
    case "uml_class":
      return compartments(w, h, [0.3, 0.65]);
    case "uml_interface":
      return compartments(w, h, [0.3]);
    case "uml_actor":
      return actor(w, h);
    case "uml_use_case":
      return ellipse(w, h);
    case "uml_component":
      return component(w, h);
    case "uml_package":
      return packageShape(w, h);
    case "uml_note":
      return note(w, h);
    case "uml_lifeline":
      return lifeline(w, h);
    case "uml_state":
      return state(w, h);
    default:
      return null;
  }
}
