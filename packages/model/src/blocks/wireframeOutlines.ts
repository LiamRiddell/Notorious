/**
 * @module
 * Wireframe shapes (#1031, ADR-0241), our own drawings under names with a `wireframe_` prefix: a
 * browser window, phone and tablet frames, a button, a text input, a checkbox, a radio button, a
 * toggle, a dropdown, an image placeholder, an avatar and a nav bar. Each is a polygon in a
 * block's own coordinates, the lines drawn inside it, and the box its text sits in, as the basic
 * outlines are (shapeOutlines.ts). A checkbox, a radio button and a toggle are strokes, a control
 * and its label with no box round them, so a press anywhere in their box takes them.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["wireframe_* name, width, height"] --> PICK{"Built here?"}
 *   PICK -->|"yes"| POINTS["Polygon, details, text box"]
 *   PICK -->|"no"| NULL["null: another library draws it"]
 * ```
 */
import type { ShapeType } from "@notorious/protocol";
import {
  arc,
  type GeometryPoint,
  type GeometryRect,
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
 * A whole ellipse about `center`, as a closed line of points.
 */
function oval(center: GeometryPoint, rx: number, ry: number): GeometryPoint[] {
  return arc(center, rx, ry, { from: 0, to: 2 * Math.PI }, 32);
}

/**
 * A rectangle's edge as a closed line: its corners and the first again.
 */
function frameLine(rect: GeometryRect, radius = 0): GeometryPoint[] {
  const points = roundedRect(rect, radius);
  const first = points[0];
  return first === undefined ? points : [...points, first];
}

/**
 * A browser window: a bar across its top with three dots and an address field, the page below.
 */
function browser(w: number, h: number): OutlinePoints {
  const bar = Math.min(h * 0.15, 40);
  const dot = bar * 0.15;
  const dots = [1, 2, 3].map((index) => oval(point(bar * 0.4 * index, bar / 2), dot, dot));
  const field = { x: bar * 1.6, y: bar * 0.25, w: Math.max(0, w - bar * 2), h: bar * 0.5 };
  return {
    polygon: frameLine({ x: 0, y: 0, w, h }, Math.min(w, h) * 0.03).slice(0, -1),
    closed: true,
    details: [[point(0, bar), point(w, bar)], ...dots, frameLine(field, field.h / 2)],
    textBox: { x: 0, y: bar, w, h: h - bar },
  };
}

/**
 * A device: a body with round corners and its screen inset; a phone shows a speaker over its
 * screen, a tablet a camera beside it.
 */
function device(w: number, h: number, phone: boolean): OutlinePoints {
  const short = Math.min(w, h);
  const inset = short * (phone ? 0.06 : 0.07);
  const top = phone ? short * 0.18 : inset;
  const bottom = phone ? short * 0.18 : inset;
  const side = phone ? inset : short * 0.12;
  const screen = {
    x: side,
    y: top,
    w: Math.max(0, w - 2 * side),
    h: Math.max(0, h - top - bottom),
  };
  const mark = phone
    ? [point(w * 0.4, top / 2), point(w * 0.6, top / 2)]
    : oval(point(side / 2, h / 2), side * 0.15, side * 0.15);
  return {
    polygon: roundedRect({ x: 0, y: 0, w, h }, short * (phone ? 0.14 : 0.08)),
    closed: true,
    details: [frameLine(screen), mark],
    textBox: screen,
  };
}

/**
 * A control drawn at the left of its box, its label to its right: a checkbox's box with a tick, a
 * radio button's ring with its dot, or a toggle's track with its knob at the right, on.
 */
function control(w: number, h: number, look: "checkbox" | "radio" | "toggle"): OutlinePoints {
  const size = Math.min(h * 0.6, w * 0.3);
  const top = (h - size) / 2;
  const left = Math.min(h * 0.2, w * 0.05);
  const across = look === "toggle" ? size * 1.8 : size;
  const middle = point(left + across / 2, h / 2);
  // The control itself, then what it holds, then the label's box beside it.
  const outline = look === "radio" ? oval(middle, size / 2, size / 2) : frameLine(
    { x: left, y: top, w: across, h: size },
    look === "toggle" ? size / 2 : size * 0.15,
  );
  const inside = look === "checkbox"
    ? [
      point(left + size * 0.22, h / 2),
      point(left + size * 0.42, top + size * 0.72),
      point(
        left + size * 0.78,
        top + size * 0.28,
      ),
    ]
    : look === "radio"
    ? oval(middle, size * 0.22, size * 0.22)
    : oval(point(left + across - size / 2, h / 2), size * 0.36, size * 0.36);
  const labelX = left + across + left;
  return {
    polygon: outline,
    closed: false,
    details: [inside],
    textBox: { x: labelX, y: 0, w: Math.max(0, w - labelX), h },
  };
}

/**
 * A field: a box with the text in it, a text input's caret at its start, or a dropdown's chevron
 * after a line at its end.
 */
function field(w: number, h: number, dropdown: boolean): OutlinePoints {
  const pad = Math.min(h * 0.3, w * 0.06);
  // A text input: the caret a little in from its left edge, the text after it.
  if (!dropdown) {
    return {
      polygon: box(w, h),
      closed: true,
      details: [[point(pad, h * 0.25), point(pad, h * 0.75)]],
      textBox: { x: pad * 1.5, y: 0, w: Math.max(0, w - pad * 2), h },
    };
  }
  // A dropdown: a square at its right end, cut off by a line, holding the chevron.
  const end = Math.min(h, w * 0.3);
  const chevron = point(w - end / 2, h / 2);
  const reach = end * 0.18;
  return {
    polygon: box(w, h),
    closed: true,
    details: [
      [point(w - end, 0), point(w - end, h)],
      [
        point(chevron.x - reach, chevron.y - reach / 2),
        point(chevron.x, chevron.y + reach / 2),
        point(chevron.x + reach, chevron.y - reach / 2),
      ],
    ],
    textBox: { x: 0, y: 0, w: w - end, h },
  };
}

/**
 * An image placeholder: a box with hills along its bottom and a sun above them.
 */
function image(w: number, h: number): OutlinePoints {
  const at = (x: number, y: number) => point(w * x, h * y);
  const sun = Math.min(w, h) * 0.08;
  return {
    polygon: box(w, h),
    closed: true,
    details: [
      [at(0.08, 0.85), at(0.35, 0.5), at(0.55, 0.72), at(0.7, 0.58), at(0.92, 0.85)],
      oval(at(0.72, 0.28), sun, sun),
    ],
    textBox: { x: 0, y: 0, w, h },
  };
}

/**
 * An avatar: a circle holding a head over shoulders.
 */
function avatar(w: number, h: number): OutlinePoints {
  const inset = (1 - Math.SQRT1_2) / 2;
  const half = Math.PI;
  return {
    polygon: oval(point(w / 2, h / 2), w / 2, h / 2).slice(0, -1),
    closed: true,
    details: [
      oval(point(w / 2, h * 0.38), w * 0.16, h * 0.16),
      arc(point(w / 2, h * 0.86), w * 0.3, h * 0.24, { from: half, to: 2 * half }, 24),
    ],
    textBox: { x: w * inset, y: h * inset, w: w * (1 - 2 * inset), h: h * (1 - 2 * inset) },
  };
}

/**
 * A nav bar: a wide box with a menu's three lines at its start, its title beside them.
 */
function navBar(w: number, h: number): OutlinePoints {
  const pad = Math.min(h * 0.3, w * 0.04);
  const length = Math.min(h * 0.5, w * 0.08);
  const lines = [0.35, 0.5, 0.65].map((at) => [point(pad, h * at), point(pad + length, h * at)]);
  const start = pad * 2 + length;
  return {
    polygon: box(w, h),
    closed: true,
    details: lines,
    textBox: { x: start, y: 0, w: Math.max(0, w - start), h },
  };
}

/**
 * A button: a box with round corners, a quarter of its height, its label in it.
 */
function button(w: number, h: number): OutlinePoints {
  const whole = { x: 0, y: 0, w, h };
  return {
    polygon: roundedRect(whole, Math.min(w, h) * 0.25),
    closed: true,
    details: [],
    textBox: whole,
  };
}

/**
 * The points of a wireframe outline at `w` by `h`, or null for any other name.
 */
export function wireframeOutline(shape: ShapeType, w: number, h: number): OutlinePoints | null {
  // Frames, then controls, then content.
  switch (shape) {
    case "wireframe_browser":
      return browser(w, h);
    case "wireframe_phone":
      return device(w, h, true);
    case "wireframe_tablet":
      return device(w, h, false);
    case "wireframe_button":
      return button(w, h);
    case "wireframe_text_input":
      return field(w, h, false);
    case "wireframe_checkbox":
      return control(w, h, "checkbox");
    case "wireframe_radio":
      return control(w, h, "radio");
    case "wireframe_toggle":
      return control(w, h, "toggle");
    case "wireframe_dropdown":
      return field(w, h, true);
    case "wireframe_image":
      return image(w, h);
    case "wireframe_avatar":
      return avatar(w, h);
    case "wireframe_nav_bar":
      return navBar(w, h);
    default:
      return null;
  }
}
