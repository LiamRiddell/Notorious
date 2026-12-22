/**
 * @module
 * A note painted into a picture of the board as its card draws it (#1227): the kit's Note, with
 * its icon and title on the 56 header, its rows under a hairline (each expression in the kit's
 * syntax colors with Solve's result at the right, an error's alert and message, headings and
 * prose) and the Total strip. The board preview, Copy as image, the Frames panel's pictures and an
 * agent's picture all paint through `selectionPng`, so each holds the answers the screen shows.
 * The canvas package never imports the kit or Solve: the app reads the note into its rows, colors
 * and words (`PaintedNote`) and hands them in with the picture's source, one note at a time as the
 * painter reaches it, so a picture of thousands of notes still paints a slice a frame.
 *
 * ```mermaid
 * flowchart LR
 *   APP["App: noteRows, the kit's tokenizer, words, icons"] -->|"PaintedNote, one a block"| PAINT["paintNote"]
 *   PAINT --> HEADER["Icon and title, 56 high"]
 *   PAINT --> ROWS["Rows of 24: pieces in syntax colors, results at the right"]
 *   PAINT --> STRIP["Total strip, 40 on muted"]
 * ```
 */
import { drawingOf } from "./blocks/registry.ts";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { TextStyle } from "./blocks/drawing.ts";
import { paintIcon } from "./iconPicture.ts";
import { MAX_LINE_CHARACTERS } from "./noteLayout.ts";
import { type NoteColors, type SceneTheme } from "./sceneTheme.ts";
import { FALLBACK_NOTE_COLORS } from "./sceneThemeFallback.ts";
import { cssHex as hex, type ImageContext } from "./selectionImage.ts";

/**
 * One piece of an expression as the card colors it: its text and the kit's syntax category, or
 * null for the expression's own color.
 */
export interface PaintedPiece {
  readonly text: string;
  readonly color: string | null;
}

/**
 * One row of a note as its card draws it: a heading, a line of prose, or an expression with its
 * result or its error.
 */
export type PaintedNoteRow =
  | { readonly kind: "heading"; readonly text: string; readonly level?: 1 | 2 | 3 }
  | {
    readonly kind: "text";
    readonly text: string;
    /**
     * A quote's or a divider's rule, which the row's text leaves out (#1742); left out for prose.
     */
    readonly rule?: "quote" | "divider";
  }
  | {
    readonly kind: "line";
    readonly pieces: readonly PaintedPiece[];
    readonly result?: string;
    readonly error?: string;
  };

/**
 * A note as the app reads it for a picture: what its card would draw.
 */
export interface PaintedNote {
  /**
   * The title the header shows, or the placeholder for none.
   */
  readonly title: string;
  readonly placeholder: boolean;
  readonly rows: readonly PaintedNoteRow[];
  /**
   * Whether the note works things out (the kit's `solve` variant); every row is 24 (ADR-0463).
   */
  readonly solve: boolean;
  /**
   * The Total strip's value, absent for none, and its label.
   */
  readonly total?: string;
  readonly totalLabel: string;
  /**
   * What a folded note's header shows at its right: its Total, or else its summary.
   */
  readonly folded?: { readonly text: string; readonly total: boolean };
  /**
   * The header icon's path data (ICON_UNITS square), absent for none; and the alert drawn in place
   * of a line's result when Solve could not work it out.
   */
  readonly icon?: string;
  readonly alert?: string;
}

/**
 * The kit Note's measures, in board units: the card's sides, the header and its icon and title,
 * the rows, the type sizes and the Total strip (the kit's `.nui-item__header`, `.nui-note__body`,
 * `.nui-note-line` and `.nui-note__total`).
 */
export const NOTE_PICTURE = Object.freeze({
  side: 16,
  header: 56,
  icon: 18,
  iconTop: 19,
  iconGap: 12,
  titleMiddle: 28,
  titleSize: 16,
  bodyPadding: 8,
  row: 24,
  columnGap: 12,
  monoSize: 14,
  proseSize: 15,
  captionSize: 13,
  errorRow: 48,
  alert: 14,
  strip: 40,
  stripRadius: 13,
});

/**
 * The colors a note's parts are painted in: the kit's tokens, each the note's own ink when it has
 * one (#130), as its card sets every ink token to it.
 */
