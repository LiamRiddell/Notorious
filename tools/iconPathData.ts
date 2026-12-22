/**
 * @module
 * Rewrites an icon set's SVG path data into the one box every icon consumer reads: the kit's
 * `0 -960 960 960` square (ADR-0420). The icon tool (`tools/icons.ts`) runs it once per drawing
 * when it generates `packages/ui/src/iconPaths.ts`, so the kit's Icon, `iconSvg()` and the
 * canvas's icon painter (`packages/canvas/src/iconPicture.ts`) keep one box whichever set the
 * map names. Every point is made absolute and moved into the box, and every elliptical arc
 * becomes cubic curves, so the output holds only moves, lines, cubic and quadratic curves and
 * closes: the commands the canvas painter reads.
 *
 * ```mermaid
 * flowchart LR
 *   SVG["Set's path data (any commands, its own box)"] --> READ["readPathData: tokens, absolute points"]
 *   READ --> ARC["arcToCubics: each arc as curves of 90 degrees or less"]
 *   ARC --> MOVE["scale into 960, top at -960"]
 *   MOVE --> WRITE["writePathData: one decimal, no spare characters"]
 * ```
 */
import { FormatError } from "@notorious/validation/errors";

/**
 * One command of a normalized path, its points absolute and in the output box.
 */
export type PathCommand =
  | { readonly kind: "M" | "L"; readonly points: readonly [number, number] }
  | { readonly kind: "Q"; readonly points: readonly [number, number, number, number] }
  | {
    readonly kind: "C";
    readonly points: readonly [number, number, number, number, number, number];
  }
  | { readonly kind: "Z"; readonly points: readonly [] };

/**
 * The longest path data read, in characters.
 */
export const MAX_PATH_DATA = 40_000;

/**
 * How many numbers each command takes at a time.
 */
const ARITY: ReadonlyMap<string, number> = new Map([
  ["m", 2],
  ["l", 2],
  ["h", 1],
  ["v", 1],
  ["c", 6],
  ["s", 4],
  ["q", 4],
  ["t", 2],
  ["a", 7],
  ["z", 0],
]);

/**
 * A number in path data: a sign, digits with at most one point, and an exponent.
 */
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/;

/**
 * Splits path data into command letters and their numbers. An arc's two flags are single digits
 * that may be written with nothing between them (`a8 8 0 01 16 16`), so they are read one
 * character each. Anything that is not a command, a number, a space or a comma is refused.
 */
export function pathTokens(data: string): { letter: string; values: number[] }[] {
  if (typeof data !== "string" || data.length === 0 || data.length > MAX_PATH_DATA) {
    throw new FormatError({ message: "path data is empty or too long" });
  }
  const groups: { letter: string; values: number[] }[] = [];
  let index = 0;
  while (index < data.length) {
    const character = data[index] ?? "";
    if (/[\s,]/.test(character)) {
      index++;
      continue;
    }
    if (ARITY.has(character.toLowerCase())) {
      groups.push({ letter: character, values: [] });
      index++;
      continue;
    }
    const group = groups.at(-1);
    if (group === undefined) throw new FormatError({ message: "path data starts with a number" });
    // The fourth and fifth number of each arc are flags: one digit, 0 or 1.
    const position = group.values.length % 7;
    const flag = group.letter.toLowerCase() === "a" && (position === 3 || position === 4);
    const match = flag ? /^[01]/.exec(data.slice(index)) : NUMBER.exec(data.slice(index));
    if (match === null) {
      throw new FormatError({ message: "path data holds a character it cannot read" });
    }
    group.values.push(Number(match[0]));
    index += match[0].length;
  }
  if (groups.length === 0) throw new FormatError({ message: "path data holds no commands" });
  return groups;
}

/**
 * The cubic curves, in absolute points, that draw the elliptical arc from `x1, y1` to `x2, y2`
 * as SVG defines it (SVG 1.1 appendix F.6), each covering 90 degrees or less.
 */
export function arcToCubics(
  x1: number,
  y1: number,
  arc: readonly number[],
): [number, number, number, number, number, number][] {
  const [rxGiven = 0, ryGiven = 0, angle = 0, large = 0, sweep = 0, x2 = 0, y2 = 0] = arc;
  if (rxGiven === 0 || ryGiven === 0 || (x1 === x2 && y1 === y2)) {
    return x1 === x2 && y1 === y2 ? [] : [[x1, y1, x2, y2, x2, y2]];
  }
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  // Step 1: the end points in the ellipse's own frame, centered between them.
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  // Radii too small to reach are scaled up, as SVG asks.
  let rx = Math.abs(rxGiven);
  let ry = Math.abs(ryGiven);
  const reach = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (reach > 1) {
    rx *= Math.sqrt(reach);
    ry *= Math.sqrt(reach);
  }
  // Step 2: the center in the ellipse's frame, on the side the flags choose.
  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const sign = large === sweep ? -1 : 1;
  const root = sign * Math.sqrt(Math.max(0, numerator / denominator));
  const cxp = (root * rx * y1p) / ry;
  const cyp = (-root * ry * x1p) / rx;
  const center = {
    x: cos * cxp - sin * cyp + (x1 + x2) / 2,
    y: sin * cxp + cos * cyp + (y1 + y2) / 2,
  };
  // Step 3: where the arc starts and how far it turns.
  const start = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
  let turn = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx) - start;
  if (sweep === 0 && turn > 0) turn -= 2 * Math.PI;
  if (sweep === 1 && turn < 0) turn += 2 * Math.PI;
  return arcSegments({ ...center, rx, ry, cos, sin }, start, turn);
}

