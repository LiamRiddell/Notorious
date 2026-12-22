/**
 * @module
 * How the canvas draws a note: a white rounded card with a hairline border, a plain tile far
 * out, its lines in the card's foreground, each as its style says when it has one (#213), its
 * prose in the canvas face at `text-body` 15 and its sums in mono at `text-mono` 14 on the same
 * 24 rows, as its card sets them (#1875, note.md question 1). Its
 * title is no part of the card: it is the block header above it, drawn at one size on screen by
 * the shared header layer from the note's interaction row (`blockHeaders.ts`, design
 * specification §3), so the 35% swap moves no title. A click on a selected note edits it, a press
 * on a folded note's chevron expands it (#777), and its original size is a new note's width with
 * its own height, which its handles set (ADR-0087).
 */
import { NOTE } from "@notorious/model/blocks";
import type { SceneTheme } from "../sceneTheme.ts";
import {
  type BlockDrawing,
  type BodyInset,
  canvasWords,
  CARD_PADDING,
  cardMapLook,
  cardTextLook,
  drawCardShape,
  drawNoteRules,
  HEADER_GRIP,
  headerLabel,
  type MapLook,
  noteMarkdownView,
  type OwnLook,
  reflowOriginalSize,
  type SceneBlock,
  shapeLook,
  type ShapePen,
  type TextLook,
  type TextStyle,
  textStyle,
} from "./drawing.ts";

/**
 * The note's prose size, the kit's `text-body`, and its sums' size, the kit's `text-mono`: 15 and
 * 14 on the same 24 row.
 */
const PROSE_SIZE = 15;
const EXPRESSION_SIZE = 14;

/**
 * Where the kit's note card puts its first line, in board units from the card's corner: inside the
 * 1 pixel border, `card-padding-board` (16) from the side and `space-2` (8) from the top and the
 * bottom, each line's glyphs in the middle of its 24 row. The middle drawing starts every line
 * where the close card does, so the 35% level of detail swap moves no line (#1838).
 */
export const NOTE_BODY_INSET: BodyInset = Object.freeze({
  x: CARD_PADDING + 1,
  top: 9,
  bottom: 9,
  halfLeading: true,
});

/**
 * The note's own look in a theme: the kit's card with its hairline, the card's foreground, its
 * prose in the canvas face at 15.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: theme.card,
    border: theme.border,
    borderWidth: 1,
    radius: 14,
    foreground: theme.cardForeground,
    font: "sans",
    textSize: PROSE_SIZE,
  };
}

/**
 * A note's text style: its prose as its style says, and its sums in the canvas mono face at 14
 * for every 15 of the prose, so a note sized larger keeps the two in step.
 */
export function noteTextStyle(block: Pick<SceneBlock, "style">, theme: SceneTheme): TextStyle {
  const body = textStyle(NOTE, block.style, theme, ownLook(theme));
  const size = Number.isFinite(body.fontSize) && body.fontSize > 0 ? body.fontSize : PROSE_SIZE;
  const fontSize = Math.max(1, Math.round((size * EXPRESSION_SIZE) / PROSE_SIZE));
  return { ...body, expressions: { fontFamily: theme.fontCanvasMono, fontSize } };
}

/**
 * The note's header summary: its Total when its Solve worker worked one out, else none (Solve off,
 * or no sum in the text).
 */
function noteSummary(_block: SceneBlock, total: string | undefined): string {
  return total === undefined || total.trim() === "" ? "" : canvasWords().total(total);
}

/**
 * The note's drawing.
 */
export const NOTE_DRAWING: BlockDrawing = Object.freeze({
  kind: "note",
  // Its selection line follows its rounded corners (ADR-0418).
  selectionRadius: 14,
  grip: HEADER_GRIP,
  nameLabel: headerLabel(NOTE, undefined, noteSummary),
  clickEdits: true,
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    drawCardShape(card, block, height, shapeLook(NOTE, block.style, theme, ownLook(theme)), far);
    // The rules of its quote and divider lines, which the lines' text leaves out (#1742).
    if (!far) drawNoteRules(card, block, noteTextStyle(block, theme), NOTE_BODY_INSET, theme);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(shapeLook(NOTE, block.style, theme, ownLook(theme)), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    // The title is the header's, above the card, never drawn inside it.
    return {
      ...cardTextLook(block, noteTextStyle(block, theme)),
      title: null,
      inset: NOTE_BODY_INSET,
      view: noteMarkdownView,
    };
  },
  originalSize(block: SceneBlock) {
    return reflowOriginalSize(NOTE, block);
  },
});
