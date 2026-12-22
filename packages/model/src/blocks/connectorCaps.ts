/**
 * @module
 * The cap drawn at each end of a connector (ADR-0100, #90), worked out in board units from the
 * end's point, the direction the line arrives in and its width, so every drawing of a connector
 * (the canvas at every zoom, the overlay, an image export and the toolbar's previews) draws the
 * same cap. A cap is drawn as outlines filled in the line's color (`solid`), outlines filled in the
 * board's color and edged in the line's (`hollow`, the reference whiteboard's open caps), and open
 * runs stroked at the line's width (`strokes`, the open arrow and the entity relationship marks),
 * and the line stops
 * `inset` short of the end so a wide line never pokes through its cap. A cap never takes more than
 * the room it is given, half the line: one that would is drawn smaller, whole.
 *
 * Every cap is the reference whiteboard's: `stealth` a notched arrowhead (the default end),
 * `rounded_stealth` the same with soft corners, `arrow` an open V, `filled_triangle` and
 * `triangle`, `filled_diamond` and
 * `diamond`, `filled_oval` and `oval`, and the crow's foot marks `erd_one`, `erd_only_one`,
 * `erd_many`, `erd_one_or_many`, `erd_zero_or_one` and `erd_zero_or_many`.
 *
 * ```mermaid
 * flowchart LR
 *   END["End point, direction, width, room"] --> SIZE["Head length from the width, within the room"]
 *   SIZE --> SHAPE{"cap"}
 *   SHAPE -->|"none"| NONE["No drawing, the line to the end"]
 *   SHAPE -->|"arrowheads, triangles, diamonds, ovals"| OUTLINE["Solid or hollow outlines"]
 *   SHAPE -->|"arrow, erd"| RUNS["Runs, a hollow circle for zero"]
 * ```
 */
import type { ConnectorCap } from "@notorious/protocol";

/**
 * A point on the board, in board units.
 */
export interface CapPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * How one cap is drawn, in board units.
 */
export interface CapDrawing {
  /**
   * Closed outlines filled in the line's color.
   */
  readonly solid: readonly (readonly CapPoint[])[];
  /**
   * Closed outlines filled in the board's color and outlined in the line's: an open cap.
   */
  readonly hollow: readonly (readonly CapPoint[])[];
  /**
   * Open runs stroked in the line's color at its width.
   */
  readonly strokes: readonly (readonly CapPoint[])[];
}

/**
 * A cap worked out: its drawing, or null for none, and how far short of the end the line stops.
 */
export interface PlacedCap {
  readonly drawing: CapDrawing | null;
  readonly inset: number;
}

/**
 * How long an arrowhead is for a line `width` units wide: four widths and four units, so a thin
 * line's head can still be seen and a thick line's head stays wider than the line.
 */
export function arrowLength(width: number): number {
  return 4 * width + 4;
}

/**
 * How many sides an oval's outline has: round to the eye at any size a line is drawn.
 */
export const OVAL_SIDES = 24;

/**
 * No cap: nothing drawn, the line running to the end.
 */
const NO_CAP: PlacedCap = Object.freeze({ drawing: null, inset: 0 });

/**
 * Where a cap is drawn: a point `along` back from the tip towards the line and `across` to one
 * side of it, in board units.
 */
type CapFrame = (along: number, across: number) => CapPoint;

/**
 * One cap's shape: how long it is along the line as a share of the head's length (so the room
 * shrinks it whole), and its drawing at a head length.
 */
interface CapShape {
  readonly length: number;
  draw(at: CapFrame, head: number): PlacedCap;
}

/**
 * A drawing of solid outlines.
 */
function solid(outline: CapPoint[], inset: number): PlacedCap {
  return { drawing: { solid: [outline], hollow: [], strokes: [] }, inset };
}

/**
 * A drawing of a hollow outline.
 */
function hollow(outline: CapPoint[], inset: number): PlacedCap {
  return { drawing: { solid: [], hollow: [outline], strokes: [] }, inset };
}

/**
 * A drawing of runs, with hollow outlines drawn over them; the line runs to the tip.
 */
function marks(strokes: CapPoint[][], circles: CapPoint[][] = []): PlacedCap {
  return { drawing: { solid: [], hollow: circles, strokes }, inset: 0 };
}

/**
 * The outline of a circle `radius` wide whose middle is `middle` back from the tip.
 */
function circle(at: CapFrame, middle: number, radius: number): CapPoint[] {
  return Array.from({ length: OVAL_SIDES }, (_, index) => {
    const turn = (index / OVAL_SIDES) * Math.PI * 2;
    return at(middle + Math.cos(turn) * radius, Math.sin(turn) * radius);
  });
}

/**
 * A bar across the line `along` back from the tip, `half` to each side.
 */
function bar(at: CapFrame, along: number, half: number): CapPoint[] {
  return [at(along, half), at(along, -half)];
}

/**
 * A crow's foot: prongs meeting on the line `along` back from the tip and spreading `half` to each
 * side at it; the line itself is its middle prong.
 */
function crowsFoot(at: CapFrame, along: number, half: number): CapPoint[][] {
  return [[at(along, 0), at(0, half)], [at(along, 0), at(0, -half)]];
}

/**
 * A triangle's outline: the tip and the two back corners.
 */
