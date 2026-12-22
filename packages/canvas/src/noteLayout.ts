/**
 * @module
 * How a note's text is laid out in its card: which lines fit, each cut to the card's width,
 * with the Solve result for each line at the right. Pure, so it is tested without drawing.
 *
 * A note may hold a million characters (MAX_TEXT), so its lines are found once, as offsets,
 * and each is cut from the text only when it is drawn: laying out a long note never splits the
 * whole text into strings, and one line never holds more than MAX_LINE_CHARACTERS.
 */
import { readsAsExpression } from "@notorious/model/blocks";
import type { TextStyle } from "./blocks/styleLook.ts";

/**
 * A Solve result for one line of a note, or an error when the line could not be worked out.
 */
export interface LineResult {
  readonly line: number;
  readonly text: string;
  readonly error: boolean;
}

/**
 * One line of a note as it is drawn: its text, cut to fit, and its result.
 */
export interface LaidOutLine {
  readonly text: string;
  readonly result: LineResult | undefined;
  /**
   * Where the line starts in the block's text, for drawing its marks and list (#170); left out
   * for a note's line, which holds neither.
   */
  readonly from?: number;
  /**
   * The direction of the paragraph the line belongs to (ADR-0311), so a wrapped line of a right
   * to left paragraph is placed as the paragraph is; left out for a note's line, which reads left
   * to right.
   */
  readonly direction?: "ltr" | "rtl";
}

/**
 * The most characters one drawn line holds, however wide its card: a longer line is cut with
 * an ellipsis. It bounds what measuring a line costs and the size of its texture.
 */
export const MAX_LINE_CHARACTERS = 1_000;

/**
 * The lines of a note that fit in `maxLines`, found once and cut to about `maxCharacters` one
 * at a time, so a caller draws only the lines it needs.
 */
export class NoteLines {
  /**
   * How many lines fit: the text's lines, at most `maxLines`.
   */
  readonly count: number;
  readonly #text: string;
  readonly #starts: readonly number[];
  readonly #ends: readonly number[];
  readonly #results: ReadonlyMap<number, LineResult>;
  readonly #maxCharacters: number;

  /**
   * The lines of `text` that fit in `maxLines`, each to be cut to about `maxCharacters`.
   */
  constructor(
    text: string,
    results: readonly LineResult[],
    maxLines: number,
    maxCharacters: number,
  ) {
    // No number is no lines; Infinity is every line of the text.
    const limit = Number.isNaN(maxLines) ? 0 : Math.max(0, Math.floor(maxLines));
    const starts: number[] = [];
    const ends: number[] = [];
    // Only the newlines of the lines that fit are looked for, never the rest of the text.
    let at = 0;
    while (starts.length < limit) {
      const next = text.indexOf("\n", at);
      starts.push(at);
      ends.push(next < 0 ? text.length : next);
      if (next < 0) break;
      at = next + 1;
    }
    this.count = starts.length;
    this.#text = text;
    this.#starts = starts;
    this.#ends = ends;
    this.#results = new Map(results.map((result) => [result.line, result]));
    const characters = Number.isNaN(maxCharacters) ? 0 : Math.floor(maxCharacters);
    this.#maxCharacters = Math.min(MAX_LINE_CHARACTERS, characters);
  }

  /**
   * Line `index` cut to fit, with its result, or undefined past the lines that fit.
   */
  line(index: number): LaidOutLine | undefined {
    const start = this.#starts[index];
    const end = this.#ends[index];
    if (start === undefined || end === undefined) return undefined;
    const result = this.#results.get(index);
    // A line with a result leaves room at the right for it.
    const room = result === undefined
      ? this.#maxCharacters
      : Math.max(4, this.#maxCharacters - result.text.length - 2);
    const length = end - start;
    const text = length > room
      ? `${this.#text.slice(start, start + Math.max(1, room - 1))}…`
      : this.#text.slice(start, end);
    return { text, result };
  }
}

/**
 * The lines of a note that fit in `maxLines`, each cut to about `maxCharacters`, with the
 * result for that line. Pure, so how a note is laid out is tested without drawing it.
 */
export function layoutLines(
  text: string,
  results: readonly LineResult[],
  maxLines: number,
  maxCharacters: number,
): LaidOutLine[] {
  const lines = new NoteLines(text, results, maxLines, maxCharacters);
  const laidOut: LaidOutLine[] = [];
  for (let index = 0; index < lines.count; index++) {
    const line = lines.line(index);
    if (line !== undefined) laidOut.push(line);
  }
  return laidOut;
}

/**
 * The style line `line` is drawn in (#1875): the body's, or for a line that reads as a sum, a
 * line Solve answered or one with digits, operators or a currency sign, the body with its
 * expression face and size, so a note's prose is sans and its sums mono, as its card sets them.
 */
export function lineFace(body: TextStyle, line: LaidOutLine): TextStyle {
  const face = body.expressions;
  if (face === undefined) return body;
  if (line.result === undefined && !readsAsExpression(line.text)) return body;
  return { ...body, fontFamily: face.fontFamily, fontSize: face.fontSize };
}
