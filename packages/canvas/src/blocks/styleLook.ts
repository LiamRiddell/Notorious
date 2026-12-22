/**
 * @module
 * A block's style as the canvas draws it (ADR-0056, #213): the fields the block sets, read
 * through its kind's declaration, resolved against the theme into numbers Pixi takes. A field
 * the block does not set is drawn as the kind has always drawn it (its own look), so a block
 * with no style looks exactly as it did before styles; a palette name is drawn in the theme's
 * value for it, so a theme switch redraws it; a custom `#rrggbb` is drawn as stored in both
 * themes. A style the page bridge got wrong (a hostile value, a field the kind does not take)
 * reads as nothing set, never as a broken drawing.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["SceneBlock.style"] --> READ["readStyle through the kind"]
 *   OWN["The kind's own look"] --> SHAPE["ShapeLook: fill, border, dash"]
 *   READ --> SHAPE
 *   READ --> TEXT["TextStyle: color, font, size, alignment"]
 *   THEME["SceneTheme.palette"] --> SHAPE & TEXT
 * ```
 */
import { hexToColor } from "@notorious/common";
import {
  type BlockBorderStyle,
  type BlockStyle,
  type BorderStyle,
  customInk,
  fontStack,
  isFontFamily,
  isHexColor,
  readStyle,
  resolveStyle,
  type StyledKind,
  type TextAlign,
  type VerticalAlign,
} from "@notorious/model/blocks";
import type { SceneTheme } from "../sceneTheme.ts";

/**
 * How a kind draws itself when its block sets no style: today's look, from the theme.
 */
export interface OwnLook {
  readonly fill: number;
  readonly border: number;
  readonly borderWidth: number;
  readonly radius: number;
  /**
   * The text color on the kind's own fill.
   */
  readonly foreground: number;
  /**
   * The typeface of the body's lines when the block names none: `sans` draws them in the canvas
   * face and `mono` in the canvas mono face (ADR-0415).
   */
  readonly font: "sans" | "mono";
  /**
   * The body's type size in board units, and what `auto` means for the kind.
   */
  readonly textSize: number;
}

/**
 * The sweep a border may be painted with (#558).
 */
export type BorderEffect = "none" | "gradient" | "turbo";

/**
 * How a border's line is dashed: its own style, and solid under a sweep of colors or when none is
 * named.
 */
export function dashOf(style: BlockBorderStyle | undefined): BorderStyle {
  return style === "dashed" || style === "dotted" ? style : "solid";
}

/**
 * The sweep a border style names: `gradient` and `turbo`, else none.
 */
export function effectOf(style: BlockBorderStyle | undefined): BorderEffect {
  return style === "gradient" || style === "turbo" ? style : "none";
}

/**
 * A block's shape as drawn: a fill (null for none) and a border (null for none), each with its
 * opacity, the border's width and how it is drawn, and the corners' radius.
 */
export interface ShapeLook {
  readonly fill: number | null;
  readonly fillAlpha: number;
  readonly border: number | null;
  readonly borderAlpha: number;
  readonly borderWidth: number;
  readonly borderStyle: BorderStyle;
  /**
   * The sweep of colors a border is painted with (#558): none, still, or turning. The canvas
   * draws the border solid in its color; the cards over it draw the sweep.
   */
  readonly borderEffect: BorderEffect;
  readonly radius: number;
}

/**
 * A block's text as drawn: its color and opacity, its typeface and size, and where it sits.
 */
export interface TextStyle {
  readonly color: number;
  /**
   * Whether the color is the block's own ink, on a fill of its own or named for its text, which
   * Solve's results are drawn in too, so they read on the fill (#130); false for the kind's own.
   */
  readonly inked: boolean;
  readonly alpha: number;
  readonly fontFamily: string;
  /**
   * The title's typeface: the canvas face, as every kind's title is, unless the block names one.
   */
  readonly titleFontFamily: string;
  readonly fontSize: number;
  readonly align: TextAlign;
  readonly verticalAlign: VerticalAlign;
  /**
   * The face and size of a note's lines that read as sums (#1875), set in mono so their numbers
   * line up while its prose keeps the body's face; left out, every line is in the body's.
   */
  readonly expressions?: { readonly fontFamily: string; readonly fontSize: number };
}

/**
 * Each style read for each kind, by the style object, so a block drawn again with the same
 * frozen style reads nothing. Two levels of weak maps: nothing here keeps a style alive.
 */
const READ = new WeakMap<object, WeakMap<object, BlockStyle>>();

/**
 * The fields of `style` a kind takes, in shape: anything else reads as unset.
 */
