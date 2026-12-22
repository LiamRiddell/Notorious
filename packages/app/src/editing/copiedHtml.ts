/**
 * @module
 * The HTML a copy from an editor writes beside its plain text (#204, ADR-0121), so another app,
 * or another field, keeps the formatting: each plain line a paragraph (an empty one holding a
 * line break), each list item an `li` in a `ul` or an `ol` nested by its level, and the marks as
 * `b`, `i`, `u`, `s` and `a`. Every character of the text is escaped, so text shaped like markup
 * stays text, and a link's address is read again by the link rule, so only a web or mail address
 * is ever written. Colors and highlights stay behind: another app could not read the board's
 * palette names.
 */
import { escapeMarkup } from "@notorious/common";
import type { LineFormat, ListStyle, TextMark } from "@notorious/model/blocks";
import { readLink } from "@notorious/protocol";

/**
 * The inline marks a copy writes, outermost first, with their tags.
 */
const TAGS: readonly (readonly ["bold" | "italic" | "underline" | "strike", string])[] = [
  ["bold", "b"],
  ["italic", "i"],
  ["underline", "u"],
  ["strike", "s"],
];

/**
 * One piece of a line with the marks over all of it.
 */
function pieceHtml(text: string, marks: readonly TextMark[]): string {
  let html = escapeMarkup(text);
  for (const [mark, tag] of [...TAGS].reverse()) {
    if (marks.some((each) => each.mark === mark)) html = `<${tag}>${html}</${tag}>`;
  }
  const link = marks.find((each) => each.mark === "link" && typeof each.value === "string");
  const read = typeof link?.value === "string" ? readLink(link.value) : null;
  return read !== null && read.ok ? `<a href="${escapeMarkup(read.url)}">${html}</a>` : html;
}

/**
 * The inline HTML of the characters `from` up to `to` of `text`, cut into pieces wherever a mark
 * starts or ends.
 */
function lineHtml(text: string, from: number, to: number, marks: readonly TextMark[]): string {
  const over = marks.filter((mark) => mark.from < to && mark.to > from);
  const cuts = new Set<number>([from, to]);
  for (const mark of over) {
    cuts.add(Math.max(from, mark.from));
    cuts.add(Math.min(to, mark.to));
  }
  const points = [...cuts].sort((left, right) => left - right);
  let html = "";
  for (let index = 0; index + 1 < points.length; index++) {
    const start = points[index] ?? from;
    const end = points[index + 1] ?? to;
    const covering = over.filter((mark) => mark.from <= start && mark.to >= end);
    html += pieceHtml(text.slice(start, end), covering);
  }
  return html;
}

/**
 * The lists open while lines are written, innermost last.
 */
type OpenLists = ListStyle[];

/**
 * The tag that opens or closes a list of `list` items.
 */
function listTag(list: ListStyle): string {
  return list === "ordered" ? "ol" : "ul";
}

/**
 * The tags that close lists until `depth` stay open.
 */
function closeTo(open: OpenLists, depth: number): string {
  let html = "";
  while (open.length > depth) html += `</${listTag(open.pop() ?? "bullet")}>`;
  return html;
}

/**
 * The tags that make the open lists right for an item of `list` at `indent`: deeper lists closed,
 * the one at its level changed when it is another kind, and lists opened down to it.
 */
function openTo(open: OpenLists, list: ListStyle, indent: number): string {
  let html = closeTo(open, indent + 1);
  if (open.length === indent + 1 && open[indent] !== list) html += closeTo(open, indent);
  while (open.length < indent + 1) {
    open.push(list);
    html += `<${listTag(list)}>`;
  }
  return html;
}

/**
 * The marks over each line of a text whose lines start at `starts`, read in one pass, so a copy
 * of many lines and many marks costs their sum rather than their product.
 */
function marksByLine(starts: readonly number[], marks: readonly TextMark[]): TextMark[][] {
  const byLine: TextMark[][] = starts.map(() => []);
  for (const mark of marks) {
    // The last line starting at or before the mark's start, found by halving.
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= mark.from) low = middle;
      else high = middle - 1;
    }
    for (let line = low; line < starts.length && (starts[line] ?? 0) < mark.to; line++) {
      byLine[line]?.push(mark);
    }
  }
  return byLine;
}

/**
 * The HTML of copied `text`, with its `marks` counted from its start and the list formats of its
 * `lines`, line 0 its first.
 */
export function copiedHtml(
  text: string,
  marks: readonly TextMark[],
  lines: readonly LineFormat[],
): string {
  const formats = new Map(lines.map((format) => [format.line, format]));
  const parts = text.split("\n");
  const starts: number[] = [];
  let start = 0;
  for (const part of parts) {
    starts.push(start);
    start += part.length + 1;
  }
  const byLine = marksByLine(starts, marks);
  const open: OpenLists = [];
  let html = "";
  parts.forEach((line, index) => {
    const from = starts[index] ?? 0;
    const inner = lineHtml(text, from, from + line.length, byLine[index] ?? []);
    const format = formats.get(index);
    if (format === undefined) {
      html += `${closeTo(open, 0)}<p>${inner === "" ? "<br>" : inner}</p>`;
    } else {
      html += `${openTo(open, format.list, format.indent ?? 0)}<li>${inner}</li>`;
    }
  });
  return html + closeTo(open, 0);
}
