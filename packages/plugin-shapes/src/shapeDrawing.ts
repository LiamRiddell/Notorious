/**
 * @module
 * How the canvas draws a shape (#49, #53, ADR-0082): its own outline, from the model's shape
 * geometry (`outlineOf`), filled and bordered as its style says, 2 units wide in the theme's text
 * color unless it names others, dashed or dotted along the outline, with the lines drawn inside it
 * (a can's rim, a predefined process's sides); a brace is only a line. Its text sits centered in
 * the outline's text box, fitted there as a sticky's is (#68): with font size Auto, the largest
 * size on the ladder that fits (textFit.ts); with a size set, that size, clipped with a fade. The
 * card and the editor fit with `shapeFit` too, so every level draws the same size, and each line's
 * glyphs sit in the middle of its line height, as the card's `line-height` sets them (lineBox.ts,
 * #1419). Far out it is the same outline filled, with no border. A press hits it
 * inside its outline or within 4 screen pixels of its edge, so a press in an oval's empty corner
 * falls through. It has no title, a click on it selected edits its text, and its original size
 * is a new shape's. Its add tool draws a new shape at the dragged size (#58).
 *
 * The outline is made once per outline and size and kept by the model, so drawing 2,000 shapes
 * again reads kept points; the sprite draws a shape again only when its size or style changes.
 * The shapes plugin hands this drawing to the canvas when the page is composed (ADR-0364
 * addendum), so the scene reads it from its table of drawings as it reads every kind's.
 */
import {
  borderOutline,
  outlineHits,
  outlineNameOf,
  outlineOf,
  resolveStyle,
  type ShapeOutline,
} from "@notorious/model/blocks";
import { SHAPE } from "./shapeDefinition.ts";
import {
  type BlockDrawing,
  cardMapLook,
  type CharacterWidth,
  drawMarks,
  FIT_SIZES,
  fitText,
  fontOf,
  fontWidths,
  type MapLook,
  marksAlong,
  type OutlineRing,
  type OwnLook,
  type SceneBlock,
  type SceneTheme,
  type ShapeLook,
  shapeLook,
  type ShapePen,
  styleFor,
  TEXT_LEADING,
  textAtSize,
  type TextFit,
  type TextLook,
  textStyle,
  type ThemeFonts,
} from "@notorious/canvas/plugin";

/**
 * The room round a shape's text inside its text box, in board units, held to a sixth of the box
 * on a small shape.
 */
export const SHAPE_INSET = 8;

/**
 * A shape's line height as a share of its type size, on the page and on the canvas alike.
 */
export const SHAPE_LEADING = TEXT_LEADING;

/**
 * A shape's text fitted in its outline's text box, with the text the lines index into, the box,
 * and the room round the text in it.
 */
export type ShapeFit = TextFit & {
  readonly text: string;
  readonly box: ShapeOutline["textBox"];
  readonly inset: number;
};

/**
 * The room round a shape's text in a text box `w` by `h`.
 */
export function shapeInset(w: number, h: number): number {
  const room = Math.min(SHAPE_INSET, w / 6, h / 6);
  return Number.isFinite(room) && room > 0 ? room : 0;
}

/**
 * The label Auto sizes a box by: two words and a longer one, which wraps to two lines in a shape of
 * the default size. Every shape of one box size and outline sets its type at the size this label
 * fits at, so a row of one word shapes shows one size (specification section 9, #1824).
 */
export const TYPICAL_LABEL = "A longer label here";

/**
 * The most lines the typical label may take at the size Auto sets.
 */
const TYPICAL_LINES = 2;

/**
 * The size Auto sets in `room`: the largest on the ladder at which the typical label fits in at most
 * two lines, or the smallest when none does.
 */