interface NoteInks {
  readonly text: string;
  readonly quiet: string;
  readonly subtle: string;
  readonly result: string;
  readonly error: string;
  readonly icon: string;
  readonly strip: string;
  readonly border: string;
  readonly strongBorder: string;
  readonly alpha: number;
  syntax(category: string | null): string;
}

/**
 * The inks of a note drawn with `body` in `theme`.
 */
function noteInks(body: TextStyle, theme: SceneTheme, solve: boolean): NoteInks {
  const colors: NoteColors = theme.note ?? FALLBACK_NOTE_COLORS;
  const ink = body.inked ? hex(body.color) : null;
  const expression = ink ?? hex(colors.syntax.get("number") ?? body.color);
  const quiet = ink ?? hex(theme.muted);
  return {
    text: hex(body.color),
    quiet,
    subtle: hex(colors.subtle),
    result: ink ?? hex(theme.result),
    error: hex(theme.error),
    // A Solve note's icon keeps its signal tone on any fill; a text note's is the quiet ink.
    icon: solve ? hex(colors.icon) : quiet,
    strip: hex(colors.strip),
    border: hex(theme.border),
    strongBorder: hex(theme.frameBorder),
    alpha: body.inked ? body.alpha : 1,
    syntax: (category) => {
      if (category === null) return expression;
      // An error keeps its danger color on any fill; every other part takes the note's ink.
      if (category === "error") return hex(colors.syntax.get("error") ?? theme.error);
      const color = colors.syntax.get(category);
      return ink ?? (color === undefined ? expression : hex(color));
    },
  };
}

/**
 * `text` cut with an ellipsis to fit `room` as the context's font measures it, at most
 * MAX_LINE_CHARACTERS long; nothing when not even the ellipsis fits.
 */
export function fittedText(context: ImageContext, text: string, room: number): string {
  const bounded = text.length > MAX_LINE_CHARACTERS ? text.slice(0, MAX_LINE_CHARACTERS) : text;
  if (!(room > 0)) return "";
  if (bounded === text && context.measureText(text).width <= room) return text;
  // The longest start that fits with its ellipsis, found by halving.
  let low = 0;
  let high = bounded.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (context.measureText(`${bounded.slice(0, middle)}…`).width <= room) low = middle;
    else high = middle - 1;
  }
  if (low === 0) return context.measureText("…").width <= room ? "…" : "";
  return `${bounded.slice(0, low)}…`;
}

/**
 * Paints one line of text, cut to `room`, with its left (or its right, for `align` "right") at
 * `x` and its middle at `y`; answers how wide it was painted.
 */
function paintFitted(
  context: ImageContext,
  text: string,
  at: { readonly x: number; readonly y: number; readonly room: number },
  look: { readonly font: string; readonly color: string; readonly align?: "left" | "right" },
): number {
  context.font = look.font;
  const shown = fittedText(context, text, at.room);
  if (shown === "") return 0;
  context.fillStyle = look.color;
  context.textAlign = look.align ?? "left";
  context.fillText(shown, at.x, at.y);
  return context.measureText(shown).width;
}

/**
 * The header: the icon on the 16 edge and the title after it, the folded answer at the right of a
 * folded note.
 */
function paintHeader(
  context: ImageContext,
  block: SceneBlock,
  note: PaintedNote,
  paint: { readonly inks: NoteInks; readonly body: TextStyle; readonly theme: SceneTheme },
): void {
  const { side, icon, iconTop, iconGap, titleMiddle, titleSize, monoSize } = NOTE_PICTURE;
  const { inks, body, theme } = paint;
  // The icon on the 16 edge, centered in the 32 row; with none, the title takes its place.
  if (note.icon !== undefined) {
    paintIcon(context, note.icon, { x: side, y: iconTop, size: icon, color: inks.icon });
  }
  const left = note.icon === undefined ? side : side + icon + iconGap;
  let right = block.w - side;
  context.globalAlpha = inks.alpha;
  // A folded note's answer takes the header's right, at most half of it, before the title.
  if (block.collapsed && note.folded !== undefined) {
    const width = paintFitted(context, note.folded.text, {
      x: right,
      y: titleMiddle,
      room: (block.w - side * 2) / 2,
    }, {
      font: `500 ${monoSize}px ${theme.fontCanvasMono}`,
      color: note.folded.total ? inks.result : inks.quiet,
      align: "right",
    });
    right -= width === 0 ? 0 : width + iconGap;
  }
  // The title in the heading type, cut to what is left; the placeholder in the subtle color.
  paintFitted(context, note.title, { x: left, y: titleMiddle, room: right - left }, {
    font: `600 ${titleSize}px ${body.titleFontFamily}`,
    color: note.placeholder ? inks.subtle : inks.text,
  });
}

