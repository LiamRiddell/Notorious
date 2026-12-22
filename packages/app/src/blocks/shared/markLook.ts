/**
 * @module
 * How marks look on the page (#170, ADR-0121), one way for a card and for its editor: bold at the
 * kit's bold weight, italic, underline and strikethrough as lines through the text's own ink, a
 * link underlined in the text's ink with its address as its tooltip (so it stays readable on every
 * sticky color), a color as the palette's token or its hex code, and a highlight as a fill behind
 * the text. Each mark is its own style, so a run under several marks draws each, and a line a
 * mark draws is drawn by every run inside it.
 *
 * Highlighted text with no color of its own is drawn in an ink that reads 4.5:1 or better on its
 * highlight in both themes (#211, `highlightInk`), never in the block's own ink, which may be a
 * shape's white on a dark fill. A color mark sets `--mark-color` beside its color, and the
 * highlight draws `var(--mark-color, <its ink>)`, so the color mark wins whichever of the two
 * spans holds the other (an editor nests its decorations either way).
 */
import type { CSSProperties } from "react";
import { highlightInk, type InlineMark, type MarkValue } from "@notorious/model/blocks";
import { boardInkToken } from "@notorious/ui";
import { cssColor } from "./cardStyle.ts";

/**
 * The CSS one mark draws its run with, with the custom property a color mark sets.
 */
export type MarkCss = CSSProperties & { readonly [token: `--${string}`]: string };

/**
 * The custom property a color mark sets to its color, which a highlight's ink gives way to.
 */
export const MARK_COLOR_PROPERTY = "--mark-color";

/**
 * The ink highlighted text with no color of its own is drawn in, as CSS: a palette color's ink
 * token or black or white on a custom color; undefined for a value that is no color.
 */
export function highlightInkCss(highlight: unknown): string | undefined {
  const ink = highlightInk(highlight);
  if (ink === null) return undefined;
  return "palette" in ink ? `var(--${boardInkToken(ink.palette)})` : ink.custom;
}

/**
 * A color mark's CSS: the color, and the same as `--mark-color` for a highlight inside or around
 * it.
 */
function colorCss(value: MarkValue): MarkCss {
  if (typeof value !== "string") return {};
  const color = cssColor(value) ?? "inherit";
  return { color, [MARK_COLOR_PROPERTY]: color };
}

/**
 * A highlight's CSS: the fill behind the text, and the text in the color mark's color or the ink
 * that reads on the fill.
 */
function highlightCss(value: MarkValue): MarkCss {
  if (typeof value !== "string") return {};
  const ink = highlightInkCss(value);
  return {
    backgroundColor: cssColor(value) ?? "transparent",
    borderRadius: "0.15em",
    ...(ink === undefined ? {} : { color: `var(${MARK_COLOR_PROPERTY}, ${ink})` }),
  };
}

/**
 * The CSS one mark draws its run with.
 */
export function markCss(mark: InlineMark, value: MarkValue): MarkCss {
  switch (mark) {
    case "bold":
      return { fontWeight: 700 };
    case "italic":
      return { fontStyle: "italic" };
    case "underline":
      return { textDecorationLine: "underline" };
    case "strike":
      return { textDecorationLine: "line-through" };
    case "link":
      return {
        textDecorationLine: "underline",
        textDecorationThickness: "0.08em",
        textUnderlineOffset: "0.15em",
      };
    case "color":
      return colorCss(value);
    case "highlight":
      return highlightCss(value);
  }
}
