/**
 * @module
 * A block's rich text as the canvas draws it (#170, ADR-0121): the middle level of detail and an
 * image of the board cut each line into runs of the same marks, each drawn in its weight and
 * slant, its color and highlight, with a line under a link or an underlined run and through a
 * struck one; a text block's list lines are indented by their level, the first line of each item
 * after its bullet or number. The kit card draws the same in the DOM. A block with no marks and no
 * lists is drawn exactly as before, one piece of text a line. Highlighted text with no color of
 * its own takes the ink that reads on its highlight (#211), as the card draws it.
 */
import {
  highlightInk,
  lineAt,
  lineStarts,
  type ListItem,
  listItems,
  listMarker,
  type TextMark,
} from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * One run of a line, all of it under the same marks.
 */
export interface TextRun {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /**
   * A line under it: an underlined run or a link.
   */
  readonly underline: boolean;
  readonly strike: boolean;
  /**
   * Its ink as 0xRRGGBB, or null for the text's own.
   */
  readonly color: number | null;
  /**
   * The fill behind it as 0xRRGGBB, or null for none.
   */
  readonly highlight: number | null;
}

/**
 * What a block's text holds beyond its characters: its marks, each line's list item (null for a
 * plain line) and where each line starts.
 */
export interface RichLines {
  readonly marks: readonly TextMark[];
  readonly items: readonly (ListItem | null)[];
  readonly starts: readonly number[];
}

/**
 * How far one list level indents its lines, in the text's own size, as the card and editor do.
 */
export const LIST_LEVEL_EM = 1.5;

/**
 * A block's marks and list lines, or undefined for a block with neither, which is drawn as it
 * always was.
 */
export function richLinesOf(block: SceneBlock): RichLines | undefined {
  const marks = block.marks ?? [];
  const lines = block.lines ?? [];
  if (marks.length === 0 && lines.length === 0) return undefined;
  const starts = lineStarts(block.text);
  return { marks, items: lines.length === 0 ? [] : listItems(lines, starts.length), starts };
}

/**
 * A color mark's value as 0xRRGGBB: a board palette color's fill in the theme, or a `#rrggbb`
 * code; null for anything else.
 */
export function markColor(value: unknown, theme: SceneTheme): number | null {
  if (typeof value !== "string") return null;
  const named = theme.palette.get(value)?.fill;
  if (named !== undefined) return named;
  return /^#[0-9a-f]{6}$/i.test(value) ? Number.parseInt(value.slice(1), 16) : null;
}

/**
 * The ink highlighted text with no color of its own is drawn in (#211), as 0xRRGGBB: on a
 * highlight color the ink the theme draws on a white card, on another palette color that color's
 * own ink, on a custom color black or white, so it reads 4.5:1 or better whatever the block's own
 * ink; null for a value that is no color.
 */
export function highlightInkColor(value: unknown, theme: SceneTheme): number | null {
  const ink = highlightInk(value);
  if (ink === null) return null;
  if ("custom" in ink) return Number.parseInt(ink.custom.slice(1), 16);
  return theme.palette.get(ink.palette)?.ink ?? null;
}

/**
 * One run from the marks over it: a highlighted run with no color of its own takes the ink that
 * reads on its highlight.
 */
function runOf(text: string, over: readonly TextMark[], theme: SceneTheme): TextRun {
  const has = (mark: TextMark["mark"]) => over.some((each) => each.mark === mark);
  const value = (mark: TextMark["mark"]) => over.find((each) => each.mark === mark)?.value;
  const highlight = markColor(value("highlight"), theme);
  const color = markColor(value("color"), theme) ??
    (highlight === null ? null : highlightInkColor(value("highlight"), theme));
  return {
    text,
    bold: has("bold"),
    italic: has("italic"),
    underline: has("underline") || has("link"),
    strike: has("strike"),
    color,
    highlight,
  };
}

/**
 * A line's text cut into runs of the same marks: `text` starts at `from` in the block's text.
 */
export function lineRuns(
  text: string,
  from: number,
  marks: readonly TextMark[],
  theme: SceneTheme,
): TextRun[] {
  const end = from + text.length;
  const inside = marks.filter((mark) => mark.from < end && mark.to > from);
  if (inside.length === 0) return [runOf(text, [], theme)];
  const clamp = (at: number) => Math.min(text.length, Math.max(0, at - from));
  const cuts = [
    ...new Set([0, text.length, ...inside.flatMap((mark) => [clamp(mark.from), clamp(mark.to)])]),
  ].sort((left, right) => left - right);
  return cuts.slice(0, -1).flatMap((at, index) => {
    const stop = cuts[index + 1] ?? text.length;
    if (stop <= at) return [];
    const over = inside.filter((mark) => mark.from - from <= at && mark.to - from >= stop);
    return [runOf(text.slice(at, stop), over, theme)];
  });
}

/**
 * The list item a drawn line belongs to, and whether it is the item's first line (which draws
 * the marker), for a line starting at `from` in the block's text; null for a plain line.
 */
export function itemOfLine(
  rich: RichLines,
  from: number,
): { readonly item: ListItem; readonly first: boolean; readonly marker: string } | null {
  if (rich.items.length === 0) return null;
  const line = lineAt(rich.starts, from);
  const item = rich.items[line] ?? null;
  if (item === null) return null;
  return { item, first: rich.starts[line] === from, marker: listMarker(item) };
}

/**
 * Where each run starts across, given each one's width: from `start`, side by side; the line's
 * total width too, which places the line by its alignment.
 */
export function runOffsets(
  widths: readonly number[],
): { readonly offsets: number[]; readonly width: number } {
  const offsets: number[] = [];
  let width = 0;
  for (const each of widths) {
    offsets.push(width);
    width += Number.isFinite(each) && each > 0 ? each : 0;
  }
  return { offsets, width };
}

/**
 * Where a line `width` wide starts across, placed at `x` by its alignment: its left end, its
 * middle or its right end.
 */
export function lineStart(align: "left" | "center" | "right", x: number, width: number): number {
  if (align === "center") return x - width / 2;
  return align === "right" ? x - width : x;
}

/**
 * The most marks a line drawn run by run reaches into: a line under more (only hostile marks make
 * one) is drawn as one piece of text, so it never costs more than a frame's Text objects.
 */
export const MAX_DRAWN_MARKS = 24;

/**
 * Whether a drawn line, `length` characters from `from`, is drawn rich: a mark reaches into it or
 * it is a list line, and no more than MAX_DRAWN_MARKS marks do. Any other line is drawn as one
 * piece of text, as before.
 */
export function drawsRich(
  rich: RichLines | undefined,
  from: number | undefined,
  length: number,
): boolean {
  if (rich === undefined || from === undefined) return false;
  const end = from + length;
  let reaching = 0;
  for (const mark of rich.marks) {
    if (mark.from < end && mark.to > from && ++reaching > MAX_DRAWN_MARKS) return false;
  }
  return reaching > 0 || itemOfLine(rich, from) !== null;
}