/**
 * An ellipse placed on the page: its center, radii and rotation.
 */
interface PlacedEllipse {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  readonly cos: number;
  readonly sin: number;
}

/**
 * The arc of `ellipse` from angle `start` turning by `turn`, as cubic curves of 90 degrees or
 * less, each with the standard control distance 4/3 tan(a/4).
 */
function arcSegments(
  ellipse: PlacedEllipse,
  start: number,
  turn: number,
): [number, number, number, number, number, number][] {
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / count;
  const handle = (4 / 3) * Math.tan(step / 4);
  const at = (theta: number, scale: number, offset: number): [number, number] => {
    // A point on the ellipse (offset 0) or along its tangent (offset 1), on the page.
    const ex = ellipse.rx * (offset === 0 ? Math.cos(theta) : -Math.sin(theta) * scale);
    const ey = ellipse.ry * (offset === 0 ? Math.sin(theta) : Math.cos(theta) * scale);
    return [ellipse.cos * ex - ellipse.sin * ey, ellipse.sin * ex + ellipse.cos * ey];
  };
  const curves: [number, number, number, number, number, number][] = [];
  for (let index = 0; index < count; index++) {
    const from = start + index * step;
    const to = from + step;
    const [p0x, p0y] = at(from, 1, 0);
    const [t0x, t0y] = at(from, handle, 1);
    const [p1x, p1y] = at(to, 1, 0);
    const [t1x, t1y] = at(to, handle, 1);
    curves.push([
      ellipse.x + p0x + t0x,
      ellipse.y + p0y + t0y,
      ellipse.x + p1x - t1x,
      ellipse.y + p1y - t1y,
      ellipse.x + p1x,
      ellipse.y + p1y,
    ]);
  }
  return curves;
}

/**
 * Where the pen is while a path is read, and the last control point a smooth curve mirrors.
 */
interface Pen {
  x: number;
  y: number;
  startX: number;
  startY: number;
  cubic: [number, number] | null;
  quadratic: [number, number] | null;
}

/**
 * The absolute commands one set of a letter's numbers draws, moving `pen`.
 */
function stepCommands(
  letter: string,
  values: readonly number[],
  pen: Pen,
  first: boolean,
): PathCommand[] {
  // A lower-case letter's points are offsets from the pen; each branch below is one command.
  const lower = letter.toLowerCase();
  const relative = letter === lower;
  const x = (index: number) => (values[index] ?? 0) + (relative ? pen.x : 0);
  const y = (index: number) => (values[index] ?? 0) + (relative ? pen.y : 0);
  if (lower === "z") return [{ kind: "Z", points: [] }];
  if (lower === "m" || lower === "l") {
    return [{ kind: lower === "m" && first ? "M" : "L", points: [x(0), y(1)] }];
  }
  if (lower === "h") return [{ kind: "L", points: [x(0), pen.y] }];
  if (lower === "v") return [{ kind: "L", points: [pen.x, y(0)] }];
  if (lower === "c" || lower === "s") {
    const mirrored: [number, number] = pen.cubic === null
      ? [pen.x, pen.y]
      : [2 * pen.x - pen.cubic[0], 2 * pen.y - pen.cubic[1]];
    const base = lower === "c" ? 2 : 0;
    const control: [number, number] = lower === "c" ? [x(0), y(1)] : mirrored;
    return [{ kind: "C", points: [...control, x(base), y(base + 1), x(base + 2), y(base + 3)] }];
  }
  if (lower === "q" || lower === "t") {
    const mirrored: [number, number] = pen.quadratic === null
      ? [pen.x, pen.y]
      : [2 * pen.x - pen.quadratic[0], 2 * pen.y - pen.quadratic[1]];
    const control: [number, number] = lower === "q" ? [x(0), y(1)] : mirrored;
    const end = lower === "q" ? 2 : 0;
    return [{ kind: "Q", points: [...control, x(end), y(end + 1)] }];
  }
  const arc = [...values.slice(0, 5), x(5), y(6)];
  return arcToCubics(pen.x, pen.y, arc).map((points) => ({ kind: "C", points }));
}