function triangle(at: CapFrame, head: number): CapPoint[] {
  return [at(0, 0), at(head, head * 0.4), at(head, -head * 0.4)];
}

/**
 * A diamond's outline, 1.2 heads long.
 */
function diamond(at: CapFrame, head: number): CapPoint[] {
  const long = head * 1.2;
  return [at(0, 0), at(long / 2, head * 0.4), at(long, 0), at(long / 2, -head * 0.4)];
}

/**
 * The arrowheads: the reference whiteboard's notched stealth and its rounded form, and the open
 * arrow.
 */
const ARROWHEADS = {
  stealth: {
    length: 1,
    draw: (at: CapFrame, head: number) =>
      solid([at(0, 0), at(head, head * 0.4), at(head * 0.7, 0), at(head, -head * 0.4)], head * 0.6),
  },
  rounded_stealth: {
    length: 1,
    draw: (at: CapFrame, head: number) => {
      const half = head * 0.4;
      return solid([
        at(0, 0),
        at(head * 0.45, half * 0.65),
        at(head * 0.85, half),
        at(head, half * 0.8),
        at(head * 0.7, 0),
        at(head, -half * 0.8),
        at(head * 0.85, -half),
        at(head * 0.45, -half * 0.65),
      ], head * 0.6);
    },
  },
  arrow: {
    length: 1,
    draw: (at: CapFrame, head: number) =>
      marks([[at(head, head * 0.4), at(0, 0), at(head, -head * 0.4)]]),
  },
} as const satisfies Readonly<Record<string, CapShape>>;

/**
 * The outlines: triangles, diamonds and ovals, each filled or open.
 */
const OUTLINES = {
  filled_triangle: {
    length: 1,
    draw: (at: CapFrame, head: number) => solid(triangle(at, head), head * 0.75),
  },
  triangle: { length: 1, draw: (at: CapFrame, head: number) => hollow(triangle(at, head), head) },
  filled_diamond: {
    length: 1.2,
    draw: (at: CapFrame, head: number) => solid(diamond(at, head), head * 0.9),
  },
  diamond: {
    length: 1.2,
    draw: (at: CapFrame, head: number) => hollow(diamond(at, head), head * 1.2),
  },
  filled_oval: {
    length: 0.8,
    draw: (at: CapFrame, head: number) => solid(circle(at, head * 0.4, head * 0.4), head * 0.4),
  },
  oval: {
    length: 0.8,
    draw: (at: CapFrame, head: number) => hollow(circle(at, head * 0.4, head * 0.4), head * 0.8),
  },
} as const satisfies Readonly<Record<string, CapShape>>;

/**
 * The entity relationship marks: one, only one, many, one or many, zero or one, zero or many.
 */
const RELATIONS = {
  erd_one: {
    length: 1,
    draw: (at: CapFrame, head: number) => marks([bar(at, head * 0.6, head * 0.45)]),
  },
  erd_only_one: {
    length: 1,
    draw: (at: CapFrame, head: number) =>
      marks([bar(at, head * 0.45, head * 0.45), bar(at, head * 0.85, head * 0.45)]),
  },
  erd_many: {
    length: 1,
    draw: (at: CapFrame, head: number) => marks(crowsFoot(at, head, head * 0.45)),
  },
  erd_one_or_many: {
    length: 1.4,
    draw: (at: CapFrame, head: number) =>
      marks([...crowsFoot(at, head, head * 0.45), bar(at, head * 1.4, head * 0.45)]),
  },
  erd_zero_or_one: {
    length: 1.6,
    draw: (at: CapFrame, head: number) =>
      marks([bar(at, head * 0.5, head * 0.45)], [circle(at, head * 1.3, head * 0.3)]),
  },
  erd_zero_or_many: {
    length: 1.7,
    draw: (at: CapFrame, head: number) =>
      marks(crowsFoot(at, head, head * 0.45), [circle(at, head * 1.4, head * 0.3)]),
  },
} as const satisfies Readonly<Record<string, CapShape>>;

/**
 * Every cap's shape, by its name. A `Map`, so a name from outside is only ever looked up.
 */
const SHAPES: ReadonlyMap<string, CapShape> = new Map<string, CapShape>([
  ...Object.entries(ARROWHEADS),
  ...Object.entries(OUTLINES),
  ...Object.entries(RELATIONS),
]);

/**
 * The cap `cap` at `tip`, for a line arriving along the unit direction `(ux, uy)` (pointing from
 * the line into the tip), `width` board units wide, taking at most `room` of the line. A name no
 * build lists draws as the default arrowhead.
 */
export function placeCap(
  cap: ConnectorCap,
  tip: CapPoint,
  ux: number,
  uy: number,
  width: number,
  room: number,
): PlacedCap {
  if (cap === "none") return NO_CAP;
  const shape = SHAPES.get(cap) ?? ARROWHEADS.stealth;
  // As long as the width asks, shrunk whole when the cap would take more than its room.
  const head = Math.max(0, Math.min(arrowLength(width), room / shape.length));
  const at: CapFrame = (along, across) => ({
    x: tip.x - ux * along - uy * across,
    y: tip.y - uy * along + ux * across,
  });
  return shape.draw(at, head);
}

/**
 * Every point a cap's drawing holds.
 */
export function capPoints(drawing: CapDrawing): CapPoint[] {
  return [...drawing.solid, ...drawing.hollow, ...drawing.strokes].flat();
}