export function typicalSize(
  room: { readonly w: number; readonly h: number },
  style: { readonly leading: number; readonly titleEnd: number },
  widths: CharacterWidth,
): number {
  const sizes = [...FIT_SIZES].reverse();
  for (const size of sizes) {
    const label = textAtSize(TYPICAL_LABEL, room, style, size, widths);
    if (label.fits && label.lines.length <= TYPICAL_LINES) return size;
  }
  return FIT_SIZES[0] ?? 10;
}

/**
 * A shape's text fitted in its outline's text box (#68), less the room round it: at the largest
 * size on the ladder that fits with font size Auto, or at the size its style sets, wrapped and
 * clipped. The card, the editor and the canvas all draw from this. `measure` gives a typeface's
 * character widths.
 */
export function shapeFit(
  block: Pick<SceneBlock, "w" | "h" | "text" | "style" | "flipX" | "flipY">,
  theme: ThemeFonts,
  measure: (family: string) => CharacterWidth = fontWidths,
): ShapeFit {
  const box = outlineDrawn(block, block.h).textBox;
  const inset = shapeInset(box.w, box.h);
  const room = { w: box.w - inset * 2, h: box.h - inset * 2 };
  const set = styleFor(SHAPE, block.style);
  const resolved = resolveStyle(SHAPE, set);
  // Measured in the face the text is drawn in: the canvas face, Noto Sans, when the shape names
  // none (ADR-0415), never the "sans" id older boards stored, which is Bricolage Grotesque.
  const widths = measure(
    set.fontFamily === undefined ? theme.fontCanvas : fontOf(set.fontFamily, theme),
  );
  const style = { leading: SHAPE_LEADING, titleEnd: 0 };
  const size = resolved.fontSize;
  const fit = typeof size === "number"
    ? textAtSize(block.text, room, style, size, widths)
    : autoFit(block.text, room, style, widths);
  return { ...fit, text: block.text, box, inset };
}

/**
 * Auto: the text at the size the typical label sets for this box, when it fits there, else the
 * largest size at which this text fits, so a shape's text shrinks only when it does not fit.
 */
function autoFit(
  text: string,
  room: { readonly w: number; readonly h: number },
  style: { readonly leading: number; readonly titleEnd: number },
  widths: CharacterWidth,
): TextFit {
  const own = fitText(text, room, style, widths);
  const typical = typicalSize(room, style, widths);
  return own.fontSize >= typical ? textAtSize(text, room, style, typical, widths) : own;
}

/**
 * The shape's own look in a theme: the card's fill, a border in the text color 2 units wide, and
 * its text in the sans at 14. Its corners come from its outline.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: theme.card,
    border: theme.cardForeground,
    borderWidth: 2,
    radius: 0,
    foreground: theme.cardForeground,
    font: "sans",
    textSize: 14,
  };
}

/**
 * The outline of a shape drawn `height` tall, in its own units, mirrored as it is flipped
 * (ADR-0218): its text box mirrors too, its text staying the right way round.
 */
function outlineDrawn(
  block: Pick<SceneBlock, "w" | "style" | "flipX" | "flipY">,
  height: number,
): ShapeOutline {
  return outlineOf({
    kind: SHAPE.kind,
    x: 0,
    y: 0,
    w: block.w,
    h: height,
    style: block.style,
    ...flipsOf(block),
  });
}

/**
 * A block's flips as an outline takes them: each only when true.
 */
export function flipsOf(
  block: Pick<SceneBlock, "flipX" | "flipY">,
): { flipX?: true; flipY?: true } {
  return {
    ...(block.flipX === true ? { flipX: true } : {}),
    ...(block.flipY === true ? { flipY: true } : {}),
  };
}

/**
 * A polygon's points as Pixi takes them: `x, y` two numbers each.
 */
