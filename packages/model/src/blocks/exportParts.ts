/**
 * @module
 * The pieces a kind's exports are made of: a card's Markdown (its title as a heading, then its
 * text with each worked-out line's result after an arrow) and its reading back. A kind's
 * definition writes itself with these (definition.ts, `BlockFormats`); the board's export
 * (export.ts) joins what the kinds write into files.
 */
import {
  type BlockStyle,
  type InlineMark,
  isHexColor,
  type LineFormat,
  TEXT_LINES,
  TEXT_MARKS,
  type TextMark,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { BOARD_COLOR_LIGHT, isBoardColor } from "../palette.ts";
import type { Block } from "./block.ts";
import type { CanvasStyle } from "./definition.ts";
import { defaultsOf, readStyle, resolveStyle, type StyledKind } from "./style.ts";
import {
  checkLines,
  checkMarks,
  lineStarts,
  type RichTextRule,
  type TextFormat,
} from "./textMarks.ts";
import { markdownListStart } from "./textLines.ts";

/**
 * One line's Solve result, as the export reads it.
 */
export interface ExportLineResult {
  readonly line: number;
  readonly text: string;
  readonly error: boolean;
}

/**
 * A card's Markdown file before it is named: the title it is named by, and its text.
 */
export interface MarkdownFile {
  readonly title: string;
  readonly text: string;
}

/**
 * A note's or sticky's text with each worked-out line's result after an arrow.
 */
export function textWithResults(text: string, results: readonly ExportLineResult[]): string {
  const byLine = new Map(
    results.filter((result) => !result.error).map((result) => [
      result.line,
      result.text,
    ]),
  );
  return text.split(/\r?\n/).map((line, index) => {
    const result = byLine.get(index);
    return result === undefined || line.trim() === "" ? line : `${line} → ${result}`;
  }).join("\n");
}

/**
 * A block's rotation as a CSV cell and its Markdown write it (ADR-0104): degrees to two places,
 * `0` when it is not turned.
 */
export function rotationText(block: Block): string {
  return String(Math.round((block.rotation ?? 0) * 100) / 100);
}

/**
 * A block's flips as a CSV cell writes them (ADR-0218): `horizontal`, `vertical` or `both`, and
 * empty when it is not flipped.
 */
export function flipText(block: Pick<Block, "flipX" | "flipY">): string {
  const x = block.flipX === true;
  const y = block.flipY === true;
  return x && y ? "both" : x ? "horizontal" : y ? "vertical" : "";
}

/**
 * What a turned block adds to its Markdown (ADR-0104): `turned 30°`, or nothing when it is not
 * turned.
 */
export function turnedWords(block: Block): string {
  const degrees = rotationText(block);
  return degrees === "0" ? "" : `turned ${degrees}°`;
}

/**
 * A title as Markdown: a link to `href` when the block links somewhere (#226, ADR-0119), its
 * label escaped so a title like `](javascript:x)` stays a title and the address with what would
 * end the link early percent encoded; the title as it is otherwise. An untitled linked block is
 * labeled by its address.
 */
export function linkedTitle(title: string, href: string | undefined): string {
  if (href === undefined) return title;
  const label = (title === "" ? href : title).replace(/[\\[\]<>*_`]/g, (char) => `\\${char}`);
  const destination = href.replace(
    /[()<> ]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `[${label}](${destination})`;
}

/**
 * A title read back from Markdown: the label of a linked title (`linkedTitle`), unescaped, or the
 * text as it is.
 */
export function unlinkedTitle(markdown: string): string {
  const match = /^\[((?:\\.|[^\\\]])*)\]\([^()\s]*\)$/.exec(markdown);
  return match === null ? markdown : (match[1] ?? "").replace(/\\(.)/g, "$1");
}

/**
 * What a card's Markdown is made from: its title, its text with its marks and lines, and the link
 * it carries; a block, or a block as the board draws it (Copy as Markdown, #1840).
 */
export interface CardText extends TextFormat {
  readonly title: string;
  readonly text: string;
  readonly href?: string | undefined;
}

/**
 * A card's Markdown: its title as a heading, linked when the card links somewhere, then its text
 * with its marks and results.
 */
export function cardMarkdown(block: CardText, results: readonly ExportLineResult[]): string {
  const heading = linkedTitle(block.title.trim(), block.href);
  const title = heading === "" ? "" : `# ${heading}\n\n`;
  // Blank lines before the text go after the results are placed, so each result keeps its line.
  const body = textWithResults(markdownText(block.text, block), results)
    .replace(/^(?:[ \t]*\r?\n)+/, "");
  return `${title}${body}\n`;
}

/**
 * The marks Markdown writes, outermost first, with what opens and what closes each: a link wraps
 * the rest, so `[**a**](url)` reads as one link. Color has no Markdown and is left out.
 */
const MARKDOWN_MARKS: readonly {
  readonly mark: InlineMark;
  readonly open: (value: string | undefined) => string;
  readonly close: (value: string | undefined) => string;
}[] = Object.freeze([
  { mark: "link", open: () => "[", close: (value) => `](${markdownAddress(value ?? "")})` },
  { mark: "bold", open: () => "**", close: () => "**" },
  { mark: "italic", open: () => "*", close: () => "*" },
  { mark: "strike", open: () => "~~", close: () => "~~" },
  { mark: "underline", open: () => "<u>", close: () => "</u>" },
  // Highlight is the standard HTML `<mark>`, which Markdown readers draw, in place of `==`, which
  // few do (#1743); with Keep colors it carries its color, a text color a `<span>`.
  {
    mark: "highlight",
    open: (value) => keptTag("mark", "background-color", value),
    close: () => "</mark>",
  },
  {
    mark: "color",
    open: (value) => keptTag("span", "color", value, false),
    close: (value) => keptClose(value),
  },
]);

/**
 * Whether the export in progress keeps colors (the option "Keep colors", #1743): off unless
 * `withKeptColors` is running.
 */
let keepsColors = false;

/**
 * Runs `write` with Keep colors on, so the Markdown it makes carries a text color as a
 * `<span style="color: ...">` and a highlight's color on its `<mark>`; the option is off again
 * afterwards, however `write` ends.
 */
export function withKeptColors<T>(write: () => T): T {
  const before = keepsColors;
  keepsColors = true;
  try {
    return write();
  } finally {
    keepsColors = before;
  }
}

/**
 * The opening tag of a mark: `<tag>` bare, or with `style` set to the mark's color as a file
 * outside Notorious reads it when colors are kept and the mark has one. A color mark with no color
 * to keep writes nothing, and `always` says whether the tag is written without a color.
 */
function keptTag(tag: string, style: string, value: string | undefined, always = true): string {
  const color = keepsColors ? exportedColor(value) : undefined;
  if (color !== undefined) return `<${tag} style="${style}: ${color}">`;
  return always ? `<${tag}>` : "";
}

/**
 * What closes a color mark: its `</span>` when the color was kept, nothing when it was not.
 */
function keptClose(value: string | undefined): string {
  return keepsColors && exportedColor(value) !== undefined ? "</span>" : "";
}

/**
 * A link's address as a Markdown link holds it: brackets that would end it early written as
 * their percent codes, which every browser reads as the same address.
 */
function markdownAddress(url: string): string {
  return url.replaceAll("(", "%28").replaceAll(")", "%29").replaceAll(" ", "%20");
}

/**
 * One run of a mark inside one line, counted from the line's start.
 */
interface LineRun {
  readonly mark: InlineMark;
  readonly from: number;
  readonly to: number;
  readonly value?: string;
}

/**
 * A run of a line with the spaces at its ends left out, when `trim` says so.
 */
function trimmedRun(
  line: string,
  start: number,
  end: number,
  trim: boolean,
): { from: number; to: number } {
  let from = start;
  let to = end;
  if (!trim) return { from, to };
  while (from < to && /\s/.test(line[from] ?? "")) from++;
  while (to > from && /\s/.test(line[to - 1] ?? "")) to--;
  return { from, to };
}

/**
 * The runs of `marks` inside the line from `start` of length `length`, counted from the line's
 * start, in Markdown's order. An emphasis run gives up the spaces at its ends, which Markdown would
 * not read as emphasis (`**bold **`); a link keeps them.
 */
function runsInLine(line: string, start: number, marks: readonly TextMark[]): LineRun[] {
  return MARKDOWN_MARKS.flatMap(({ mark }) =>
    marks.flatMap((each): LineRun[] => {
      if (each.mark !== mark) return [];
      const { from, to } = trimmedRun(
        line,
        Math.max(each.from - start, 0),
        Math.min(each.to - start, line.length),
        mark !== "link",
      );
      if (from >= to) return [];
      return [{ mark, from, to, ...(each.value === undefined ? {} : { value: each.value }) }];
    })
  );
}

/**
 * One line with its marks written as Markdown: at each place where the marks change, every mark
 * opened after one that ends is closed with it and opened again, so they always nest.
 */
function markedLine(line: string, start: number, marks: readonly TextMark[]): string {
  const runs = runsInLine(line, start, marks);
  if (runs.length === 0) return line;
  const cuts = [...new Set([0, line.length, ...runs.flatMap((run) => [run.from, run.to])])]
    .sort((left, right) => left - right);
  const open: LineRun[] = [];
  let out = "";
  for (const [index, at] of cuts.entries()) {
    const next = cuts[index + 1];
    const active = next === undefined ? [] : runs.filter((run) => run.from <= at && run.to >= next);
    // Close from the top down to the lowest open run that is over.
    const lowest = open.findIndex((run) => !active.includes(run));
    if (lowest !== -1) {
      for (const run of open.splice(lowest).reverse()) out += closeOf(run);
    }
    // The run that lasts longest opens first, outside the rest, so fewer close and open again.
    const opening = active.filter((run) => !open.includes(run))
      .sort((left, right) => right.to - left.to);
    for (const run of opening) {
      open.push(run);
      out += MARKDOWN_MARKS.find((each) => each.mark === run.mark)?.open(run.value) ?? "";
    }
    if (next !== undefined) out += line.slice(at, next);
  }
  return out;
}

/**
 * What closes a run in Markdown.
 */
function closeOf(run: LineRun): string {
  return MARKDOWN_MARKS.find((each) => each.mark === run.mark)?.close(run.value) ?? "";
}

/**
 * What a list item starts with: three spaces for each level of indent, then `- ` or its number.
 * Numbered items count up at their level; a shallower item or a plain line starts the count again.
 */
function listPrefix(format: LineFormat | undefined, counts: number[]): string {
  if (format === undefined) {
    counts.length = 0;
    return "";
  }
  const level = format.indent ?? 0;
  counts.length = level + 1;
  const count = format.list === "ordered" ? (counts[level] ?? 0) + 1 : 0;
  counts[level] = count;
  return `${"   ".repeat(level)}${markdownListStart(format.list, count)}`;
}

/**
 * What a JSON Canvas node carries of a block's rich text (ADR-0121) beside the Markdown in its
 * `text`, which any tool reads: under `notorious`, the plain text with its marks and lines, which
 * an import reads back exactly while the Markdown still reads as written. `style` unchanged for a
 * text with neither.
 */
export function canvasRichText(block: Block, style: CanvasStyle): CanvasStyle {
  if (block.marks === undefined && block.lines === undefined) return style;
  const notorious = style.notorious ?? { kind: block.kind, style: block.style };
  return {
    ...style,
    notorious: {
      ...notorious,
      text: block.text,
      ...(block.marks === undefined ? {} : { marks: block.marks.map((mark) => ({ ...mark })) }),
      ...(block.lines === undefined ? {} : { lines: block.lines.map((line) => ({ ...line })) }),
    },
  };
}

/**
 * Markdown as compared to see whether a node's text still reads as written: blank lines at its
 * start and spaces at its end do not count, since a card's Markdown drops them.
 */
function comparable(markdown: string): string {
  return markdown.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

/**
 * The plain text and format a JSON Canvas node carries under `notorious` for a kind of `rule`
 * (ADR-0121), when they are well formed, fit the text and the kind, and still read as `body`, the
 * Markdown the node holds; null otherwise, and the Markdown is read as the text, as any tool's is.
 * So a node edited outside Notorious keeps the edit.
 */
export function richTextFromCanvas(
  part: { readonly text?: unknown; readonly marks?: unknown; readonly lines?: unknown } | undefined,
  rule: RichTextRule | undefined,
  body: string,
): { readonly text: string; readonly marks?: TextMark[]; readonly lines?: LineFormat[] } | null {
  if (rule === undefined || part === undefined || typeof part.text !== "string") return null;
  const text = part.text;
  if (!text.isWellFormed()) return null;
  const readMarks = check(TEXT_MARKS, part.marks ?? []);
  const readLines = check(TEXT_LINES, part.lines ?? []);
  if (!readMarks.ok || !readLines.ok) return null;
  const marks = checkMarks(readMarks.value, text, rule);
  const lines = checkLines(readLines.value, text, rule, true);
  if (!marks.ok || !lines.ok) return null;
  const format = { marks: marks.value, lines: lines.value };
  if (comparable(markdownText(text, format)) !== comparable(body)) return null;
  return {
    text,
    ...(marks.value.length === 0 ? {} : { marks: marks.value }),
    ...(lines.value.length === 0 ? {} : { lines: lines.value }),
  };
}

/**
 * A card read from a JSON Canvas node with its rich text put back when the node carries it
 * (`richTextFromCanvas`); the card as read otherwise.
 */
export function withCanvasRichText<Card extends { readonly text: string }>(
  card: Card,
  node: CanvasStyle,
  rule: RichTextRule | undefined,
): Card | (Card & { readonly marks?: TextMark[]; readonly lines?: LineFormat[] }) {
  const rich = richTextFromCanvas(node.notorious, rule, card.text);
  return rich === null ? card : { ...card, ...rich };
}

/**
 * A text as Markdown with its marks and list format (ADR-0121): `**bold**`, `*italic*`,
 * `<u>underline</u>`, `~~strike~~`, `<mark>highlight</mark>` and `[text](address)`, and `- ` or `1. ` in
 * front of a list item. Color has no Markdown and is left out unless Keep colors is on (`withKeptColors`). A text with neither is answered as
 * it is, so every export of a board without rich text reads exactly as before.
 */
export function markdownText(text: string, format: TextFormat): string {
  const marks = format.marks ?? [];
  const lines = format.lines ?? [];
  if (marks.length === 0 && lines.length === 0) return text;
  const starts = lineStarts(text);
  const byLine = new Map(lines.map((line) => [line.line, line]));
  const counts: number[] = [];
  return text.split("\n").map((line, index) => {
    const start = starts[index] ?? 0;
    return listPrefix(byLine.get(index), counts) + markedLine(line, start, marks);
  }).join("\n");
}

/**
 * A card's title and text read back from its Markdown: a first line `# Title` followed by a
 * blank line is the title, the rest the text. Results written after an arrow stay in the text,
 * since a line of prose may hold an arrow too.
 */
export function cardFromMarkdown(markdown: string): { title: string; text: string } {
  const match = /^# ([^\r\n]*)\r?\n\r?\n/.exec(markdown);
  if (match === null) return { title: "", text: markdown.replace(/\r?\n$/, "") };
  return {
    title: unlinkedTitle((match[1] ?? "").trim()),
    text: markdown.slice(match[0].length).replace(/\r?\n$/, ""),
  };
}

/**
 * A color as a file outside Notorious reads it, which has no theme: a palette name as its light
 * value, a custom color as it is, and `none` or `auto` as no color at all.
 */
export function exportedColor(color: string | undefined): string | undefined {
  if (color === undefined) return undefined;
  if (isBoardColor(color)) return BOARD_COLOR_LIGHT[color];
  return isHexColor(color) ? color : undefined;
}

/**
 * A block as every export writes it (#218): its style read through its kind, so a field the kind
 * does not take, or a value out of range, is written as the kind's default, never as it was
 * stored; and a fill that is the kind's default left out, so it writes no color of its own.
 */
export function exportedBlock(block: Block, kind: StyledKind): Block {
  const read = readStyle(kind, block.style);
  const { fill, ...rest } = read;
  const style = fill !== undefined && fill === defaultsOf(kind).fill ? rest : read;
  return style === block.style ? block : { ...block, style };
}

/**
 * The style columns of a CSV row (#218), after its place: each field the kind takes, its own value
 * or the kind's default, a color as a file outside Notorious reads it; empty for a field the kind
 * does not take, and for a color that follows the theme.
 */
export const CSV_STYLE_COLUMNS = [
  "fill",
  "fill_opacity",
  "border",
  "border_style",
  "border_width",
  "text_color",
  "font",
  "font_size",
] as const;

/**
 * A block's style cells, one for each of `CSV_STYLE_COLUMNS`, read through its kind.
 */
export function csvStyleCells(block: Block, kind: StyledKind): string[] {
  const style = resolveStyle(kind, readStyle(kind, block.style));
  const number = (value: number | string | undefined) => value === undefined ? "" : String(value);
  return [
    exportedColor(style.fill) ?? "",
    number(style.fillOpacity),
    exportedColor(style.border) ?? "",
    style.borderStyle ?? "",
    number(style.borderWidth),
    exportedColor(style.textColor) ?? "",
    style.fontFamily ?? "",
    number(style.fontSize),
  ];
}

/**
 * What a JSON Canvas node carries of a block's style: `color`, the fill as another tool draws it
 * (`#rrggbb`, which JSON Canvas takes beside its six presets), and the style itself under
 * `notorious`, so a board exported and imported again keeps each name and field exactly. A block
 * with no style carries neither, so files written before styles are unchanged. `keep` is the
 * color the kind writes when its fill is its default (a sticky's preset yellow, "3").
 */
export function canvasStyle(block: Block, keep?: string): CanvasStyle {
  if (Object.keys(block.style).length === 0) return keep === undefined ? {} : { color: keep };
  const color = block.style.fill === undefined ? keep : exportedColor(block.style.fill);
  return {
    ...(color === undefined ? {} : { color }),
    notorious: { kind: block.kind, style: block.style },
  };
}

/**
 * A block's style as Markdown front matter, one field a line, before the card's own text, and
 * `locked: true` after it for a block locked in place (#132); nothing for a block with neither. A
 * text value is written as a JSON string, which YAML reads as the same text (a hex code's `#`
 * would otherwise start a comment).
 */
export function styleFrontMatter(style: BlockStyle, locked = false): string {
  const fields = Object.entries(style).filter(([, value]) => value !== undefined);
  const lines = fields.map(([field, value]) =>
    `${field}: ${typeof value === "number" ? String(value) : JSON.stringify(value)}`
  );
  if (locked) lines.push(LOCKED_FRONT_MATTER);
  if (lines.length === 0) return "";
  return `---\n${lines.join("\n")}\n---\n\n`;
}

/**
 * The front matter line of a card exported locked in place (#132).
 */
export const LOCKED_FRONT_MATTER = "locked: true";

/**
 * The longest frame path a card's front matter keeps, in characters.
 */
const MAX_FRAME_FRONT_MATTER = 200;

/**
 * `markdown`, the file of `block`, with the frames the block sits in written as a `frame` front
 * matter line (a JSON string, which YAML reads as the same text), after the block's own style
 * fields; `frames` is outermost first and joined with " / ". Nothing is added for a block in no
 * named frame. Read back, the line is understood and left out (`styleFromFrontMatter`).
 */
export function frameFrontMatter(
  markdown: string,
  block: Block,
  frames: readonly string[],
): string {
  if (frames.length === 0) return markdown;
  const path = [...frames.join(" / ")].slice(0, MAX_FRAME_FRONT_MATTER).join("").toWellFormed();
  const line = `${FRAME_FRONT_MATTER}${JSON.stringify(path)}`;
  // Only the front matter the block's style and lock made takes the line: words of the card's own
  // that look like front matter are left as they were typed.
  const own = styleFrontMatter(block.style, block.locked);
  const end = "---\n\n";
  if (own === "" || !markdown.startsWith(own)) return `---\n${line}\n${end}${markdown}`;
  return `${own.slice(0, -end.length)}${line}\n${end}${markdown.slice(own.length)}`;
}

/**
 * The start of the front matter line that names the frame a card sat in.
 */
export const FRAME_FRONT_MATTER = "frame: ";

/**
 * A card's Markdown file: its style and its lock as front matter, when it has either, then its
 * Markdown.
 */
export function cardFile(block: Block, results: readonly ExportLineResult[]): MarkdownFile {
  return {
    title: block.title,
    text: `${styleFrontMatter(block.style, block.locked)}${cardMarkdown(block, results)}`,
  };
}

/**
 * The kind a JSON Canvas node is, read from what Notorious wrote under `notorious`, or from what
 * any tool writes (`plain`) when it has no such part.
 */
export function canvasKind(node: CanvasStyle, plain: string | undefined): string | undefined {
  return node.notorious === undefined ? plain : node.notorious.kind;
}

/**
 * The style a JSON Canvas node carries for a block of `kind`, read through the kind's
 * declarations, so a field the kind does not take is dropped; none when it carries none.
 */
export function canvasNodeStyle(node: CanvasStyle, kind: StyledKind): { style?: BlockStyle } {
  const style = readStyle(kind, node.notorious?.style);
  return Object.keys(style).length === 0 ? {} : { style };
}