/**
 * An expression's pieces, each in its syntax color, from `x` and cut to `room`.
 */
function paintPieces(
  context: ImageContext,
  pieces: readonly PaintedPiece[],
  at: { readonly x: number; readonly y: number; readonly room: number },
  paint: { readonly inks: NoteInks; readonly font: string },
): void {
  let x = at.x;
  const end = at.x + at.room;
  for (const piece of pieces) {
    // A comment is italic, as the kit's highlight draws it.
    const font = piece.color === "comment" ? `italic ${paint.font}` : paint.font;
    const width = paintFitted(context, piece.text, { x, y: at.y, room: end - x }, {
      font,
      color: paint.inks.syntax(piece.color),
    });
    x += width;
    if (width === 0 || x >= end) return;
  }
}

/**
 * One expression row at `top`: its pieces, and its result at the right, or the alert there and
 * the message under it. Answers the row's height.
 */
function paintLine(
  context: ImageContext,
  block: SceneBlock,
  row: Extract<PaintedNoteRow, { kind: "line" }>,
  paint: { readonly top: number; readonly inks: NoteInks; readonly note: PaintedNote },
  theme: SceneTheme,
): number {
  const { side, row: height, columnGap, monoSize, captionSize, errorRow, alert } = NOTE_PICTURE;
  const { top, inks } = paint;
  const middle = top + height / 2;
  const content = block.w - side * 2;
  const mono = `${monoSize}px ${theme.fontCanvasMono}`;
  // The expression keeps at least half the row; the result takes what is left, at the right.
  let taken = 0;
  if (row.error !== undefined && paint.note.alert !== undefined) {
    paintIcon(context, paint.note.alert, {
      x: block.w - side - alert,
      y: middle - alert / 2,
      size: alert,
      color: inks.error,
    });
    taken = alert + columnGap;
  } else if (row.result !== undefined) {
    const width = paintFitted(context, row.result, {
      x: block.w - side,
      y: middle,
      room: content / 2 - columnGap,
    }, { font: `500 ${mono}`, color: inks.result, align: "right" });
    taken = width === 0 ? 0 : width + columnGap;
  }
  paintPieces(context, row.pieces, { x: side, y: middle, room: content - taken }, {
    inks,
    font: mono,
  });
  if (row.error === undefined) return height;
  paintFitted(context, row.error, { x: side, y: top + height + 10, room: content }, {
    font: `${captionSize}px ${theme.fontCanvas}`,
    color: inks.error,
  });
  return errorRow;
}

/**
 * The rule of a quote or a divider row at `top`, as the kit's rows draw it: a divider's hairline
 * across the middle of the row in the border color, a quote's 2 pixel bar down the row at the side
 * padding in the strong border color.
 */
function paintRule(
  context: ImageContext,
  block: SceneBlock,
  rule: "quote" | "divider" | undefined,
  paint: { readonly top: number; readonly inks: NoteInks },
): void {
  if (rule === undefined) return;
  const { side, row } = NOTE_PICTURE;
  context.globalAlpha = 1;
  if (rule === "quote") {
    context.fillStyle = paint.inks.strongBorder;
    context.fillRect(side, paint.top, 2, row);
    return;
  }
  context.fillStyle = paint.inks.border;
  context.fillRect(side, paint.top + Math.floor((row - 1) / 2), Math.max(0, block.w - side * 2), 1);
}

/**
 * One heading or prose row at `top`; answers its height, 24 for every row (ADR-0463). A heading is
 * the prose face in its level's size and weight with no `#`, the third level quiet, as the card
 * sets it; a blank row paints nothing and keeps its height.
 */
