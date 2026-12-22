/**
 * @module
 * Fitting text inside a fixed box, as the reference whiteboard fits a sticky's text (#106): the
 * largest type size on a ladder at which the text, wrapped at the box's width, fits the box's
 * height, or, given a range (`FitRange`), the largest whole size in it, as the reference
 * whiteboard's sticky fits continuously from 64 down to 6 (ADR-0442). A word too long for a line is
 * broken inside it only at the smallest size; text that does not fit even there is
 * laid out at the smallest size and said not to fit, and the drawing clips it with a fade. Pure,
 * with the measuring handed in, so the kit's cards above 35% and Pixi below draw the same size
 * from the same answer, and it is tested without fonts.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Text, box, typeface"] --> CACHE{"Fitted before?"}
 *   CACHE -->|yes| ANSWER["Type size, lines,<br/>whether it fits"]
 *   CACHE -->|no| WIDTHS["Character widths,<br/>summed once"]
 *   WIDTHS --> HALVE["Halve the ladder:<br/>wrap at a size, count lines"]
 *   HALVE --> ANSWER
 * ```
 */
import { layoutText, type TextLine } from "./textLayout.ts";

/**
 * The type sizes a fitted text takes, smallest first: the sizes the reference whiteboard's sticky
 * offers.
 */
export const FIT_SIZES: readonly number[] = Object.freeze([
  10,
  12,
  14,
  18,
  24,
  32,
  36,
  48,
  64,
  80,
  96,
  120,
  144,
]);

/**
 * The smallest size on the ladder, the only one a word is broken inside at.
 */
export const SMALLEST_FIT_SIZE = 10;

/**
 * The width of one character, a code point, as a share of the type size it is set at, in its
 * regular weight or, for a title, bold. The size matters: a variable font with an optical size
 * axis (the kit's Bricolage Grotesque) draws wider letters at small sizes than at large ones, so
 * a width taken at one size is wrong at another (#613). A measure that answers something other
 * than a number above or at zero is read as the average character's width.
 */
export type CharacterWidth = (character: string, bold: boolean, size: number) => number;

/**
 * The room the lines have, in board units: the box inside its padding.
 */
export interface FitBox {
  readonly w: number;
  readonly h: number;
}

/**
 * How the text is set: its line height as a share of the type size, and where its bold title
 * ends (0 for none), in code units.
 */
export interface FitStyle {
  readonly leading: number;
  readonly titleEnd: number;
}

/**
 * A continuous range of type sizes a fit takes every whole size of, rather than the ladder: its
 * smallest and largest, each a whole number of at least 1.
 */
export interface FitRange {
  readonly smallest: number;
  readonly largest: number;
}

/**
 * The largest range a fit takes; a range past it, or not a range, reads as the ladder.
 */
const MOST_FIT_SIZE = 1_000;

/**
 * A range that reads: whole sizes from 1 to MOST_FIT_SIZE, the smallest no larger than the
 * largest; anything else is null, the ladder.
 */
function rangeOf(range: FitRange | undefined): FitRange | null {
  if (range === undefined || range === null || typeof range !== "object") return null;
  const { smallest, largest } = range;
  const whole = (size: unknown) =>
    typeof size === "number" && Number.isInteger(size) && size >= 1 && size <= MOST_FIT_SIZE;
  return whole(smallest) && whole(largest) && smallest <= largest ? range : null;
}

/**
 * A text fitted to its box: the type size, the height of a line, the lines that fit (all of them
 * when the text fits), and whether it fits, or is clipped at the smallest size.
 */
export interface TextFit {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly lines: readonly TextLine[];
  readonly fits: boolean;
}

/**
 * How much wider than the sum of its characters' widths a line is taken to be. The page shapes a
 * line whole, and its kerning can draw it wider than its characters measured one by one: "WWW"
 * in the kit's Bricolage Grotesque is 1.7% wider on the page (#694). Fitting with the slack keeps
 * the last letter of a word that only just fits from wrapping onto a line the box cannot show.
 */
export const FIT_SLACK = 1.02;

/**
 * The share of the type size an average character is wide, regular and bold, for a measure
 * that has no font or answers nonsense.
 */
const AVERAGE_WIDTH = 0.55;
const AVERAGE_BOLD_WIDTH = 0.6;

