/**
 * @module
 * How a discard writes a block's text back (ADR-0055, ADR-0121, ADR-0671): text cut into pieces a
 * command takes, the commands that turn a text and its formatting into another, what a change did to a
 * text, and the lines of one put back while what someone else did to their formatting stays. Split
 * from `discardCalls.ts`.
 *
 * A thread's rewording and somebody else's tick are two pieces of work in one text, so the words go
 * back and the tick stays. Lines are told apart by their words, never by their number alone, so a tick
 * never lands on another task; where that can't be told, the text is left as it is.
 *
 * ```mermaid
 * flowchart LR
 *   TARGET["The text before the thread"] --> MATCH{"Line by line,<br/>the same words?"}
 *   LEFT["As the thread left it"] --> MATCH
 *   NOW["As it is now"] --> MATCH
 *   MATCH -->|"formatting changed since the thread"| STAYS["Stays as it is now"]
 *   MATCH -->|"nothing changed since"| BACK["Goes back"]
 *   MATCH -->|"changed since, on a line with no match"| KEPT["The whole text is kept"]
 * ```
 */
import {
  joinMarks,
  lineAt,
  lineStarts,
  type RichTextRule,
  sameMarks,
  sliceFormat,
  type TextFormat,
} from "@notorious/model/blocks";
import {
  type CommandCall,
  INLINE_MARKS,
  type InlineMark,
  type LineFormat,
  MAX_OPERATION_TEXT,
  MAX_TEXT_MARKS,
  type TextMark,
} from "@notorious/protocol";
import { PLAIN } from "./formatTrack.ts";
import { type Splice, spliceBetween } from "./replayTracks.ts";
import { sameFields } from "./sameFields.ts";

/**
 * A block's text and how it is formatted (ADR-0121).
 */
export interface WrittenText {
  readonly text: string;
  readonly format: TextFormat;
}

/**
 * What a block of plain text takes of rich text.
 */
const NO_RICH_TEXT: RichTextRule = Object.freeze({ marks: [], lists: false });

/**
 * `text` cut into pieces a text command takes: each at most MAX_OPERATION_TEXT UTF-16 code
 * units, never splitting a surrogate pair. Empty text has no pieces.
 */
export function textPieces(text: string): string[] {
  const pieces: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + MAX_OPERATION_TEXT);
    if (splitsPair(text, end)) end--;
    pieces.push(text.slice(offset, end));
    offset = end;
  }
  return pieces;
}

/**
 * Whether place `at` of `text` lies inside a character made of two UTF-16 code units.
 */
