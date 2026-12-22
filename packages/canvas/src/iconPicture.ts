/**
 * @module
 * A kit icon painted into a picture of the board (#1227): its SVG path data, the kit's Material
 * Symbols drawn on a 960 unit square whose top is at y -960, read once into the moves, lines and
 * curves a 2D canvas takes, then filled at a size and a place. The canvas package never imports
 * the kit, so the app hands the path data in with the picture's source; the painter reads only
 * the commands the icons use (moves, lines, quadratic and cubic curves, and closing a shape) and
 * stops at anything else, so a path it cannot read paints the part it read and never throws.
 *
 * ```mermaid
 * flowchart LR
 *   DATA["Path data from the app"] --> READ["iconCommands: read once, kept by its text"]
 *   READ --> PAINT["paintIcon: moveTo, lineTo, curves, fill"]
 * ```
 */
import type { ImageContext } from "./selectionImage.ts";

/**
 * The side of the square an icon's path data is drawn on, in its own units.
 */
export const ICON_UNITS = 960;

/**
 * The longest path data read, in characters; a longer one paints nothing.
 */
export const MAX_ICON_DATA = 20_000;

/**
 * How many icons' commands are kept read; past it the one read longest ago is let go.
 */
export const MAX_KEPT_ICONS = 64;

/**
 * One drawing command with its points in the icon's own units, every point absolute.
 */
export type IconCommand =
  | { readonly operation: "move" | "line"; readonly x: number; readonly y: number }
  | {
    readonly operation: "quadratic";
    readonly controlX: number;
    readonly controlY: number;
    readonly x: number;
    readonly y: number;
  }
  | {
    readonly operation: "cubic";
    readonly firstX: number;
    readonly firstY: number;
    readonly secondX: number;
    readonly secondY: number;
    readonly x: number;
    readonly y: number;
  }
  | { readonly operation: "close" };

/**
 * The calls of a 2D canvas an icon is painted with.
 */
export type IconContext = Pick<
  ImageContext,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "quadraticCurveTo"
  | "bezierCurveTo"
  | "closePath"
  | "fill"
  | "save"
  | "restore"
  | "translate"
  | "scale"
  | "fillStyle"
  | "globalAlpha"
>;

/**
 * A command letter, or a number (a sign, digits, a point, an exponent), or anything else.
 */