/**
 * A measure with no font: every character the average width, at every size.
 */
export function averageWidth(_character: string, bold: boolean, _size?: number): number {
  return bold ? AVERAGE_BOLD_WIDTH : AVERAGE_WIDTH;
}

/**
 * How many fits each measure keeps: past it the oldest goes, so a long session typing into many
 * stickies holds a bounded number of texts.
 */
export const FIT_CACHE_SIZE = 256;

/**
 * The fits made with each measure, by text, box, leading and title. Keyed by the measure, so a
 * measure made again once a font loads never answers from widths of the font before it.
 */
const FITS = new WeakMap<CharacterWidth, Map<string, TextFit>>();

/**
 * The widths of `text`'s code units at type size `size`, as shares of it, summed from its start:
 * entry `i` is the width of everything before code unit `i`. A character made of two code units
 * counts at its first.
 */
function summedWidths(
  text: string,
  style: FitStyle,
  measure: CharacterWidth,
  size: number,
): Float64Array {
  const sums = new Float64Array(text.length + 1);
  let total = 0;
  for (let index = 0; index < text.length; index++) {
    sums[index] = total;
    const code = text.charCodeAt(index);
    const pair = code >= 0xd800 && code <= 0xdbff && index + 1 < text.length;
    const character = pair ? text.slice(index, index + 2) : text.charAt(index);
    const bold = index < style.titleEnd;
    const width = measure(character, bold, size);
    total += Number.isFinite(width) && width >= 0
      ? width
      : bold
      ? AVERAGE_BOLD_WIDTH
      : AVERAGE_WIDTH;
    if (pair) sums[++index] = total;
  }
  sums[text.length] = total;
  return sums;
}

/**
 * The text laid out at `size` in `box`, its widths taken at that size: its lines up to the one
 * past the room, and whether they fit: no more lines than the room holds, and no word broken
 * unless `size` is the smallest.
 */
function layoutAt(
  text: string,
  box: FitBox,
  style: FitStyle,
  measure: CharacterWidth,
  size: number,
  smallest: number = SMALLEST_FIT_SIZE,
): TextFit {
  const sums = summedWidths(text, style, measure, size);
  const lineHeight = size * style.leading;
  const room = Math.floor((box.h + 1e-6) / lineHeight);
  const layout = layoutText(text, {
    fontSize: size,
    widthMode: "fixed",
    width: box.w,
    inset: NO_INSET,
    leading: style.leading,
    maxLines: Math.max(1, room + 1),
    measure: (_text, start, end) => ((sums[end] ?? 0) - (sums[start] ?? 0)) * size * FIT_SLACK,
  });
  const lines = layout?.lines ?? [];
  const tooLong = layout === null || (layout.broken && size > smallest) ||
    lines.some((line) => visibleWidth(text, line, sums) * size * FIT_SLACK > box.w + 1e-6);
  const fits = room >= 1 && lines.length <= room && !tooLong;
  return Object.freeze({
    fontSize: size,
    lineHeight,
    lines: Object.freeze(lines.slice(0, Math.max(0, room))),
    fits,
  });
}

/**
 * A line's width at type size 1 without the spaces it ends in, which never count against the
 * room.
 */
function visibleWidth(text: string, line: TextLine, sums: Float64Array): number {
  let end = line.end;
  while (end > line.start && text.charCodeAt(end - 1) === 32) end--;
  return (sums[end] ?? 0) - (sums[line.start] ?? 0);
}

/**
 * No room round the lines: the box handed in is already the room inside the padding.
 */
const NO_INSET = Object.freeze({ x: 0, y: 0 });

/**
 * Whether a box is one text can be laid out in: finite sides above zero.
 */
function usable(box: FitBox): boolean {
  return Number.isFinite(box.w) && box.w > 0 && Number.isFinite(box.h) && box.h > 0;
}

/**
 * The leadings a fit takes; anything outside them reads as 1.4.
 */
const LEADINGS = Object.freeze({ min: 0.5, max: 4 });

/**
 * A style with a leading in range, or 1.4, and a title end of 0 or more.
 */