/**
 * Moves `pen` past `command`.
 */
function advance(pen: Pen, command: PathCommand): void {
  if (command.kind === "Z") {
    pen.x = pen.startX;
    pen.y = pen.startY;
    pen.cubic = null;
    pen.quadratic = null;
    return;
  }
  const points = command.points;
  const endX = points[points.length - 2] ?? pen.x;
  const endY = points[points.length - 1] ?? pen.y;
  if (command.kind === "M") {
    pen.startX = endX;
    pen.startY = endY;
  }
  pen.cubic = command.kind === "C" ? [points[2] ?? endX, points[3] ?? endY] : null;
  pen.quadratic = command.kind === "Q" ? [points[0] ?? endX, points[1] ?? endY] : null;
  pen.x = endX;
  pen.y = endY;
}

/**
 * Reads path data into absolute commands, every arc a run of cubic curves. A command missing
 * numbers, or with numbers left over, is refused, as is any number that is not finite.
 */
export function readPathData(data: string): PathCommand[] {
  const pen: Pen = { x: 0, y: 0, startX: 0, startY: 0, cubic: null, quadratic: null };
  const commands: PathCommand[] = [];
  for (const { letter, values } of pathTokens(data)) {
    const arity = ARITY.get(letter.toLowerCase()) ?? 0;
    const sets = arity === 0 ? 1 : values.length / arity;
    if (!Number.isInteger(sets) || sets < 1 || (arity === 0 && values.length > 0)) {
      throw new FormatError({ message: `the ${letter} command has the wrong count of numbers` });
    }
    if (!values.every(Number.isFinite)) {
      throw new FormatError({ message: "path data holds a number too large" });
    }
    for (let set = 0; set < sets; set++) {
      const slice = values.slice(set * arity, set * arity + arity);
      for (const command of stepCommands(letter, slice, pen, set === 0)) {
        commands.push(command);
        advance(pen, command);
      }
    }
  }
  return commands;
}

/**
 * Moves every point of `commands` from a box `side` units across, its top at 0, into the kit's
 * box: 960 across with its top at -960.
 */
export function intoKitBox(commands: readonly PathCommand[], side: number): PathCommand[] {
  if (!Number.isFinite(side) || side <= 0) {
    throw new FormatError({ message: "the box must have a size" });
  }
  const scale = 960 / side;
  const x = (value: number) => value * scale;
  const y = (value: number) => value * scale - 960;
  return commands.map((command): PathCommand => {
    if (command.kind === "Z") return command;
    if (command.kind === "M" || command.kind === "L") {
      const [px = 0, py = 0] = command.points;
      return { kind: command.kind, points: [x(px), y(py)] };
    }
    if (command.kind === "Q") {
      const [cx = 0, cy = 0, px = 0, py = 0] = command.points;
      return { kind: "Q", points: [x(cx), y(cy), x(px), y(py)] };
    }
    const [ax = 0, ay = 0, bx = 0, by = 0, px = 0, py = 0] = command.points;
    return { kind: "C", points: [x(ax), y(ay), x(bx), y(by), x(px), y(py)] };
  });
}

/**
 * Writes numbers as compact path data: a space only where the next number has no sign.
 */
function joined(values: readonly number[]): string {
  return values.map((value, index) => (index > 0 && value >= 0 ? " " : "") + String(value)).join(
    "",
  );
}

/**
 * Writes commands as compact path data in whole units of the box (1/960 of it, under 0.03 px at
 * 24), every point after the first move relative to the pen, a line along an axis as h or v.
 * Each point is rounded once, absolute, before the offset is taken, so rounding never adds up
 * along a path.
 */
export function writePathData(commands: readonly PathCommand[]): string {
  let text = "";
  // The pen as rounded, and where the shape it draws began, which z returns it to.
  let pen = { x: 0, y: 0 };
  let start = pen;
  let first = true;
  for (const command of commands) {
    if (command.kind === "Z") {
      text += "z";
      pen = start;
      continue;
    }
    const whole = command.points.map((value) => Math.round(value) + 0);
    const relative = whole.map((value, index) => value - (index % 2 === 0 ? pen.x : pen.y) + 0);
    const [dx = 0, dy = 0] = relative.slice(-2);
    if (command.kind === "M" && first) text += `M${joined(whole)}`;
    else if (command.kind === "L" && dx === 0) text += `v${dy}`;
    else if (command.kind === "L" && dy === 0) text += `h${dx}`;
    else text += command.kind.toLowerCase() + joined(relative);
    pen = { x: whole[whole.length - 2] ?? pen.x, y: whole[whole.length - 1] ?? pen.y };
    if (command.kind === "M") start = pen;
    first = false;
  }
  return text;
}
