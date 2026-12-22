/**
 * @module
 * The small drawings inside BPMN symbols (#1251, ADR-0241): an event's trigger (an envelope for a
 * message, a clock for a timer, a lightning bolt for an error), a task's type (a person for a user
 * task, a gear for a service task) and an activity's marker (a looping arrow, three bars for many
 * instances). Each glyph is a list of lines in the unit box, from 0 to 1 each way, a closed line
 * ending on the point it started from; `placeGlyph` fits one into a box of a block's own
 * coordinates. A throwing symbol, which BPMN draws filled, is drawn `solid`: each closed line with
 * smaller copies inside it, since an outline's inner lines are strokes and never an area.
 *
 * ```mermaid
 * flowchart LR
 *   GLYPH["A glyph in the unit box"] --> SOLID{"Throwing?"}
 *   SOLID -->|"yes"| COPIES["Each closed line and five smaller copies"]
 *   SOLID -->|"no"| PLACE["placeGlyph: into the symbol's box"]
 *   COPIES --> PLACE
 * ```
 */
import { arc, type GeometryPoint, type GeometryRect, point } from "./outlineParts.ts";

/**
 * A drawing in the unit box: its lines, a closed one ending where it started.
 */
export type Glyph = readonly (readonly GeometryPoint[])[];

/**
 * The line given, with its first point again at the end, so it closes exactly.
 */
function closeLine(line: readonly GeometryPoint[]): GeometryPoint[] {
  const first = line[0];
  return first === undefined ? [...line] : [...line, first];
}

/**
 * The points given, as a closed line.
 */
function closed(points: readonly (readonly [number, number])[]): GeometryPoint[] {
  return closeLine(points.map(([x, y]) => point(x, y)));
}

/**
 * A circle about (`x`, `y`) in the unit box, closed on its first point.
 */
function circle(x: number, y: number, radius: number): GeometryPoint[] {
  return closeLine(arc(point(x, y), radius, radius, { from: 0, to: 2 * Math.PI }, 32).slice(0, -1));
}

/**
 * A box from (`left`, `top`) to (`right`, `bottom`) in the unit box, closed.
 */
function box(left: number, top: number, right: number, bottom: number): GeometryPoint[] {
  return closed([[left, top], [right, top], [right, bottom], [left, bottom]]);
}

/**
 * A straight line from (`fromX`, `fromY`) to (`toX`, `toY`) in the unit box.
 */
function segment(fromX: number, fromY: number, toX: number, toY: number): GeometryPoint[] {
  return [point(fromX, fromY), point(toX, toY)];
}

/**
 * A gear about the middle: eight teeth on a wheel, and its hub.
 */
function gear(): Glyph {
  // Each tooth is two points out at the rim and two in at the root, 32 points round.
  const rim: GeometryPoint[] = [];
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * 2 * Math.PI;
    const radius = Math.floor(i / 2) % 2 === 0 ? 0.5 : 0.36;
    rim.push(point(0.5 + radius * Math.cos(angle), 0.5 + radius * Math.sin(angle)));
  }
  return [closeLine(rim), circle(0.5, 0.5, 0.15)];
}

/**
 * A clock: its face, four marks for the quarters and two hands.
 */
function clock(): Glyph {
  const marks = [0, 1, 2, 3].map((quarter) => {
    const angle = (quarter * Math.PI) / 2;
    const [x, y] = [Math.cos(angle), Math.sin(angle)];
    return segment(0.5 + 0.36 * x, 0.5 + 0.36 * y, 0.5 + 0.48 * x, 0.5 + 0.48 * y);
  });
  return [circle(0.5, 0.5, 0.48), ...marks, [point(0.5, 0.2), point(0.5, 0.5), point(0.74, 0.6)]];
}

/**
 * An envelope: its body and the flap's two edges.
 */
const ENVELOPE: Glyph = [box(0.05, 0.2, 0.95, 0.8), [
  point(0.05, 0.2),
  point(0.5, 0.55),
  point(0.95, 0.2),
]];

/**
 * Two triangles pointing left, as a rewind button: compensation.
 */
const REWIND: Glyph = [
  closed([[0.02, 0.5], [0.5, 0.2], [0.5, 0.8]]),
  closed([[0.5, 0.5], [0.98, 0.2], [0.98, 0.8]]),
];

/**
 * A wide arrow pointing right: a link, and a data object's input and output.
 */
const ARROW: Glyph = [
  closed([[0.05, 0.35], [0.55, 0.35], [0.55, 0.12], [0.95, 0.5], [0.55, 0.88], [0.55, 0.65], [
    0.05,
    0.65,
  ]]),
];

/**
 * What starts, interrupts or ends a process, as BPMN draws it inside an event's circle.
 */
export const TRIGGER_GLYPHS = Object.freeze(
  {
    message: ENVELOPE,
    timer: clock(),
    signal: [closed([[0.5, 0.05], [0.95, 0.85], [0.05, 0.85]])],
    error: [closed([[0.1, 0.9], [0.32, 0.15], [0.6, 0.55], [0.9, 0.1], [0.68, 0.85], [0.4, 0.45]])],
    escalation: [closed([[0.5, 0.05], [0.85, 0.95], [0.5, 0.6], [0.15, 0.95]])],
    compensation: REWIND,
    conditional: [
      box(0.2, 0.05, 0.8, 0.95),
      ...[0.25, 0.42, 0.59, 0.76].map((y) => segment(0.3, y, 0.7, y)),
    ],
    link: ARROW,
    terminate: [circle(0.5, 0.5, 0.45)],
  } satisfies Record<string, Glyph>,
);