function splitsPair(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

/**
 * The splice that turns `now` into `target` in whole characters. One emoji turned into another often
 * shares its first half with it, and the board refuses half a character.
 */
function wholeSplice(now: string, target: string): Splice<string> {
  const { at, remove, insert } = spliceBetween(now, target);
  const start = splitsPair(now, at) || splitsPair(target, at) ? at - 1 : at;
  const [end, targetEnd] = [at + remove, at + insert.length];
  const more = splitsPair(now, end) || splitsPair(target, targetEnd) ? 1 : 0;
  return {
    at: start,
    remove: end + more - start,
    insert: target.slice(start, targetEnd + more),
  };
}

/**
 * The commands that turn block `id`'s text from `now` into `target`: one delete of what
 * differs, then inserts of what should be there, positions in UTF-16 code units.
 */
export function textCalls(id: string, now: string, target: string): CommandCall[] {
  const splice = wholeSplice(now, target);
  const calls: CommandCall[] = [];
  if (splice.remove > 0) {
    calls.push({
      command: "board.text.delete",
      input: { id, at: splice.at, length: splice.remove },
    });
  }
  let at = splice.at;
  for (const text of textPieces(splice.insert)) {
    calls.push({ command: "board.text.insert", input: { id, at, text } });
    at += text.length;
  }
  return calls;
}

/**
 * The commands that insert `written` into block `id` from `start` on, a piece at a time. A piece of a
 * formatted text names its marks even when it has none, or it would go on in the bold before it.
 */
export function writtenInserts(
  id: string,
  { text, format }: WrittenText,
  start: number,
  formatted = format !== PLAIN,
): CommandCall[] {
  let at = start;
  return textPieces(text.slice(start)).map((piece) => {
    const place = at;
    at += piece.length;
    const carried = formatted
      ? { marks: [], ...sliceFormat(text, format, place, at, false) }
      : undefined;
    return { command: "board.text.insert", input: { id, at: place, text: piece, ...carried } };
  });
}

/**
 * The commands that turn block `id`'s text and formatting from `now` into `target`: for two plain
 * texts the smallest edit, and where either is formatted the whole text taken out and put back, so
 * that every mark and list line is the target's and none is left of what was there.
 */
export function writtenCalls(id: string, now: WrittenText, target: WrittenText): CommandCall[] {
  if (now.format === PLAIN && target.format === PLAIN) {
    return textCalls(id, now.text, target.text);
  }
  if (now.text === target.text && sameFields(now.format, target.format)) return [];
  const calls: CommandCall[] = [];
  if (now.text !== "") {
    calls.push({ command: "board.text.delete", input: { id, at: 0, length: now.text.length } });
  }
  calls.push(...writtenInserts(id, target, 0, true));
  // The first line has no line break before it to carry its list, so it is set on its own.
  const first = target.format.lines?.find((line) => line.line === 0);
  if (!sameFields(first, now.format.lines?.find((line) => line.line === 0))) {
    const list = first === undefined
      ? { list: null }
      : { list: first.list, indent: first.indent ?? 0 };
    calls.push({ command: "board.text.list", input: { id, from: 0, to: 0, ...list } });
  }
  return calls;
}

/**
 * One line of a text: its words, the marks over them and over its line break, counted from its start,
 * and the list item it is, null for a plain line.
 */
interface WrittenLine {
  readonly words: string;
  readonly marks: readonly TextMark[];
  readonly item: Omit<LineFormat, "line"> | null;
}

/**
 * A text cut into its lines.
 */
function linesOf({ text, format }: WrittenText): WrittenLine[] {
  const starts = lineStarts(text);
  const marks: TextMark[][] = starts.map(() => []);
  // Each mark is cut at the ends of the lines it lies over, so the work follows the marks.
  for (const mark of format.marks ?? []) {
    const last = lineAt(starts, mark.to - 1);
    for (let line = lineAt(starts, mark.from); line <= last; line++) {
      const start = starts[line] ?? 0;
      const end = starts[line + 1] ?? text.length;
      marks[line]?.push({
        ...mark,
        from: Math.max(mark.from, start) - start,
        to: Math.min(mark.to, end) - start,
      });
    }
  }
  const items = new Map(
    (format.lines ?? []).map(({ line, ...item }) => [line, item] as const),
  );
  return text.split("\n").map((words, line) => ({
    words,
    marks: marks[line] ?? [],
    item: items.get(line) ?? null,
  }));
}

/**
 * The text `lines` make up, with the formatting `rule` takes.
 */
function joinedLines(lines: readonly WrittenLine[], rule: RichTextRule): WrittenText {
  const marks: TextMark[] = [];
  const items: LineFormat[] = [];
  let start = 0;
  for (const [line, { words, marks: own, item }] of lines.entries()) {
    // The last line has no line break for a mark to lie over.
    const length = words.length + (line === lines.length - 1 ? 0 : 1);
    for (const mark of own) {
      const to = Math.min(mark.to, length);
      if (!rule.marks.includes(mark.mark) || mark.from >= to) continue;
      marks.push({ ...mark, from: start + mark.from, to: start + to });
    }
    if (item !== null && rule.lists) items.push({ line, ...item });
    start += length;
  }
  const joined = joinMarks(marks);
  const format = joined.length === 0 && items.length === 0 ? PLAIN : {
    ...(joined.length === 0 ? {} : { marks: joined }),
    ...(items.length === 0 ? {} : { lines: items }),
  };
  return { text: lines.map((line) => line.words).join("\n"), format };
}

/**
 * Whether two lines with the same words have the same `marks` over them. A line break is no word, and
 * a last line has none.
 */
function sameLook(left: WrittenLine, right: WrittenLine, marks: readonly InlineMark[]): boolean {
  if (left.marks.length === 0 && right.marks.length === 0) return true;
  const over = (line: WrittenLine) =>
    line.marks.filter((mark) => marks.includes(mark.mark))
      .map((mark) => ({ ...mark, to: Math.min(mark.to, line.words.length) }));
  return sameMarks(over(left), over(right));
}

/**
 * Whether a line became another list item, or none, as far as `rule` takes lists.
 */
function changedItem(from: WrittenLine, to: WrittenLine, rule: RichTextRule): boolean {
  return rule.lists && !sameFields(from.item, to.item);
}

/**
 * Finds the line of `now` that each line of `before` is, by its place there, or null for one that is
 * gone or reads otherwise. Lines with the same words from the start on, and from the end back, are the
 * same ones; between those only a line with the same words in the same place is, and only when no line
 * came or went.
 */
function sameLines(
  before: readonly WrittenLine[],
  now: readonly WrittenLine[],
): (at: number) => number | null {
  const shortest = Math.min(before.length, now.length);
  const alike = (at: number, place: number) => before[at]?.words === now[place]?.words;
  let start = 0;
  while (start < shortest && alike(start, start)) start++;
  let end = 0;
  while (end < shortest - start && alike(before.length - 1 - end, now.length - 1 - end)) end++;
  const moved = now.length - before.length;
  return (at) => {
    if (at < start) return at;
    if (at >= before.length - end) return at + moved;
    return moved === 0 && alike(at, at) ? at : null;
  };
}

/**
 * Whether some of what the thread did to the formatting of a line stays: it changed the line's list, or
 * one kind of mark over it, from what it was `before`, and the line `back` hasn't got that again.
 */
function staysChanged(before: WrittenLine, wrote: WrittenLine, back: WrittenLine): boolean {
  if (!sameFields(before.item, wrote.item) && !sameFields(before.item, back.item)) return true;
  return INLINE_MARKS.some((mark) =>
    !sameLook(before, wrote, [mark]) && !sameLook(before, back, [mark])
  );
}

/**
 * A text as it goes back, and whether some of what the thread did to its formatting stays, because
 * someone changed that since or the block's type doesn't take it any more.
 */
export interface WrittenBack {
  readonly written: WrittenText;
  readonly kept: boolean;
}

/**
 * The text `before` the thread's work, with what others did to its formatting since the thread left it
 * as `wrote`: a line's list and its marks are as they are `now` where they changed since, and as they
 * were `before` where they didn't, as far as `rule` takes them (nothing for a block of plain text).
 * Null when the words changed since, or when someone changed the formatting of a line that isn't there
 * before, or that reads otherwise there.
 */
export function writtenBack(
  before: WrittenText,
  wrote: WrittenText,
  now: WrittenText,
  rule: RichTextRule = NO_RICH_TEXT,
): WrittenBack | null {
  if (wrote.text !== now.text) return null;
  const [old, ours, held] = [linesOf(before), linesOf(wrote), linesOf(now)];
  const placeOf = sameLines(old, held);
  const lines: WrittenLine[] = [];
  const matched = new Set<number>();
  // Each line as it was, but for what changed on it since the thread wrote.
  for (const [at, line] of old.entries()) {
    const place = placeOf(at);
    const [left, theirs] = [ours[place ?? -1], held[place ?? -1]];
    if (place === null || left === undefined || theirs === undefined) {
      lines.push(line);
      continue;
    }
    matched.add(place);
    lines.push({
      words: line.words,
      item: changedItem(left, theirs, rule) ? theirs.item : line.item,
      marks: sameLook(left, theirs, rule.marks) ? line.marks : theirs.marks,
    });
  }
  const lost = held.some((theirs, place) => {
    const left = ours[place] ?? theirs;
    return !matched.has(place) &&
      (changedItem(left, theirs, rule) || !sameLook(left, theirs, rule.marks));
  });
  const written = joinedLines(lines, rule);
  if (lost || (written.format.marks?.length ?? 0) > MAX_TEXT_MARKS) return null;
  const back = linesOf(written);
  const kept = old.some((line, at) => {
    const [left, shown] = [ours[placeOf(at) ?? -1], back[at]];
    return left !== undefined && shown !== undefined && staysChanged(line, left, shown);
  });
  return { written, kept };
}