const TOKEN = /([MmLlHhVvQqTtCcSsZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|([^\s,])/g;

/**
 * How many numbers each command letter takes at a time.
 */
const ARITY: ReadonlyMap<string, number> = new Map([
  ["m", 2],
  ["l", 2],
  ["h", 1],
  ["v", 1],
  ["q", 4],
  ["t", 2],
  ["c", 6],
  ["s", 4],
  ["z", 0],
]);

/**
 * The path data read into tokens: each command letter with the numbers after it, up to the first
 * character the painter does not read.
 */
function commandGroups(data: string): { readonly letter: string; readonly values: number[] }[] {
  const groups: { letter: string; values: number[] }[] = [];
  for (const match of data.matchAll(TOKEN)) {
    const [, letter, number, other] = match;
    if (other !== undefined) break;
    if (letter !== undefined) groups.push({ letter, values: [] });
    else if (number !== undefined) {
      const value = Number(number);
      const group = groups.at(-1);
      // A number before any command, or one that is not finite, ends the reading.
      if (group === undefined || !Number.isFinite(value)) break;
      group.values.push(value);
    }
  }
  return groups;
}

/**
 * Where the pen is while a path is read: its point, where the shape it draws began, and the last
 * control point of a quadratic or a cubic curve, which a smooth one mirrors.
 */
interface Pen {
  x: number;
  y: number;
  startX: number;
  startY: number;
  quadratic: { x: number; y: number } | null;
  cubic: { x: number; y: number } | null;
}

/**
 * The command one set of a letter's numbers draws, moving `pen`.
 */
function stepOf(letter: string, values: readonly number[], pen: Pen, first: boolean): IconCommand {
  const lower = letter.toLowerCase();
  const relative = letter === lower;
  const at = (index: number, axis: "x" | "y") => (values[index] ?? 0) + (relative ? pen[axis] : 0);
  if (lower === "h" || lower === "v") {
    const x = lower === "h" ? at(0, "x") : pen.x;
    const y = lower === "v" ? at(0, "y") : pen.y;
    return { operation: "line", x, y };
  }
  if (lower === "q" || lower === "t") {
    const mirrored = pen.quadratic === null
      ? { x: pen.x, y: pen.y }
      : { x: 2 * pen.x - pen.quadratic.x, y: 2 * pen.y - pen.quadratic.y };
    const control = lower === "q" ? { x: at(0, "x"), y: at(1, "y") } : mirrored;
    const end = lower === "q" ? 2 : 0;
    return {
      operation: "quadratic",
      controlX: control.x,
      controlY: control.y,
      x: at(end, "x"),
      y: at(end + 1, "y"),
    };
  }
  if (lower === "c" || lower === "s") {
    const mirrored = pen.cubic === null
      ? { x: pen.x, y: pen.y }
      : { x: 2 * pen.x - pen.cubic.x, y: 2 * pen.y - pen.cubic.y };
    const firstControl = lower === "c" ? { x: at(0, "x"), y: at(1, "y") } : mirrored;
    const second = lower === "c" ? 2 : 0;
    return {
      operation: "cubic",
      firstX: firstControl.x,
      firstY: firstControl.y,
      secondX: at(second, "x"),
      secondY: at(second + 1, "y"),
      x: at(second + 2, "x"),
      y: at(second + 3, "y"),
    };
  }
  // A move's later pairs are lines, as SVG reads them.
  return { operation: lower === "m" && first ? "move" : "line", x: at(0, "x"), y: at(1, "y") };
}

/**
 * Moves `pen` past `command`.
 */
function advance(pen: Pen, command: IconCommand): void {
  if (command.operation === "close") {
    pen.x = pen.startX;
    pen.y = pen.startY;
    pen.quadratic = null;
    pen.cubic = null;
    return;
  }
  if (command.operation === "move") {
    pen.startX = command.x;
    pen.startY = command.y;
  }
  pen.quadratic = command.operation === "quadratic"
    ? { x: command.controlX, y: command.controlY }
    : null;
  pen.cubic = command.operation === "cubic" ? { x: command.secondX, y: command.secondY } : null;
  pen.x = command.x;
  pen.y = command.y;
}

/**
 * Reads path data into commands, every point absolute. Only moves, lines, quadratic and cubic
 * curves and closing a shape are read; the reading stops at any other command, at a number before
 * the first command, at a letter missing its numbers, and past MAX_ICON_DATA characters, where it
 * reads nothing at all.
 */
export function readIconPath(data: string): IconCommand[] {
  if (data.length > MAX_ICON_DATA) return [];
  const pen: Pen = { x: 0, y: 0, startX: 0, startY: 0, quadratic: null, cubic: null };
  const commands: IconCommand[] = [];
  for (const { letter, values } of commandGroups(data)) {
    const arity = ARITY.get(letter.toLowerCase()) ?? 0;
    if (arity === 0) {
      commands.push({ operation: "close" });
      advance(pen, { operation: "close" });
      continue;
    }
    if (values.length < arity) return commands;
    for (let start = 0; start + arity <= values.length; start += arity) {
      const command = stepOf(letter, values.slice(start, start + arity), pen, start === 0);
      commands.push(command);
      advance(pen, command);
    }
  }
  return commands;
}

/**
 * Each icon's commands, kept by its path data, so a picture of many notes reads each icon once.
 */
const KEPT = new Map<string, readonly IconCommand[]>();

/**
 * The commands of `data`, read once and kept.
 */
export function iconCommands(data: string): readonly IconCommand[] {
  const kept = KEPT.get(data);
  if (kept !== undefined) return kept;
  const read = Object.freeze(readIconPath(data));
  KEPT.set(data, read);
  const oldest = KEPT.keys().next();
  if (KEPT.size > MAX_KEPT_ICONS && oldest.done !== true) KEPT.delete(oldest.value);
  return read;
}

/**
 * Where an icon is painted: its top left corner, its side in board units, and its color.
 */
export interface IconPlace {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly color: string;
  readonly alpha?: number;
}

/**
 * Paints the icon `data` describes, filled in its color, `size` across with its top left corner at
 * the place. A place that is not a size paints nothing.
 */
export function paintIcon(context: IconContext, data: string, place: IconPlace): void {
  if (![place.x, place.y, place.size].every(Number.isFinite) || place.size <= 0) return;
  const commands = iconCommands(data);
  if (commands.length === 0) return;
  context.save();
  context.translate(place.x, place.y);
  context.scale(place.size / ICON_UNITS, place.size / ICON_UNITS);
  // The kit's icons are drawn from y -960 down to 0.
  context.translate(0, ICON_UNITS);
  context.beginPath();
  for (const command of commands) {
    if (command.operation === "move") context.moveTo(command.x, command.y);
    else if (command.operation === "line") context.lineTo(command.x, command.y);
    else if (command.operation === "quadratic") {
      context.quadraticCurveTo(command.controlX, command.controlY, command.x, command.y);
    } else if (command.operation === "cubic") {
      context.bezierCurveTo(
        command.firstX,
        command.firstY,
        command.secondX,
        command.secondY,
        command.x,
        command.y,
      );
    } else context.closePath();
  }
  context.fillStyle = place.color;
  context.globalAlpha = place.alpha ?? 1;
  context.fill();
  context.restore();
}
