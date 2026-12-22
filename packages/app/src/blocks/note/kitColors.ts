/**
 * @module
 * A note's expression lines colored by the kit's own tokenizer (ADR-0164): the colors every note
 * has, whether Solve is on or off. The Solve plugin colors a line by Solve's own categories once
 * the note's Solve worker has said them (`@notorious/plugin-solve`, #1544), and hands its colors
 * in the same shape, so the card, the editor and a picture of the board draw either the same way.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["A line's text"] --> KIT["kitSpans: the kit's tokenizer"]
 *   KIT --> PIECES["linePieces: the text cut into colored pieces"]
 *   KIT --> BOOK["KitColors: the colors of each line text, kept"]
 * ```
 */
import { Nui } from "@notorious/ui/kit";

/**
 * A part of a line to color, with the kit's color for it.
 */
export interface ColorSpan {
  readonly from: number;
  readonly to: number;
  readonly color: string;
}

/**
 * The parts of `text` the kit's tokenizer colors.
 */
export function kitSpans(text: string): ColorSpan[] {
  const spans: ColorSpan[] = [];
  let at = 0;
  for (const [category, piece] of Nui.Highlight.tokenize(text)) {
    if (piece.length > 0 && category !== "plain" && category !== "") {
      spans.push({ from: at, to: at + piece.length, color: category });
    }
    at += piece.length;
  }
  return spans;
}

/**
 * A piece of a line as it is drawn: its text, and the kit's color for it or null for none.
 */
export interface LinePiece {
  readonly text: string;
  readonly color: string | null;
}

/**
 * `text` cut into the pieces `spans` color and the plain text between them, which spell the line
 * back exactly. The spans are in order and apart, as `kitSpans` gives them.
 */
export function linePieces(text: string, spans: readonly ColorSpan[]): LinePiece[] {
  const pieces: LinePiece[] = [];
  let at = 0;
  for (const { from, to, color } of spans) {
    if (from < at || to <= from || to > text.length) continue;
    if (from > at) pieces.push({ text: text.slice(at, from), color: null });
    pieces.push({ text: text.slice(from, to), color });
    at = to;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), color: null });
  return pieces;
}

/**
 * The most line texts a book keeps; past it the one kept longest is let go.
 */
export const MAX_KIT_LINES = 4_096;

/**
 * The kit's colors of the line texts an editor has drawn, by text, worked out once each: a
 * keystroke draws every line on screen again, and only a line whose text changed needs the kit's
 * tokenizer, which is the cost (#1502).
 */
export class KitColors {
  readonly #spans = new Map<string, readonly ColorSpan[]>();

  /**
   * The kit's colors of a line reading `text`. Never changed by the caller.
   */
  colorsOf(text: string): readonly ColorSpan[] {
    const kept = this.#spans.get(text);
    if (kept !== undefined) return kept;
    const spans = Object.freeze(kitSpans(text));
    this.#spans.set(text, spans);
    const oldest = this.#spans.keys().next();
    if (this.#spans.size > MAX_KIT_LINES && oldest.done !== true) this.#spans.delete(oldest.value);
    return spans;
  }

  /**
   * How many line texts are kept.
   */
  get size(): number {
    return this.#spans.size;
  }
}
