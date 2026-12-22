/**
 * @module
 * Rich text on the CRDT (#170, ADR-0121). A block's body stays one `LoroText`, and its marks are
 * Loro's own marks over it: `bold`, `italic`, `underline` and `strike` hold true, `link` its
 * address, `color` and `highlight` a color. Two writers marking overlapping runs at once keep both,
 * and a run someone deletes takes its marks with it, so replicas always agree. A line's list
 * format is two marks, `list` and `indent`, over the line break that starts the line; the first
 * line has none, so its format is the block's own keys `firstList` and `firstIndent`. A text with
 * no marks reads exactly as the plain text it was before marks existed, so a board needs no
 * rewrite to hold them.
 *
 * Every document the board edits is told how each mark grows (`configureTextStyles`): bold,
 * italic, underline, color and highlight take in text typed at their end, strikethrough, a link
 * and a line's format never do. How a mark grows travels with it, so a replica that reads it
 * grows it the same.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["LoroText: hello world"] -->|"mark 6 to 11"| BOLD["bold: true"]
 *   TEXT -->|"line break before a line"| LIST["list: bullet, indent: 1"]
 *   MAP["block map"] -->|"the first line"| FIRST["firstList, firstIndent"]
 * ```
 */
import { type Delta, LoroMap, LoroText } from "loro-crdt";
import { type CrdtDocument, loroOf } from "./crdt.ts";
import {
  EXPANDING_MARKS,
  INLINE_MARKS,
  type InlineMark,
  type LineFormat,
  type ListStyle,
  MAX_INDENT,
  MAX_TEXT_MARKS,
  type TextMark,
} from "@notorious/protocol";
import {
  compareMarks,
  isListStyle,
  lineAt,
  lineStarts,
  type MarkValue,
  type RichTextRule,
  storedMarkValue,
  type TextFormat,
} from "./blocks/textMarks.ts";

/**
 * The block key holding its first line's list.
 */
export const FIRST_LIST_KEY = "firstList";

/**
 * The block key holding its first line's indent.
 */
export const FIRST_INDENT_KEY = "firstIndent";

/**
 * The block key set to true once its text has held a mark or a list, and never taken away. A block
 * without it reads as plain text without asking the CRDT for its marks, which keeps reading a large
 * board of plain cards as cheap as it was before marks.
 */
export const RICH_KEY = "richText";

/**
 * Whether a block's text may hold marks or lists: it has been marked once.
 */
export function mayHoldMarks(block: LoroMap): boolean {
  return block.get(RICH_KEY) === true;
}

/**
 * Notes that a block's text now holds a mark or a list.
 */
export function noteMarked(block: LoroMap): void {
  if (block.get(RICH_KEY) !== true) block.set(RICH_KEY, true);
}

/**
 * Why a run `from` up to `to` does not fit a text, or null when it does, read without copying the
 * text out of the CRDT: both whole numbers inside it, `from` before `to` (or at it, where `empty`
 * allows), neither inside a character made of two UTF-16 units. A position inside one does not
 * come back the same from Loro's count of whole characters.
 */
export function runProblem(
  body: LoroText,
  from: unknown,
  to: unknown,
  empty = false,
): string | null {
  if (typeof from !== "number" || typeof to !== "number") return "from and to must be numbers";
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) {
    return "from and to must be whole numbers";
  }
  if (from < 0 || to > body.length) {
    return `the run ${from} to ${to} is outside the text (0 to ${body.length})`;
  }
  if (from > to || (from === to && !empty)) return "from must come before to";
  const whole = (at: number) => {
    const characters: unknown = body.convertPos(at, "utf16", "unicode");
    return typeof characters === "number" &&
      body.convertPos(characters, "unicode", "utf16") === at;
  };
  return whole(from) && whole(to) ? null : "the run would cut a character in half";
}

/**
 * The mark key holding a line's list, and the one holding its indent, over the line break that
 * starts the line.
 */
const LIST_KEY = "list";
const INDENT_KEY = "indent";

/**
 * How each mark grows over text typed at its edges.
 */
const TEXT_STYLES: Readonly<Record<string, { readonly expand: "after" | "none" }>> = Object.freeze(
  Object.fromEntries([
    ...INLINE_MARKS.map((
      mark,
    ) => [mark, { expand: EXPANDING_MARKS.includes(mark) ? "after" : "none" }]),
    [LIST_KEY, { expand: "none" }],
    [INDENT_KEY, { expand: "none" }],
  ]),
);

/**
 * Tells a document how every mark grows, before anything marks its text. Called once for every
 * board opened or made.
 */
export function configureTextStyles(document: CrdtDocument): void {
  loroOf(document).configTextStyle({ ...TEXT_STYLES });
}

/**
 * One piece of Loro's delta of a text: its characters and the marks over them.
 */
type DeltaPiece = Delta<string>;

