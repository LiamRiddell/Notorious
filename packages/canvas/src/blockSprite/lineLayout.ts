/**
 * @module
 *
 * Where a block's lines of text go: the layout, the alignment and the placement of free and boxed lines.
 */
import { type TextAlign } from "@notorious/model/blocks";
import { type BodyInset, CARD_BODY_INSET, CARD_PADDING, type TextLook } from "../blocks/drawing.ts";
import type { TextStyle } from "../blocks/styleLook.ts";
import { type LaidOutLine, type LineResult, NoteLines } from "../noteLayout.ts";
import { fittedLinePlacement } from "../fittedLinePlacement.ts";
import { layoutText, TEXT_INSET, TEXT_LEADING, TextLines } from "../textLayout.ts";
import type { SceneTheme } from "../sceneTheme.ts";
import { itemOfLine, type RichLines, richLinesOf } from "../textRuns.ts";
import { LINE_HEIGHT, type LineLayout, type SceneBlock, TEXT_SIZE } from "./spriteTypes.ts";

/**
 * Where the lines of a block's body go, the same for the GPU and an image of the selection (#197):
 * in a shape's text box (#53), or the block itself, fitted (a sticky), free (a text block) or a card's.
 */
export function lineLayout(
  block: SceneBlock,
  results: readonly LineResult[],
  look: TextLook,
  body: TextStyle,
  theme: SceneTheme,
): LineLayout {
  // The text's marks and list lines go with its lines (#170); a note's Markdown is read first.
  const shown = look.view?.(block, results) ?? block;
  const rich = richLinesOf(shown);
  const extra = rich === undefined ? {} : { rich };
  if (look.box !== undefined) {
    return {
      ...boxedLayout(shown, results, { box: look.box, fitted: look.fitted }, { body, theme }),
      ...extra,
    };
  }
  const fadeFrom = Number.MAX_SAFE_INTEGER;
  const placed = look.fitted !== undefined
    ? fittedLinePlacement(shown, body, look.fitted.fit, look.fitted.inset)
    : look.free === undefined
    ? { ...linePlacement(shown, body, results, look.title !== null, look.inset), fadeFrom }
    : { ...freeLinePlacement(block, body, look.free.widthMode), inset: TEXT_INSET.x, fadeFrom };
  return { ...placed, body, theme, width: block.w, left: 0, ...extra };
}

/**
 * The body as a line is placed by it: a left alignment is the start of the paragraph, so a line of
 * a right to left paragraph is aligned right, unless it is a list line, which keeps its indent
 * and marker at the left (ADR-0311). Any other alignment is a place on the card and stays.
 */
export function startAligned(
  body: TextStyle,
  line: LaidOutLine,
  rich: RichLines | undefined,
): TextStyle {
  if (body.align !== "left" || line.direction !== "rtl") return body;
  if (rich !== undefined && line.from !== undefined && itemOfLine(rich, line.from) !== null) {
    return body;
  }
  return { ...body, align: "right" };
}

/**
 * The x a line is placed at for its alignment: `padding` in from the left, the block's middle,
 * or `padding` in from the right.
 */
export function alignedX(align: TextAlign, padding: number, width: number): number {
  if (align === "center") return width / 2;
  return align === "right" ? width - padding : padding;
}

/**
 * The lines of a text block that fit in its height (textLayout.ts), wrapped at its width when
 * the width is fixed, at its own type size and line height, from just inside its top.
 */
export function freeLinePlacement(
  block: SceneBlock,
  body: TextStyle,
  widthMode: "auto" | "fixed",
): { readonly lines: TextLines; readonly lineHeight: number; readonly top: number } {
  const size = Number.isFinite(body.fontSize) && body.fontSize > 0 ? body.fontSize : TEXT_SIZE;
  const room = Math.max(0, block.h - TEXT_INSET.y * 2);
  const maxLines = Math.max(1, Math.floor(room / Math.max(1, size * TEXT_LEADING)));
  const layout = layoutText(block.text, { fontSize: size, widthMode, width: block.w, maxLines });
  const empty = { lines: [], lineHeight: size, w: 0, h: 0, cut: false, broken: false };
  const lines = new TextLines(block.text, layout ?? empty);
  return { lines, lineHeight: layout?.lineHeight ?? size, top: TEXT_INSET.y };
}

/**
 * The lines of a block's body laid out in its look's `box`, a box inside it (a shape's text box,
 * #53): fitted there when the look fitted them (#68), otherwise as a card of the box's size with
 * no title, moved to where the box is.
 */
function boxedLayout(
  block: SceneBlock,
  results: readonly LineResult[],
  look: { readonly box: NonNullable<TextLook["box"]>; readonly fitted: TextLook["fitted"] },
  paint: { readonly body: TextStyle; readonly theme: SceneTheme },
): LineLayout {
  const box = look.box;
  const inner = { ...block, w: box.w, h: box.h, title: "" };
  const placed = look.fitted === undefined
    ? {
      ...linePlacement(inner, paint.body, results),
      inset: CARD_PADDING,
      fadeFrom: Number.MAX_SAFE_INTEGER,
    }
    : fittedLinePlacement(inner, paint.body, look.fitted.fit, look.fitted.inset);
  return { ...placed, ...paint, top: placed.top + box.y, width: box.w, left: box.x };
}

/**
 * The lines of a block's body that fit, the height of one, and where the first goes: under the
 * title (a card that `drawsTitle` and a block with one), then at the top, the middle or the bottom
 * of the room left, as the body says. The lines are found once and cut one at a time.
 */
export function linePlacement(
  block: SceneBlock,
  body: TextStyle,
  results: readonly LineResult[],
  drawsTitle = true,
  at: BodyInset = CARD_BODY_INSET,
): {
  readonly lines: NoteLines;
  readonly lineHeight: number;
  readonly top: number;
  readonly inset: number;
  readonly halfLeading: boolean;
} {
  const size = Number.isFinite(body.fontSize) && body.fontSize > 0 ? body.fontSize : TEXT_SIZE;
  const lineHeight = Math.max(1, Math.round((size * LINE_HEIGHT) / TEXT_SIZE));
  const titled = drawsTitle && block.title !== "";
  const top = titled ? CARD_PADDING + Math.round((size * 26) / 14) : at.top;
  const bottom = block.h - at.bottom;
  const maxLines = Math.max(0, Math.floor((bottom - top) / lineHeight));
  const maxCharacters = Math.floor((block.w - at.x * 2) / (size * 0.6));
  const lines = new NoteLines(block.text, results, maxLines, maxCharacters);
  // The room the lines leave is shared above and below them as the alignment says.
  const room = Math.max(0, bottom - top - lines.count * lineHeight);
  const shift = body.verticalAlign === "middle"
    ? room / 2
    : body.verticalAlign === "bottom"
    ? room
    : 0;
  return {
    lines,
    lineHeight,
    top: top + Math.round(shift),
    inset: at.x,
    halfLeading: at.halfLeading === true,
  };
}
