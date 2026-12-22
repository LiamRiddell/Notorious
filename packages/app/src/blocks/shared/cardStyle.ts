/**
 * @module
 * A block's style as its kit card draws it (#213, ADR-0056): the fields the block sets, read
 * through its kind, as CSS on the card's root. A palette color is its token
 * (`var(--board-color-pink)`), so the card follows the theme as the canvas does; a custom color
 * is drawn as stored; an opacity mixes the color with transparency; a sticky's text takes its
 * color's paired ink. A field the block does not set leaves the kit's own look, so a card with no
 * style looks exactly as before, and the canvas below 35% and the card above it draw one color.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["block.style"] --> READ["styleFor: through the kind"]
 *   READ --> CSS["background, border, color,<br/>font, alignment"]
 *   CSS --> CARD["Kit card's style prop"]
 * ```
 */
import type { CSSProperties } from "react";
import {
  type BlockBorderStyle,
  type BlockDefinition,
  type BlockStyle,
  customInk,
  fontStack,
  isBoardColor,
  isFontFamily,
  isHexColor,
  readStyle,
  resolveStyle,
  type StyledKind,
  type TextAlign,
} from "@notorious/model/blocks";
import { boardColorToken, boardInkToken, NOTE_PROSE_FONT_TOKEN } from "@notorious/ui";
import { sweepOf, sweptBorder } from "./borderSweep.ts";

/**
 * A stored color as CSS: a palette name as its token, a custom color as it is, `none` as
 * transparent, and undefined for anything else (unset, `auto`), which leaves the kit's own.
 */
export function cssColor(color: string | undefined): string | undefined {
  if (color === undefined) return undefined;
  if (color === "none") return "transparent";
  if (isHexColor(color)) return color;
  return isBoardColor(color) ? `var(--${boardColorToken(color)})` : undefined;
}

/**
 * The ink drawn on a fill: a palette color's paired ink, black or white on a custom color as the
 * canvas picks it (#130), and undefined (the kit's own) on the kind's own fill or none.
 */
export function cssInk(fill: string | undefined): string | undefined {
  if (fill === undefined || fill === "none") return undefined;
  if (isHexColor(fill)) return customInk(fill);
  return isBoardColor(fill) ? `var(--${boardInkToken(fill)})` : undefined;
}

/**
 * A color at an opacity: the color itself when opaque, otherwise mixed with transparency.
 */
