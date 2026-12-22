/**
 * @module
 * The glyphs the canvas paints itself on the overlay (ADR-0473): the padlock and link badges, the
 * rotate arrow and the quick create plus. They are Phosphor drawings from the kit's one table,
 * which the canvas never imports, so the app hands a lookup in once when the page is composed, as
 * it does for the block headers' icons. A lookup not handed in, or one that answers null or
 * hostile path data, paints no glyph and never throws; the disc under the glyph still draws.
 *
 * ```mermaid
 * flowchart LR
 *   APP["App: iconPath"] -->|"joinOverlayGlyphs, once"| LOOKUP["the lookup"]
 *   LOOKUP --> PAINT["paintOverlayGlyph"]
 *   PAINT --> ICON["paintIcon: path data to a filled shape"]
 * ```
 */
import {
  ICON_UNITS,
  type IconCommand,
  iconCommands,
  type IconContext,
  type IconPlace,
  paintIcon,
} from "./iconPicture.ts";

/**
 * The kit's icon path data by name, in its `0 -960 960 960` box: the regular drawing, or the fill
 * drawing when asked, null for a name the kit does not have.
 */
export type GlyphLookup = (name: string, filled?: boolean) => string | null;

/**
 * The lookup the app handed in, or null before it did.
 */
let lookup: GlyphLookup | null = null;

/**
 * Hands in the kit's icon path data (`@notorious/ui` `iconPath`), once, when the page is composed.
 */
export function joinOverlayGlyphs(paths: GlyphLookup): void {
  lookup = paths;
}

/**
 * The longest path data painted, in characters; a longer one paints nothing.
 */
const MAX_GLYPH_DATA = 20_000;

/**
 * Where a glyph is painted: the icon's place (its top left, its size and its color), and whether
 * to draw the fill form.
 */
export interface GlyphPlace extends IconPlace {
  readonly filled?: boolean;
}

/**
 * Paints the kit icon `name` at `place`, centered on `place.x` and `place.y` when `centered`, and
 * answers whether anything was painted. A size is rounded to whole pixels, as every icon is.
 */
export function paintOverlayGlyph(
  context: IconContext,
  name: string,
  place: GlyphPlace,
  centered = true,
): boolean {
  if (lookup === null) return false;
  const data = lookup(name, place.filled === true);
  if (typeof data !== "string" || data === "" || data.length > MAX_GLYPH_DATA) return false;
  const size = Math.round(place.size);
  const shift = centered ? size / 2 : 0;
  // The top left sits on a whole pixel, so the glyph's lines stay on the pixel grid.
  paintIcon(context, data, {
    ...place,
    size,
    x: Math.round(place.x - shift),
    y: Math.round(place.y - shift),
  });
  return true;
}

/**
 * How many straight pieces a curve of a glyph is cut into when it is drawn as a polygon.
 */
const CURVE_STEPS = 8;

/**
 * The kit icon `name` as closed polygons (flat x, y pairs, in board units) for a pen that draws
 * only straight lines, such as a card's GPU drawing: the icon's path data cut into straight pieces,
 * placed in the square at `x`, `y` and `size` across. It holds the outline of each part, so it
 * serves a glyph with no holes (a play triangle); null for a lookup not handed in, a name the kit
 * does not have, or a place that is not a size.
 */
export function glyphPolygons(
  name: string,
  place: {
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly filled?: boolean;
  },
): readonly (readonly number[])[] | null {
  if (lookup === null || ![place.x, place.y, place.size].every(Number.isFinite)) return null;
  if (place.size <= 0) return null;
  const data = lookup(name, place.filled === true);
  if (typeof data !== "string" || data === "" || data.length > MAX_GLYPH_DATA) return null;
  const scale = place.size / ICON_UNITS;
  const at = (x: number, y: number): readonly number[] => [
    place.x + x * scale,
    place.y + (y + ICON_UNITS) * scale,
  ];
  const parts: number[][] = [];
  let part: number[] = [];
  let from = [0, 0];
  const finish = () => {
    if (part.length >= 6) parts.push(part);
    part = [];
  };
  for (const command of iconCommands(data)) {
    if (command.operation === "close") {
      finish();
    } else if (command.operation === "move" || command.operation === "line") {
      if (command.operation === "move") finish();
      part.push(...at(command.x, command.y));
      from = [command.x, command.y];
    } else if (command.operation === "quadratic" || command.operation === "cubic") {
      for (let step = 1; step <= CURVE_STEPS; step++) {
        const along = step / CURVE_STEPS;
        part.push(...at(...curvePoint(from, command, along)));
      }
      from = [command.x, command.y];
    }
  }
  finish();
  // A place so large its points overflow draws nothing.
  const finite = parts.every((points) => points.every(Number.isFinite));
  return parts.length === 0 || !finite ? null : parts;
}

/**
 * The point at `along` (0 to 1) along a quadratic or cubic curve of an icon from the point `from`.
 */
function curvePoint(
  from: readonly number[],
  command: Extract<IconCommand, { readonly operation: "quadratic" | "cubic" }>,
  along: number,
): [number, number] {
  const rest = 1 - along;
  const [x0 = 0, y0 = 0] = from;
  if (command.operation === "quadratic") {
    return [
      rest * rest * x0 + 2 * rest * along * command.controlX + along * along * command.x,
      rest * rest * y0 + 2 * rest * along * command.controlY + along * along * command.y,
    ];
  }
  return [
    rest ** 3 * x0 + 3 * rest * rest * along * command.firstX +
    3 * rest * along * along * command.secondX +
    along ** 3 * command.x,
    rest ** 3 * y0 + 3 * rest * rest * along * command.firstY +
    3 * rest * along * along * command.secondY +
    along ** 3 * command.y,
  ];
}
