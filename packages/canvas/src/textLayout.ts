/**
 * @module
 * How a text block's text is laid out (#171, ADR-0079): its lines, and the box they need. In auto
 * width the lines break only where the text does and the box is as wide as the longest; in fixed
 * width the text wraps at the box's width, between words where it can and inside a word too long
 * for a line (CSS `overflow-wrap: anywhere`), never splitting a character in two. The height is
 * always the lines'. Pure, with the measuring handed in, so it is tested without fonts and the
 * canvas draws with it at the middle level of detail.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Text, type size,<br/>width mode, width"] --> PARAGRAPHS["Paragraphs: split at line breaks"]
 *   PARAGRAPHS -->|auto| LINES["One line each"]
 *   PARAGRAPHS -->|fixed| WRAP["Wrapped between words,<br/>a long word by characters"]
 *   WRAP --> LINES
 *   LINES --> BOX["Box: longest line or the width,<br/>lines times the line height"]
 * ```
 */
import { directionAt, TEXT_INSET, TEXT_LEADING } from "@notorious/model/blocks";
import type { LaidOutLine } from "./noteLayout.ts";

export { TEXT_INSET, TEXT_LEADING };

/**
 * The share of the type size an average character is wide, for a measure that has no font.
 */
const AVERAGE_CHARACTER = 0.55;

/**
 * The width of `text` from `start` to `end`, in board units, at the type size being laid out.
 */
export type MeasureText = (text: string, start: number, end: number) => number;

/**
 * What a layout needs: the type size, how the width is set, the box's width (used when it is
 * fixed), how to measure, and how many lines to find at most.
 */
export interface TextLayoutOptions {
  readonly fontSize: number;
  readonly widthMode: "auto" | "fixed";
  readonly width: number;
  readonly measure?: MeasureText;
  /**
   * The most lines to find; a longer text is cut there, and its box is the lines found.
   */
  readonly maxLines?: number;
  /**
   * The room round the lines inside the box; a text block's TEXT_INSET when left out.
   */
  readonly inset?: { readonly x: number; readonly y: number };
  /**
   * The line height as a share of the type size; TEXT_LEADING when left out.
   */
  readonly leading?: number;
}

/**
 * One line, by where it starts and ends in the text.
 */
export interface TextLine {
  readonly start: number;
  readonly end: number;
}

/**
 * A text laid out: its lines, the height of one, and its box in board units.
 */
export interface TextLayout {
  readonly lines: readonly TextLine[];
  readonly lineHeight: number;
  readonly w: number;
  readonly h: number;
  /**
   * Whether the text has more lines than `maxLines`.
   */
  readonly cut: boolean;
  /**
   * Whether a word too long for a line was broken inside it.
   */
  readonly broken: boolean;
}

/**
 * A measure with no font: an average character's width for each code unit.
 */
export function averageMeasure(fontSize: number): MeasureText {
  return (_text, start, end) => Math.max(0, end - start) * fontSize * AVERAGE_CHARACTER;
}

/**
 * Whether the code unit at `index` is the second half of a character, which a line never
 * starts with.
 */
function insideCharacter(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  const before = text.charCodeAt(index - 1);
  return code >= 0xdc00 && code <= 0xdfff && before >= 0xd800 && before <= 0xdbff;
}

/**
 * Whether a line may break either side of the code unit `code`: a Chinese or Japanese character,
 * kana or a Korean syllable, which are written without spaces and break between any two, as a
 * browser breaks them.
 */
function breaksAround(code: number): boolean {
  return (code >= 0x3000 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xffef);
}

/**
 * The end of the next word after `from`, with the spaces that follow it, before `limit`. A
 * character that breaks either side of it is a word of its own.
 */
function nextBreak(text: string, from: number, limit: number): number {
  let at = from;
  if (at < limit && breaksAround(text.charCodeAt(at))) at++;
  else {
    while (at < limit && text[at] !== " " && !breaksAround(text.charCodeAt(at))) at++;
  }
  while (at < limit && text[at] === " ") at++;
  return at;
}

/**
 * The end before which a run without a break fits in `room` from `start`: found by halving, at
 * least one character, and never inside one.
 */
function charactersThatFit(
  text: string,
  start: number,
  limit: number,
  room: number,
  measure: MeasureText,
): number {
  let low = start + 1;
  let high = limit;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(text, start, middle) <= room) low = middle;
    else high = middle - 1;
  }
  // A character is never cut in two: one more unit keeps its second half on this line.
  return low < limit && insideCharacter(text, low) ? low + 1 : low;
}