function flat(points: ShapeOutline["polygon"]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

/**
 * How long a line through `points` (`x, y` two numbers each) is.
 */
function lengthOf(points: readonly number[]): number {
  let distance = 0;
  for (let index = 2; index + 1 < points.length; index += 2) {
    distance += Math.hypot(
      (points[index] ?? 0) - (points[index - 2] ?? 0),
      (points[index + 1] ?? 0) - (points[index - 1] ?? 0),
    );
  }
  return distance;
}

/**
 * The outline's border, solid, dashed or dotted, and the lines inside it, in the border's color,
 * each point moved `inset` right and down.
 */
function drawBorder(card: ShapePen, outline: ShapeOutline, look: ShapeLook, inset: number): void {
  if (look.border === null || !(look.borderWidth > 0)) return;
  const paint = { color: look.border, alpha: look.borderAlpha, width: look.borderWidth };
  const moved = (points: ShapeOutline["polygon"]) => flat(points).map((value) => value + inset);
  const lines = [
    { points: moved(outline.polygon), closed: outline.closed },
    ...outline.details.map((line) => ({ points: moved(line), closed: false })),
  ];
  for (const line of lines) {
    if (look.borderStyle === "solid") {
      card.poly(line.points, line.closed).stroke(paint);
      continue;
    }
    // A dashed or dotted line walks the outline once round, back to its start when closed.
    const start = [line.points[0] ?? 0, line.points[1] ?? 0];
    const walked = line.closed ? [...line.points, ...start] : line.points;
    drawMarks(
      card,
      marksAlong(walked, lengthOf(walked), look.borderWidth, look.borderStyle),
      paint,
    );
  }
}

/**
 * Draws a shape's outline into `card`: filled (a brace has no fill), then bordered unless `far`.
 */
export function drawOutline(
  card: ShapePen,
  block: SceneBlock,
  height: number,
  look: ShapeLook,
  far: boolean,
): void {
  const outline = outlineDrawn(block, height);
  const fill = look.fill ?? (far ? look.border : null);
  if (outline.closed && fill !== null) {
    const alpha = look.fill === null ? look.borderAlpha : look.fillAlpha;
    card.poly(flat(outline.polygon), true).fill({ color: fill, alpha });
  }
  if (far && outline.closed) return;
  const edge = borderOutline(block, height, look.borderWidth);
  drawBorder(card, edge.outline, look, edge.inset);
}

/**
 * The rings made so far, by the outline's polygon, which `outlineOf` keeps per outline and size.
 */
const RINGS = new WeakMap<object, OutlineRing>();

/**
 * The edge a shape's hover line, selection line and find ring follow (#1825): its outline's
 * polygon as flat points, kept with the outline, or null for a rectangle, whose box is its edge.
 */
function shapeRing(block: SceneBlock): OutlineRing | null {
  if (outlineNameOf(block.style) === "rectangle") return null;
  const { closed, polygon } = outlineOf(block);
  // An open outline, a brace, has no inside to follow.
  if (!closed) return null;
  const known = RINGS.get(polygon);
  if (known !== undefined) return known;
  const made = Object.freeze({
    points: Object.freeze(polygon.flatMap((each) => [each.x, each.y])),
    thin: false,
  });
  RINGS.set(polygon, made);
  return made;
}

/**
 * The shape's drawing.
 */
export const SHAPE_DRAWING: BlockDrawing = Object.freeze({
  kind: "shape",
  // Its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418).
  selectionOffset: "outset",
  grip: null,
  nameLabel: null,
  clickEdits: true,
  addTool: Object.freeze({ cursor: "crosshair" }),
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    drawOutline(card, block, height, shapeLook(SHAPE, block.style, theme, ownLook(theme)), far);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(shapeLook(SHAPE, block.style, theme, ownLook(theme)), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const fit = shapeFit(block, theme);
    const style = textStyle(SHAPE, block.style, theme, ownLook(theme));
    return {
      title: null,
      body: { ...style, fontSize: fit.fontSize },
      box: fit.box,
      fitted: { fit, inset: fit.inset },
    };
  },
  hits(block: SceneBlock, at: { readonly x: number; readonly y: number }, reach: number) {
    return outlineHits(block, at, reach);
  },
  outlineRing: shapeRing,
  originalSize: () => SHAPE.defaultSize,
});