/**
 * One of the triggers an event draws.
 */
export type Trigger = keyof typeof TRIGGER_GLYPHS;

/**
 * A task's type, as BPMN draws it in the task's top left corner.
 */
export const TASK_GLYPHS = Object.freeze(
  {
    user: [
      circle(0.5, 0.3, 0.2),
      [...arc(point(0.5, 1), 0.42, 0.5, { from: Math.PI, to: 2 * Math.PI }, 16), point(0.08, 1)],
    ],
    service: gear(),
    script: [
      closed([[0.2, 0], [1, 0], [0.8, 1], [0, 1]]),
      ...[0.3, 0.5, 0.7].map((y) => segment(0.3, y, 0.7, y)),
    ],
    manual: [
      box(0, 0.35, 0.45, 0.95),
      segment(0.45, 0.42, 0.95, 0.42),
      segment(0.45, 0.58, 0.98, 0.58),
      segment(0.45, 0.74, 0.92, 0.74),
      segment(0.45, 0.9, 0.8, 0.9),
      segment(0.15, 0.35, 0.45, 0.05),
    ],
    send: ENVELOPE,
    receive: ENVELOPE,
    businessRule: [
      box(0, 0.1, 1, 0.9),
      segment(0, 0.35, 1, 0.35),
      segment(0, 0.62, 1, 0.62),
      segment(0.3, 0.35, 0.3, 0.9),
    ],
  } satisfies Record<string, Glyph>,
);

/**
 * One of the task types.
 */
export type TaskType = keyof typeof TASK_GLYPHS;

/**
 * An activity's marker, as BPMN draws it at the middle of the activity's bottom edge.
 */
export const MARKER_GLYPHS = Object.freeze(
  {
    loop: [
      arc(point(0.5, 0.5), 0.4, 0.4, { from: 0.75 * Math.PI, to: 2.25 * Math.PI }, 24),
      [point(0.05, 0.72), point(0.22, 0.78), point(0.26, 0.6)],
    ],
    parallel: [0.2, 0.5, 0.8].map((x) => segment(x, 0.1, x, 0.9)),
    sequential: [0.2, 0.5, 0.8].map((y) => segment(0.1, y, 0.9, y)),
    compensation: REWIND,
  } satisfies Record<string, Glyph>,
);

/**
 * One of the activity markers.
 */
export type Marker = keyof typeof MARKER_GLYPHS;

/**
 * The arrow a data input and a data output draw in their top left corner.
 */
export const DATA_ARROW: Glyph = ARROW;

/**
 * A pentagon about the middle, its point up: the event-based gateway's marker inside its rings.
 */
export const PENTAGON: Glyph = [
  closed([0, 1, 2, 3, 4].map((corner): [number, number] => {
    const angle = -Math.PI / 2 + (corner * 2 * Math.PI) / 5;
    return [0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle)];
  })),
];

/**
 * The middle of a closed line: the mean of its points, the closing point counted once.
 */
function middleOf(line: readonly GeometryPoint[]): GeometryPoint {
  const points = line.slice(0, -1);
  const count = Math.max(1, points.length);
  const x = points.reduce((sum, each) => sum + each.x, 0) / count;
  const y = points.reduce((sum, each) => sum + each.y, 0) / count;
  return point(x, y);
}

/**
 * Whether a line closes: three points or more, ending where it started.
 */
function isClosed(line: readonly GeometryPoint[]): boolean {
  const first = line[0];
  const last = line[line.length - 1];
  return line.length > 2 && first !== undefined && last !== undefined && first.x === last.x &&
    first.y === last.y;
}

/**
 * The sizes of the copies a solid glyph draws inside each closed line, a sixth apart, so at a
 * block's usual sizes the lines close up into an area.
 */
const SOLID_SCALES = Object.freeze([5 / 6, 4 / 6, 3 / 6, 2 / 6, 1 / 6]);

/**
 * A glyph drawn solid, as BPMN fills a throwing symbol: each closed line and five copies of it,
 * each a sixth smaller about its middle.
 */
export function solid(glyph: Glyph): Glyph {
  const copies = glyph.filter(isClosed).flatMap((line) => {
    const middle = middleOf(line);
    return SOLID_SCALES.map((scale) =>
      line.map((each) =>
        point(middle.x + (each.x - middle.x) * scale, middle.y + (each.y - middle.y) * scale)
      )
    );
  });
  return [...glyph, ...copies];
}

/**
 * A glyph's lines fitted into `area`, a box in a block's own coordinates.
 */
export function placeGlyph(glyph: Glyph, area: GeometryRect): GeometryPoint[][] {
  return glyph.map((line) =>
    line.map((each) => point(area.x + each.x * area.w, area.y + each.y * area.h))
  );
}