export function styleFor(kind: StyledKind, style: unknown): BlockStyle {
  if (typeof style !== "object" || style === null) return readStyle(kind, style);
  const perKind = READ.get(style) ?? new WeakMap<object, BlockStyle>();
  READ.set(style, perKind);
  const known = perKind.get(kind.style);
  if (known !== undefined) return known;
  const read = readStyle(kind, style);
  perKind.set(kind.style, read);
  return read;
}

/**
 * A stored color as the theme draws it: a palette name's fill, a custom color as it is, null for
 * `none`, and undefined for anything else (unset, `auto`, a name the palette does not have),
 * which the caller draws as the kind's own.
 */
export function colorNumber(
  color: string | undefined,
  theme: SceneTheme,
): number | null | undefined {
  if (color === undefined || color === "auto") return undefined;
  if (color === "none") return null;
  if (isHexColor(color)) return hexToColor(color);
  return theme.palette.get(color)?.fill;
}

/**
 * The ink drawn on a fill the block names: a palette color's paired ink in the theme, black or
 * white on a custom color, whichever contrasts more (#130), and the kind's own text color on its
 * own fill or none.
 */
export function inkOn(fill: string | undefined, theme: SceneTheme, own: OwnLook): number {
  if (fill === undefined || fill === "none") return own.foreground;
  if (isHexColor(fill)) return hexToColor(customInk(fill));
  return theme.palette.get(fill)?.ink ?? own.foreground;
}

/**
 * An opacity from 0 to 1, or 1 for anything else.
 */
function opacity(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

/**
 * How a block's shape is drawn: each field it sets over the kind's own look.
 */
export function shapeLook(
  kind: StyledKind,
  style: unknown,
  theme: SceneTheme,
  own: OwnLook,
): ShapeLook {
  const set = styleFor(kind, style);
  const fill = colorNumber(set.fill, theme);
  const border = colorNumber(set.border, theme);
  const width = set.borderWidth;
  return {
    fill: fill === undefined ? own.fill : fill,
    fillAlpha: opacity(set.fillOpacity),
    border: border === undefined ? own.border : border,
    borderAlpha: opacity(set.borderOpacity),
    borderWidth: width !== undefined && Number.isFinite(width) ? width : own.borderWidth,
    borderStyle: dashOf(set.borderStyle),
    borderEffect: effectOf(set.borderStyle),
    radius: set.cornerRadius ?? own.radius,
  };
}

/**
 * The typefaces a theme draws text in, by font name.
 */
export type ThemeFonts = Pick<
  SceneTheme,
  "fontSans" | "fontSerif" | "fontMono" | "fontCanvas" | "fontCanvasMono"
>;

/**
 * The typeface a font name is drawn in: the theme's sans and mono for the ids older boards hold
 * (Bricolage Grotesque and DM Mono), the bundled face the list names for any other id it holds
 * (ADR-0252), and the canvas face for an id it does not (ADR-0415).
 */
export function fontOf(name: string, theme: ThemeFonts): string {
  if (name === "mono") return theme.fontMono;
  if (name === "sans") return theme.fontSans;
  if (!isFontFamily(name)) return theme.fontCanvas;
  return fontStack(name);
}

/**
 * The typeface text is drawn in where its block names none (ADR-0415): the canvas mono face for a
 * kind whose own lines are mono (a note's Solve lines), the canvas face for every other.
 */
export function canvasFontOf(own: "sans" | "mono", theme: ThemeFonts): string {
  return own === "mono" ? theme.fontCanvasMono : theme.fontCanvas;
}

/**
 * How a block's text is drawn: its color (the fill's ink unless it names one), opacity, typeface,
 * size and alignment, each field it sets over the kind's own look and defaults.
 */
export function textStyle(
  kind: StyledKind,
  style: unknown,
  theme: SceneTheme,
  own: OwnLook,
): TextStyle {
  const set = styleFor(kind, style);
  const resolved = resolveStyle(kind, set);
  const named = colorNumber(set.textColor, theme);
  const size = set.fontSize;
  return {
    color: named === undefined || named === null ? inkOn(set.fill, theme, own) : named,
    inked: (named !== undefined && named !== null) ||
      (set.fill !== undefined && set.fill !== "none"),
    alpha: opacity(set.textOpacity),
    fontFamily: set.fontFamily === undefined
      ? canvasFontOf(own.font, theme)
      : fontOf(set.fontFamily, theme),
    titleFontFamily: set.fontFamily === undefined
      ? theme.fontCanvas
      : fontOf(set.fontFamily, theme),
    fontSize: typeof size === "number" && Number.isFinite(size) ? size : own.textSize,
    align: resolved.textAlign ?? "left",
    verticalAlign: resolved.verticalAlign ?? "top",
  };
}