/**
 * The lines of one paragraph, `start` to `end`, wrapped in `room`, added to `lines` until there
 * are `maxLines`. Answers whether a word too long for a line was broken inside it.
 */
function wrapParagraph(
  text: string,
  paragraph: TextLine,
  room: number,
  measure: MeasureText,
  lines: TextLine[],
  maxLines: number,
): boolean {
  let start = paragraph.start;
  let broken = false;
  // An empty paragraph is one empty line, as a blank line in the text is.
  if (start === paragraph.end) {
    lines.push(paragraph);
    return false;
  }
  while (start < paragraph.end && lines.length < maxLines) {
    let end = start;
    // Whole words while they fit; trailing spaces never count against the room.
    for (;;) {
      const next = nextBreak(text, end, paragraph.end);
      if (next === end) break;
      let visible = next;
      while (visible > end && text[visible - 1] === " ") visible--;
      if (end > start && measure(text, start, visible) > room) break;
      if (end === start && measure(text, start, visible) > room) {
        end = charactersThatFit(text, start, visible, room, measure);
        broken ||= end < visible;
        break;
      }
      end = next;
    }
    lines.push({ start, end });
    start = end;
  }
  return broken;
}

/**
 * Lays out a text block's text, or answers null for a type size or a fixed width that is not a
 * number above zero, which lays out nothing. Only the lines up to `maxLines` are found, so a
 * million characters cost one pass over the lines asked for.
 */
export function layoutText(text: string, options: TextLayoutOptions): TextLayout | null {
  const { fontSize, widthMode } = options;
  if (!Number.isFinite(fontSize) || fontSize <= 0) return null;
  const fixed = widthMode === "fixed";
  if (fixed && (!Number.isFinite(options.width) || options.width <= 0)) return null;
  const measure = options.measure ?? averageMeasure(fontSize);
  const maxLines = Math.max(1, Math.floor(options.maxLines ?? Number.MAX_SAFE_INTEGER));
  const inset = options.inset ?? TEXT_INSET;
  const room = Math.max(0, options.width - inset.x * 2);
  const lines: TextLine[] = [];
  let at = 0;
  let cut = false;
  let broken = false;
  // Paragraph by paragraph, each found by its line break rather than by splitting the text.
  for (;;) {
    const found = text.indexOf("\n", at);
    const end = found < 0 ? text.length : found;
    const paragraph = { start: at, end: end > at && text[end - 1] === "\r" ? end - 1 : end };
    if (fixed) broken = wrapParagraph(text, paragraph, room, measure, lines, maxLines) || broken;
    else lines.push(paragraph);
    if (lines.length >= maxLines) {
      cut = found >= 0 || (lines.at(-1)?.end ?? paragraph.end) < paragraph.end;
      break;
    }
    if (found < 0) break;
    at = found + 1;
  }
  const leading = options.leading;
  const lineHeight = fontSize *
    (leading !== undefined && Number.isFinite(leading) && leading > 0 ? leading : TEXT_LEADING);
  let widest = 0;
  if (!fixed) {
    for (const line of lines) widest = Math.max(widest, measure(text, line.start, line.end));
  }
  return {
    lines,
    lineHeight,
    w: fixed ? options.width : widest + inset.x * 2,
    h: lines.length * lineHeight + inset.y * 2,
    cut,
    broken,
  };
}

/**
 * The direction a text reads in, from its first letter that has one: right to left for Hebrew,
 * Arabic and the scripts beside them, otherwise left to right. An auto-width text that reads
 * right to left grows to the left.
 */
export function textDirection(text: string): "ltr" | "rtl" {
  const letter = /\p{L}/u.exec(text.slice(0, 1_000));
  return letter !== null && RIGHT_TO_LEFT.test(letter[0]) ? "rtl" : "ltr";
}

/**
 * The scripts read right to left.
 */
const RIGHT_TO_LEFT =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/**
 * A layout's lines as the sprite builds them, one at a time, each cut from the text only when it
 * is built.
 */
export class TextLines {
  readonly count: number;
  readonly #text: string;
  readonly #lines: readonly TextLine[];

  constructor(text: string, layout: TextLayout) {
    this.#text = text;
    this.#lines = layout.lines;
    this.count = layout.lines.length;
  }

  /**
   * Line `index`, with no Solve result, or undefined past the last.
   */
  line(index: number): LaidOutLine | undefined {
    const line = this.#lines[index];
    if (line === undefined) return undefined;
    return {
      text: this.#text.slice(line.start, line.end).trimEnd(),
      result: undefined,
      from: line.start,
      direction: directionAt(this.#text, line.start),
    };
  }
}