/**
 * A mark's value as read back from a document, or null when it is not one the mark holds: a
 * hostile or newer document's stray value reads as no mark, never as something shown.
 */
function readMarkValue(mark: InlineMark, value: unknown): MarkValue | null {
  if (value === null || value === undefined || value === false) return null;
  const stored = storedMarkValue(mark, value);
  return stored.ok && stored.value === value ? stored.value : null;
}

/**
 * A line format's parts as read back, or null when the list is no list.
 */
function readLineFormat(line: number, list: unknown, indent: unknown): LineFormat | null {
  if (!isListStyle(list)) return null;
  const level = typeof indent === "number" && Number.isSafeInteger(indent) && indent > 0 &&
      indent <= MAX_INDENT
    ? indent
    : 0;
  return level === 0 ? { line, list } : { line, list, indent: level };
}

/**
 * The runs of marks a text's delta holds that the kind takes, runs of one value side by side
 * joined, in order of where they start; at most MAX_TEXT_MARKS.
 */
function marksOf(delta: readonly DeltaPiece[], rule: RichTextRule): TextMark[] {
  const marks: TextMark[] = [];
  const open = new Map<InlineMark, { from: number; to: number; value: MarkValue }>();
  let at = 0;
  for (const piece of delta) {
    const length = typeof piece.insert === "string" ? piece.insert.length : 0;
    for (const mark of rule.marks) {
      const value = readMarkValue(mark, piece.attributes?.[mark]);
      const run = open.get(mark);
      if (run !== undefined && run.to === at && run.value === value) {
        run.to = at + length;
        continue;
      }
      if (run !== undefined) marks.push(closed(mark, run));
      if (value === null) open.delete(mark);
      else open.set(mark, { from: at, to: at + length, value });
    }
    at += length;
  }
  for (const [mark, run] of open) marks.push(closed(mark, run));
  marks.sort(compareMarks);
  return marks.slice(0, MAX_TEXT_MARKS);
}

/**
 * A run as a mark.
 */
function closed(mark: InlineMark, run: { from: number; to: number; value: MarkValue }): TextMark {
  const { from, to, value } = run;
  return value === true ? { from, to, mark } : { from, to, mark, value };
}

/**
 * The list format of the lines a delta's marked line breaks start, the first break starting line
 * 1, added to `lines` up to MAX_TEXT_MARKS. Line breaks are counted only when some piece holds a
 * list, so a text with no list costs no count.
 */
function breakLines(delta: readonly DeltaPiece[], lines: LineFormat[]): LineFormat[] {
  if (!delta.some((piece) => piece.attributes?.[LIST_KEY] !== undefined)) return lines;
  let breaks = 0;
  for (const piece of delta) {
    const text = typeof piece.insert === "string" ? piece.insert : "";
    const list = piece.attributes?.[LIST_KEY];
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
      breaks += 1;
      const format = readLineFormat(breaks, list, piece.attributes?.[INDENT_KEY]);
      if (format !== null && lines.length < MAX_TEXT_MARKS) lines.push(format);
    }
  }
  return lines;
}

/**
 * A text's marks and line formats from its delta, each left out when it has none.
 */
function formatOfDelta(
  delta: readonly DeltaPiece[],
  rule: RichTextRule,
  first: LineFormat | null,
): TextFormat {
  // A plain text is one piece with no marks: nothing to read, the usual case.
  const plain = delta.length <= 1 && delta[0]?.attributes === undefined;
  const marks = plain || rule.marks.length === 0 ? [] : marksOf(delta, rule);
  const lines = rule.lists ? breakLines(delta, first === null ? [] : [first]) : [];
  return {
    ...(marks.length === 0 ? {} : { marks }),
    ...(lines.length === 0 ? {} : { lines }),
  };
}

/**
 * A block's marks and list format as it reads them, each left out when it has none. A kind with
 * no rule reads none, whatever its text holds.
 */
export function readFormat(block: LoroMap, rule: RichTextRule | undefined): TextFormat {
  const body = block.get("text");
  if (rule === undefined || !(body instanceof LoroText) || !mayHoldMarks(block)) return {};
  const first = rule.lists
    ? readLineFormat(0, block.get(FIRST_LIST_KEY), block.get(FIRST_INDENT_KEY))
    : null;
  return formatOfDelta(body.toDelta(), rule, first);
}

/**
 * The format of `length` characters of a text from `at`, as an insertion of them carries it: the
 * marks the kind takes, counted from `at`, an empty list when there are none, so they go back with
 * exactly their own; and the list format of the lines their line breaks start, from 1.
 */
export function formatOfRun(
  body: LoroText,
  rule: RichTextRule,
  at: number,
  length: number,
): TextFormat {
  const format = formatOfDelta(body.sliceDelta(at, at + length), rule, null);
  return {
    marks: format.marks ?? [],
    ...(format.lines === undefined ? {} : { lines: format.lines }),
  };
}