function paintWords(
  context: ImageContext,
  block: SceneBlock,
  row: Extract<PaintedNoteRow, { kind: "heading" | "text" }>,
  paint: { readonly top: number; readonly inks: NoteInks },
  fonts: { readonly prose: string; readonly mono: string },
): number {
  const { side, row: height, proseSize } = NOTE_PICTURE;
  const at = { x: side, y: paint.top + height / 2, room: block.w - side * 2 };
  if (row.kind === "text") {
    paintRule(context, block, row.rule, paint);
    paintFitted(context, row.text, at, {
      font: `${proseSize}px ${fonts.prose}`,
      color: row.rule === "quote" ? paint.inks.quiet : paint.inks.text,
    });
    return height;
  }
  const level = row.level ?? 1;
  const size = level === 1 ? 20 : level === 2 ? 16 : proseSize;
  paintFitted(context, row.text, at, {
    font: `${level === 3 ? 500 : 600} ${size}px ${fonts.prose}`,
    color: level === 3 ? paint.inks.quiet : paint.inks.text,
  });
  return height;
}

/**
 * The Total strip at `top`: its label at the left, its value at the right, on the muted fill
 * under a hairline, its lower corners rounded as the card's.
 */
function paintStrip(
  context: ImageContext,
  block: SceneBlock,
  note: PaintedNote & { readonly total: string },
  paint: { readonly top: number; readonly inks: NoteInks; readonly theme: SceneTheme },
): void {
  const { side, row, strip, stripRadius, monoSize, proseSize, columnGap } = NOTE_PICTURE;
  const { top, inks, theme } = paint;
  context.globalAlpha = 1;
  context.fillStyle = inks.border;
  context.fillRect(0, top, block.w, 1);
  context.fillStyle = inks.strip;
  context.beginPath();
  context.roundRect(0, top + 1, block.w, strip - 1, [0, 0, stripRadius, stripRadius]);
  context.fill();
  context.globalAlpha = inks.alpha;
  const middle = top + (strip - row) / 2 + row / 2;
  const value = paintFitted(context, note.total, {
    x: block.w - side,
    y: middle,
    room: (block.w - side * 2) * 0.6,
  }, { font: `500 ${monoSize}px ${theme.fontCanvasMono}`, color: inks.result, align: "right" });
  paintFitted(context, note.totalLabel, {
    x: side,
    y: middle,
    room: block.w - side * 2 - value - columnGap,
  }, { font: `${proseSize}px ${theme.fontCanvas}`, color: inks.quiet });
}

/**
 * The rows from `top` down, each painted while it starts inside the card; answers where the last
 * one ends.
 */
function paintRows(
  context: ImageContext,
  block: SceneBlock,
  note: PaintedNote,
  paint: { readonly top: number; readonly inks: NoteInks; readonly body: TextStyle },
  theme: SceneTheme,
): number {
  const fonts = { prose: paint.body.titleFontFamily, mono: theme.fontCanvasMono };
  let top = paint.top;
  for (const row of note.rows) {
    // Rows past the card's bottom are cut off, so they are not painted at all.
    if (top >= block.h) break;
    if (row.kind === "line") {
      top += paintLine(context, block, row, { top, inks: paint.inks, note }, theme);
      continue;
    }
    top += paintWords(context, block, row, { top, inks: paint.inks }, fonts);
  }
  return top;
}

/**
 * Paints a note's header, rows and Total strip as its card draws them, its top left corner at the
 * origin, over its shape; the caller clips it to the card. A folded note is its header.
 */
export function paintNote(
  context: ImageContext,
  block: SceneBlock,
  note: PaintedNote,
  theme: SceneTheme,
): void {
  if (!(block.w > 0 && block.h > 0)) return;
  const body = drawingOf(block.kind).textLook({ ...block, collapsed: false }, theme).body;
  if (body === null) return;
  const inks = noteInks(body, theme, note.solve);
  context.save();
  context.textBaseline = "middle";
  context.textAlign = "left";
  paintHeader(context, block, note, { inks, body, theme });
  if (!block.collapsed) {
    const { header, bodyPadding } = NOTE_PICTURE;
    let bottom = header;
    // The rows sit under a hairline, 8 in; a note with none draws no body.
    if (note.rows.length > 0) {
      context.globalAlpha = 1;
      context.fillStyle = inks.border;
      context.fillRect(0, header, block.w, 1);
      context.globalAlpha = inks.alpha;
      const top = header + 1 + bodyPadding;
      bottom = paintRows(context, block, note, { top, inks, body }, theme) + bodyPadding;
    }
    const total = note.total;
    if (note.solve && total !== undefined && bottom < block.h) {
      paintStrip(context, block, { ...note, total }, { top: bottom, inks, theme });
    }
  }
  context.restore();
}