function withOpacity(color: string, opacity: number | undefined): string {
  if (opacity === undefined || opacity >= 1) return color;
  const percent = Math.round(Math.max(0, opacity) * 100);
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/**
 * The CSS font a style's typeface is drawn in: the bundled face the list names (ADR-0252), so
 * `sans` and `mono` keep Bricolage Grotesque and DM Mono on the board, where the chrome's tokens
 * name the canvas faces (`canvasTypeCss`), and the canvas face for an id the list does not hold
 * (ADR-0415).
 */
export function cardFont(name: string): string {
  if (!isFontFamily(name)) return "var(--font-canvas)";
  return fontStack(name);
}

/**
 * Where a card's column of text sits down it, for a vertical alignment.
 */
const COLUMN = Object.freeze({ top: "flex-start", middle: "center", bottom: "flex-end" });

/**
 * The kit's text color tokens a card's ink stands in for inside it (#130): its text, its title,
 * its muted words, Solve's highlighting and its results, each drawn on the kit's own card and so unreadable on
 * a fill of the block's own (a dark gray fill under the kit's near black title). Placeholders
 * keep their own subtle color.
 */
const INK_TOKENS = Object.freeze(
  [
    "--foreground",
    "--card-foreground",
    "--muted-foreground",
    "--hl-comment",
    "--hl-function",
    "--hl-keyword",
    "--hl-label",
    "--hl-number",
    "--hl-operator",
    "--hl-string",
    "--hl-unit",
    "--hl-variable",
    "--result",
  ] as const,
);

/**
 * A kit card's root style: CSS, and the kit's custom properties it sets.
 */
export type CardStyle = CSSProperties & { readonly [token: `--${string}`]: string };

/**
 * A card's text in `ink`: its color, and each of the kit's text color tokens inside it, so its
 * title, muted words and Solve's colors are drawn in the ink too (#130). A sticky writes its
 * paper's ink with it (ADR-0442).
 */
export function inkStyle(ink: string): CardStyle {
  const css: CSSProperties & { [token: `--${string}`]: string } = { color: ink };
  for (const token of INK_TOKENS) css[token] = ink;
  return css;
}

/**
 * A border style as CSS draws it: a sweep of colors with no border to paint is a solid line.
 */
function plainBorder(style: BlockBorderStyle): "solid" | "dashed" | "dotted" {
  return style === "dashed" || style === "dotted" ? style : "solid";
}

/**
 * A kind as a card's style reads it: its style declarations and noun, and its fields when it is a
 * kind's definition.
 */
export type CardKind = StyledKind & Partial<Pick<BlockDefinition, "fields">>;

/**
 * Whether a kind's text is drawn paragraph by paragraph in the paragraph's own direction
 * (`PARAGRAPH_LOOK`), so a left alignment is the start of each paragraph (ADR-0311): a kind whose
 * text takes rich text (a sticky, a shape, a text block), read from its definition so a kind a
 * plugin package owns is one too.
 */
function readsParagraphs(kind: CardKind): boolean {
  return kind.fields?.richText !== undefined;
}

/**
 * A text alignment as CSS takes it: left is `start` for a kind that reads its paragraphs' own
 * directions, so a right to left paragraph starts at the right as the canvas places it; center
 * and right are places on the card and stay.
 */
function alignOf(kind: CardKind, align: TextAlign): TextAlign | "start" {
  return align === "left" && readsParagraphs(kind) ? "start" : align;
}

/**
 * Each paragraph of a text reads in its own direction, found from its first strong character
 * (`dir="auto"` for every line), and the page's direction never turns it (ADR-0311). Bidirectional
 * controls inside it stay inside its element: plaintext isolates, so pasted text cannot reorder
 * the card or anything around it.
 */
export const PARAGRAPH_LOOK: CSSProperties = { unicodeBidi: "plaintext", direction: "ltr" };

/**
 * The CSS a kit card's root takes for the fields a block sets; empty for a block with none. A
 * fill of its own, or a text color, sets the card's ink, which every text token inside takes.
 */
export function cardStyle(kind: CardKind, style: unknown): CardStyle {
  const set: BlockStyle = readStyle(kind, style);
  const css: CSSProperties & { [token: `--${string}`]: string } = {};
  const fill = cssColor(set.fill);
  if (fill !== undefined) css.background = withOpacity(fill, set.fillOpacity);
  const border = cssColor(set.border);
  if (border !== undefined) css.borderColor = withOpacity(border, set.borderOpacity);
  const sweep = sweepOf(set.borderStyle);
  if (sweep !== undefined && border !== "transparent") {
    // A sweep of colors (#558) paints over the border and the fill, so it takes both.
    const inside = fill === undefined ? "var(--card)" : withOpacity(fill, set.fillOpacity);
    Object.assign(css, sweptBorder(sweep, border, inside, set.borderWidth));
  } else {
    if (set.borderStyle !== undefined) css.borderStyle = plainBorder(set.borderStyle);
    if (set.borderWidth !== undefined) css.borderWidth = `${set.borderWidth}px`;
  }
  const ink = cssColor(set.textColor) ?? cssInk(set.fill);
  if (ink !== undefined) {
    css.color = withOpacity(ink, set.textOpacity);
    for (const token of INK_TOKENS) css[token] = css.color;
  }
  if (set.fontFamily !== undefined) {
    // A card that names a face keeps the tokens it was drawn with before the canvas faces
    // (ADR-0415), so its text and its kit parts draw as they always have.
    const face = cardFont(set.fontFamily);
    css.fontFamily = face;
    css["--font-sans"] = fontStack("sans");
    css["--font-mono"] = fontStack("mono");
    // A note's prose rows draw in the face the style names, not the reset token (#2885).
    css[NOTE_PROSE_FONT_TOKEN] = face;
  }
  if (typeof set.fontSize === "number") css.fontSize = `${set.fontSize}px`;
  // Alignment is laid out from the kind's defaults too, as the canvas lays it out (a sticky's
  // text is centered), so the card and the canvas place text alike at every zoom.
  const resolved = resolveStyle(kind, set);
  if (resolved.textAlign !== undefined) css.textAlign = alignOf(kind, resolved.textAlign);
  if (resolved.verticalAlign !== undefined) css.justifyContent = COLUMN[resolved.verticalAlign];
  return css;
}

/**
 * A kit Frame's root style that sets its region's fill and border: the region is drawn in
 * `--nui-frame-fill` and edged in `--nui-frame-edge`, so the frame's own fill and border color
 * replace the kit's rather than lying over them. No color is transparent and an opacity lets the
 * board show through, as the canvas draws them (#215, #216). The border's style and width are
 * read by the region through FRAME_REGION_BORDER.
 */
export type FrameFillStyle = CSSProperties & {
  readonly "--nui-frame-fill"?: string;
  readonly "--nui-frame-edge"?: string;
  readonly "--frame-border-style"?: string;
  readonly "--frame-border-width"?: string;
};

/**
 * The classes that let a kit Frame's region take its border's style and width from its root
 * (#216): the region is the Frame's second child, so the kit, which drops a class name holding
 * `>`, keeps them. Unset, each falls back to the kit's own 1 pixel solid edge. Its corners are
 * `radius-md`, 8, at every level of detail (#1791).
 */
export const FRAME_REGION_BORDER = [
  "*:nth-2:[border-style:var(--frame-border-style,solid)]",
  "*:nth-2:[border-width:var(--frame-border-width,1px)]",
  // The corners are `radius-md` (8) at every level, as the canvas draws them (#1791).
  "*:nth-2:[border-radius:var(--radius-md)]",
].join(" ");

/**
 * The style a kit Frame's root takes for the frame's own fill and border; none for a frame with
 * neither, which keeps the kit's look. A frame hiding its contents keeps the kit's region color
 * under its fill, as the canvas draws its cover, so it stays opaque.
 */
export function frameStyle(kind: StyledKind, style: unknown, covered = false): FrameFillStyle {
  const set = readStyle(kind, style);
  const css: { -readonly [Key in keyof FrameFillStyle]: FrameFillStyle[Key] } = {};
  const fill = cssColor(set.fill);
  if (fill !== undefined) {
    const color = withOpacity(fill, set.fillOpacity);
    css["--nui-frame-fill"] = covered
      ? `linear-gradient(${color}, ${color}), var(--canvas-frame)`
      : color;
  }
  const border = cssColor(set.border) ??
    (set.borderOpacity === undefined ? undefined : "var(--border)");
  if (border !== undefined) css["--nui-frame-edge"] = withOpacity(border, set.borderOpacity);
  if (set.borderStyle !== undefined) css["--frame-border-style"] = plainBorder(set.borderStyle);
  if (set.borderWidth !== undefined) css["--frame-border-width"] = `${set.borderWidth}px`;
  return css;
}