/**
 * The runs of one mark's value over `from` up to `to`, the whole run covered, null where it is
 * off: what an undo of a `mark` edit sets back.
 */
export function markRuns(
  body: LoroText,
  from: number,
  to: number,
  mark: InlineMark,
): { from: number; to: number; value: MarkValue | null }[] {
  const runs: { from: number; to: number; value: MarkValue | null }[] = [];
  if (from >= to) return runs;
  let at = from;
  for (const piece of body.sliceDelta(from, to)) {
    const length = typeof piece.insert === "string" ? piece.insert.length : 0;
    const value = readMarkValue(mark, piece.attributes?.[mark]);
    const last = runs.at(-1);
    if (last !== undefined && last.value === value) last.to = at + length;
    else runs.push({ from: at, to: at + length, value });
    at += length;
  }
  return runs;
}

/**
 * Sets one mark over `from` up to `to` of a text, or takes it away with null.
 */
export function setMark(
  body: LoroText,
  from: number,
  to: number,
  mark: InlineMark,
  value: MarkValue | null,
): void {
  if (from >= to) return;
  if (value === null) body.unmark({ start: from, end: to }, mark);
  else body.mark({ start: from, end: to }, mark, value);
}

/**
 * Gives the run `from` up to `to` of a text exactly `marks`, counted from `from`: every mark it
 * took from the text around it goes first, then each of `marks` is set. What an insertion that
 * names its marks does, so the text looks the same on every replica as on the writer's screen.
 */
export function replaceMarks(
  body: LoroText,
  from: number,
  to: number,
  marks: readonly TextMark[],
): void {
  if (from >= to) return;
  const taken = new Set<InlineMark>();
  for (const piece of body.sliceDelta(from, to)) {
    for (const mark of INLINE_MARKS) if (piece.attributes?.[mark] !== undefined) taken.add(mark);
  }
  for (const mark of taken) body.unmark({ start: from, end: to }, mark);
  for (const mark of marks) {
    setMark(body, from + mark.from, from + mark.to, mark.mark, mark.value ?? true);
  }
}

/**
 * Line `line`'s list format in a block, read the way `readFormat` reads it: from the block's keys
 * for the first line, from the line break that starts it for every other.
 */
export function lineFormatAt(
  block: LoroMap,
  body: LoroText,
  starts: readonly number[],
  line: number,
): LineFormat | null {
  if (line === 0) return readLineFormat(0, block.get(FIRST_LIST_KEY), block.get(FIRST_INDENT_KEY));
  const at = starts[line];
  if (at === undefined) return null;
  const [piece] = body.sliceDelta(at - 1, at);
  return readLineFormat(line, piece?.attributes?.[LIST_KEY], piece?.attributes?.[INDENT_KEY]);
}

/**
 * Writes one line's list format: `list` null makes it a plain line, an `indent` left out keeps the
 * line's own and 0 takes it away. The first line's goes in the block's keys, every other's over
 * the line break that starts it.
 */
export function writeLineFormat(
  block: LoroMap,
  body: LoroText,
  starts: readonly number[],
  line: number,
  list: ListStyle | null,
  indent: number | undefined,
): void {
  const level = list === null ? 0 : indent;
  if (line === 0) {
    if (list === null) block.delete(FIRST_LIST_KEY);
    else block.set(FIRST_LIST_KEY, list);
    if (level === 0) block.delete(FIRST_INDENT_KEY);
    else if (level !== undefined) block.set(FIRST_INDENT_KEY, level);
    return;
  }
  const at = starts[line];
  if (at === undefined) return;
  const range = { start: at - 1, end: at };
  if (list === null) body.unmark(range, LIST_KEY);
  else body.mark(range, LIST_KEY, list);
  if (level === 0) body.unmark(range, INDENT_KEY);
  else if (level !== undefined) body.mark(range, INDENT_KEY, level);
}

/**
 * Sets the list format of every line the run `from` to `to` touches, both ends counted, so a caret
 * (`from` equal to `to`) sets its own line's.
 */
export function setLines(
  block: LoroMap,
  body: LoroText,
  from: number,
  to: number,
  list: ListStyle | null,
  indent: number | undefined,
): void {
  const starts = lineStarts(body.toString());
  const last = lineAt(starts, to);
  for (let line = lineAt(starts, from); line <= last; line++) {
    writeLineFormat(block, body, starts, line, list, indent);
  }
}

/**
 * Writes the list format of the lines `formats` name, counted within the text that starts at
 * `offset`: line 0 is the line `offset` is on. What an insertion and a new block do.
 */
export function writeLines(
  block: LoroMap,
  body: LoroText,
  offset: number,
  formats: readonly LineFormat[],
): void {
  if (formats.length === 0) return;
  const starts = lineStarts(body.toString());
  const base = lineAt(starts, offset);
  for (const format of formats) {
    writeLineFormat(block, body, starts, base + format.line, format.list, format.indent ?? 0);
  }
}