function leadingOf(style: FitStyle): FitStyle {
  const leading = style.leading >= LEADINGS.min && style.leading <= LEADINGS.max
    ? style.leading
    : 1.4;
  const titleEnd = Number.isFinite(style.titleEnd) ? Math.max(0, style.titleEnd) : 0;
  return leading === style.leading && titleEnd === style.titleEnd ? style : { leading, titleEnd };
}

/**
 * Nothing laid out, for a box that is not a size: the smallest size, no lines, not fitting.
 */
function nothing(style: FitStyle, smallest: number = SMALLEST_FIT_SIZE): TextFit {
  return Object.freeze({
    fontSize: smallest,
    lineHeight: smallest * style.leading,
    lines: Object.freeze([]),
    fits: false,
  });
}

/**
 * The largest size on the ladder, or the largest whole size of `range`, at which `text` fits
 * `box`, found by halving, with its lines; the smallest size, said not to fit, when none does.
 * Fits made before with the same measure, text, box, style and range are answered from the cache,
 * so a sticky drawn again, or drawn by both the kit and Pixi, is fitted once.
 */
export function fitText(
  text: string,
  box: FitBox,
  style: FitStyle,
  measure: CharacterWidth = averageWidth,
  range?: FitRange,
): TextFit {
  const set = leadingOf(style);
  const sizes = rangeOf(range);
  if (!usable(box)) return nothing(set, sizes?.smallest);
  const span = sizes === null ? "" : `${sizes.smallest}-${sizes.largest}`;
  const key =
    `${box.w}\u0000${box.h}\u0000${set.leading}\u0000${set.titleEnd}\u0000${span}\u0000${text}`;
  const cache = FITS.get(measure) ?? new Map<string, TextFit>();
  FITS.set(measure, cache);
  const known = cache.get(key);
  if (known !== undefined) {
    // Used again: it moves to the newest end.
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const fitted = sizes === null
    ? fitFresh(text, box, set, measure)
    : fitInRange(text, box, set, measure, sizes);
  cache.set(key, fitted);
  if (cache.size > FIT_CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return fitted;
}

/**
 * The fit worked out: the largest size at the top of the ladder when it fits, otherwise the
 * ladder halved between a size that fits and one that does not.
 */
function fitFresh(
  text: string,
  box: FitBox,
  style: FitStyle,
  measure: CharacterWidth,
): TextFit {
  const sizes = FIT_SIZES;
  const at = (index: number) =>
    layoutAt(text, box, style, measure, sizes[index] ?? SMALLEST_FIT_SIZE);
  const largest = at(sizes.length - 1);
  if (largest.fits) return largest;
  const smallest = at(0);
  if (!smallest.fits) return smallest;
  let low = 0;
  let high = sizes.length - 1;
  let best = smallest;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    const tried = at(middle);
    if (tried.fits) {
      low = middle;
      best = tried;
    } else high = middle;
  }
  return best;
}

/**
 * The fit worked out over every whole size of `range`: its largest when it fits, otherwise the
 * range halved between a size that fits and one that does not, and its smallest, said not to fit,
 * when nothing does. A word is broken only at the range's smallest.
 */
function fitInRange(
  text: string,
  box: FitBox,
  style: FitStyle,
  measure: CharacterWidth,
  range: FitRange,
): TextFit {
  const at = (size: number) => layoutAt(text, box, style, measure, size, range.smallest);
  const largest = at(range.largest);
  if (largest.fits) return largest;
  const smallest = at(range.smallest);
  if (!smallest.fits) return smallest;
  let low = range.smallest;
  let high = range.largest;
  let best = smallest;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    const tried = at(middle);
    if (tried.fits) {
      low = middle;
      best = tried;
    } else high = middle;
  }
  return best;
}

/**
 * `text` laid out at a size its style sets, rather than fitted: its lines that fit `box`, and
 * whether they all do. A size that is not a number above zero is the smallest on the ladder.
 */
export function textAtSize(
  text: string,
  box: FitBox,
  style: FitStyle,
  size: number,
  measure: CharacterWidth = averageWidth,
): TextFit {
  const set = leadingOf(style);
  if (!usable(box)) return nothing(set);
  const fontSize = Number.isFinite(size) && size > 0 ? size : SMALLEST_FIT_SIZE;
  return layoutAt(text, box, set, measure, fontSize);
}
