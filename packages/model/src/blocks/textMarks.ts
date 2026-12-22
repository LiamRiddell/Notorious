/**
 * @module
 * The rules of rich text that need no CRDT (#170, ADR-0121): which marks and whether lists a kind
 * takes, what a mark's value is stored as, whether a run of text or a list of marks fits the text
 * it is laid over, the lines of a text, and a format cut to one piece of its text, which a copy
 * longer than one edit needs. The board (board.ts, richText.ts), a fragment (fragment.ts) and a copy
 * (copies.ts) all check here, so they refuse the same marks.
 *
 * A mark is a run of characters `from` up to `to`; a line format belongs to a line, counted from 0.
 * In an insertion, line 0 is the line the text goes into, whose format it does not change, and line
 * 1 the line its first line break starts.
 */
import {
  EXPANDING_MARKS,
  INLINE_MARKS,
  type InlineMark,
  isHexColor,
  type LineFormat,
  LIST_STYLES,
  type ListStyle,
  MAX_INDENT,
  MAX_TEXT_MARKS,
  normalizeColor,
  readLink,
  takesValue,
  type TextMark,
} from "@notorious/protocol";
import { isBoardColor } from "../palette.ts";

/**
 * What a kind's text takes of rich text: the marks, and whether its lines may be list items.
 */
export interface RichTextRule {
  readonly marks: readonly InlineMark[];
  readonly lists: boolean;
}

/**
 * A text's marks and list format, each left out when it has none.
 */
export interface TextFormat {
  readonly marks?: readonly TextMark[];
  readonly lines?: readonly LineFormat[];
}

/**
 * A check's answer: the value as it is stored, or why it is refused.
 */
export type Checked<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly message: string };

/**
 * A mark's value as a `mark` edit gives it: true for one that is on or off, an address or a color
 * for one that holds a value, or null to take the mark away.
 */
export type MarkValue = string | true;

/**
 * The one order marks are listed in: by where they start, then where they end, then the order of
 * `INLINE_MARKS`, so two lists of the same marks read the same.
 */
export function compareMarks(left: TextMark, right: TextMark): number {
  return left.from - right.from || left.to - right.to ||
    INLINE_MARKS.indexOf(left.mark) - INLINE_MARKS.indexOf(right.mark);
}

/**
 * Whether `value` names a mark, looked up in the list so `__proto__` never is one.
 */
export function isInlineMark(value: unknown): value is InlineMark {
  return INLINE_MARKS.some((mark) => mark === value);
}

/**
 * Whether `value` names a kind of list.
 */
export function isListStyle(value: unknown): value is ListStyle {
  return LIST_STYLES.some((list) => list === value);
}

/**
 * A mark's value as it is stored: true for a mark that is on or off; a link's address read by the
 * protocol's link rule, `https://` in front of a bare domain; a color's palette name, or its hex
 * code in six lower-case digits. Refused by name for anything else.
 */
export function storedMarkValue(mark: InlineMark, value: unknown): Checked<MarkValue> {
  if (!takesValue(mark)) {
    return value === true
      ? { ok: true, value: true }
      : { ok: false, message: `${mark} is on or off: true, or null to take it away` };
  }
  if (typeof value !== "string") {
    return { ok: false, message: `${mark} needs a value: ${valueWords(mark)}` };
  }
  if (mark === "link") {
    const link = readLink(value);
    return link.ok ? { ok: true, value: link.url } : { ok: false, message: link.message };
  }
  const color = normalizeColor(value);
  if (isBoardColor(color) || isHexColor(color)) return { ok: true, value: color };
  return { ok: false, message: `${mark} is ${valueWords(mark)}` };
}

/**
 * What a mark that holds a value takes, in words.
 */
function valueWords(mark: InlineMark): string {
  return mark === "link" ? "a web or mail address" : "a palette color's name or #rrggbb";
}

/**
 * Whether position `at` of `text` falls between the two halves of a character made of two UTF-16
 * units, which no mark or line may start or end at.
 */
function splitsCharacter(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

/**
 * Why a run `from` up to `to` does not fit `text`, or null when it does: both whole numbers inside
 * the text, `from` before `to` (or at it, where `empty` allows), neither inside a character made
 * of two UTF-16 units.
 */
export function rangeProblem(
  text: string,
  from: unknown,
  to: unknown,
  empty = false,
): string | null {
  if (typeof from !== "number" || typeof to !== "number") return "from and to must be numbers";
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) {
    return "from and to must be whole numbers";
  }
  if (from < 0 || to > text.length) {
    return `the run ${from} to ${to} is outside the text (0 to ${text.length})`;
  }
  if (from > to || (from === to && !empty)) return "from must come before to";
  if (splitsCharacter(text, from) || splitsCharacter(text, to)) {
    return "the run would cut a character in half";
  }
  return null;
}

/**
 * Why a kind's rule refuses `mark`, or null when the kind takes it.
 */
export function markRefusal(rule: RichTextRule | undefined, mark: InlineMark): string | null {
  if (rule === undefined) return "it takes no marks";
  return rule.marks.includes(mark) ? null : `it takes no ${mark}`;
}

/**
 * A list of marks checked against `text` and the kind's rule, each value in its stored form, in
 * order of where they start; refused naming the first mark that does not fit.
 */
export function checkMarks(
  marks: readonly TextMark[],
  text: string,
  rule: RichTextRule | undefined,
): Checked<TextMark[]> {
  if (marks.length > MAX_TEXT_MARKS) {
    return { ok: false, message: `at most ${MAX_TEXT_MARKS} marks` };
  }
  const stored: TextMark[] = [];
  for (const [index, mark] of marks.entries()) {
    const where = `marks[${index}]`;
    if (!isInlineMark(mark.mark)) return { ok: false, message: `${where}: no such mark` };
    const refused = markRefusal(rule, mark.mark) ?? rangeProblem(text, mark.from, mark.to);
    if (refused !== null) return { ok: false, message: `${where}: ${refused}` };
    const value = storedMarkValue(mark.mark, takesValue(mark.mark) ? mark.value : true);
    if (!value.ok) return { ok: false, message: `${where}: ${value.message}` };
    const { from, to } = mark;
    stored.push(
      value.value === true ? { from, to, mark: mark.mark } : {
        from,
        to,
        mark: mark.mark,
        value: value.value,
      },
    );
  }
  stored.sort(compareMarks);
  return { ok: true, value: stored };
}

/**
 * A list of line formats checked against `text` and the kind's rule: each line one the text has,
 * none twice, line 0 only where `first` allows (an insertion never changes the line it goes into),
 * an indent from 0 to 4. Answers them in line order, an indent of 0 left out.
 */
export function checkLines(
  lines: readonly LineFormat[],
  text: string,
  rule: RichTextRule | undefined,
  first: boolean,
): Checked<LineFormat[]> {
  if (lines.length === 0) return { ok: true, value: [] };
  if (rule?.lists !== true) return { ok: false, message: "lines: it takes no lists" };
  const count = lineStarts(text).length;
  const seen = new Set<number>();
  const stored: LineFormat[] = [];
  for (const [index, format] of lines.entries()) {
    const where = `lines[${index}]`;
    const { line, list } = format;
    const indent = format.indent ?? 0;
    if (!Number.isSafeInteger(line) || line < (first ? 0 : 1) || line >= count) {
      return { ok: false, message: `${where}: no line ${String(line)} (the text has ${count})` };
    }
    if (seen.has(line)) return { ok: false, message: `${where}: line ${line} is given twice` };
    if (!isListStyle(list)) return { ok: false, message: `${where}: a list is bullet or ordered` };
    if (!Number.isSafeInteger(indent) || indent < 0 || indent > MAX_INDENT) {
      return { ok: false, message: `${where}: indent is 0 to ${MAX_INDENT}` };
    }
    seen.add(line);
    stored.push(indent === 0 ? { line, list } : { line, list, indent });
  }
  stored.sort((left, right) => left.line - right.line);
  return { ok: true, value: stored };
}

/**
 * Where each line of `text` starts: 0, then one past every line break.
 */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

/**
 * The line `position` is on, counted from 0, given where each line starts: a position just past a
 * line break is on the line it starts.
 */
export function lineAt(starts: readonly number[], position: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((starts[middle] ?? 0) <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The format of the piece `start` up to `end` of `text`, as an insertion of that piece carries it:
 * the marks inside it, cut at its ends and counted from its start, and the format of the lines its
 * line breaks start, counted from 1. With `first`, the piece starts the text and carries line 0's
 * format too, as a new block's text does.
 */
export function sliceFormat(
  text: string,
  format: TextFormat,
  start: number,
  end: number,
  first: boolean,
): TextFormat {
  const marks = (format.marks ?? []).flatMap((mark) => {
    const from = Math.max(mark.from, start);
    const to = Math.min(mark.to, end);
    return from < to ? [{ ...mark, from: from - start, to: to - start }] : [];
  });
  const starts = lineStarts(text);
  // The line the piece starts on is its line 0; each line break inside it starts the next.
  const base = lineAt(starts, start);
  const lines = (format.lines ?? []).flatMap((line) => {
    const at = starts[line.line] ?? Number.POSITIVE_INFINITY;
    const inside = line.line === base ? first : at > start && at <= end;
    return inside ? [{ ...line, line: line.line - base }] : [];
  });
  return {
    ...(marks.length === 0 ? {} : { marks }),
    ...(lines.length === 0 ? {} : { lines }),
  };
}
/**
 * Marks with runs of one mark and value that touch or overlap joined into one, in order of where
 * they start, an empty run left out.
 */
export function joinMarks(marks: readonly TextMark[]): TextMark[] {
  const out: TextMark[] = [];
  for (const mark of INLINE_MARKS) {
    const runs = marks.filter((each) => each.mark === mark && each.from < each.to)
      .toSorted((left, right) => left.from - right.from);
    let last: TextMark | undefined;
    for (const run of runs) {
      if (last !== undefined && last.value === run.value && last.to >= run.from) {
        last = { ...last, to: Math.max(last.to, run.to) };
        out[out.length - 1] = last;
        continue;
      }
      last = { ...run };
      out.push(last);
    }
  }
  return out.sort(compareMarks);
}

/**
 * Whether two lists of marks mark the same characters the same way.
 */
export function sameMarks(left: readonly TextMark[], right: readonly TextMark[]): boolean {
  const first = joinMarks(left);
  const second = joinMarks(right);
  return first.length === second.length && first.every((mark, index) => {
    const other = second[index];
    return other !== undefined && other.mark === mark.mark && other.from === mark.from &&
      other.to === mark.to && other.value === mark.value;
  });
}

/**
 * Whether a mark takes in text typed at its end.
 */
function grows(mark: InlineMark): boolean {
  return EXPANDING_MARKS.includes(mark);
}

/**
 * A text's marks once `length` characters are inserted at `at`, as the board moves them: a run
 * after the place moves along, a run the place is inside of takes the text in, as does a run that
 * grows and ends there. With `exact`, the inserted text carries exactly those marks, counted from
 * its start, and takes none from the runs around it.
 */
export function marksAfterInsert(
  marks: readonly TextMark[],
  at: number,
  length: number,
  exact?: readonly TextMark[],
): TextMark[] {
  if (length <= 0) return joinMarks(marks);
  const moved = marks.flatMap((mark): TextMark[] => {
    if (mark.from >= at) return [{ ...mark, from: mark.from + length, to: mark.to + length }];
    if (mark.to < at || (mark.to === at && !grows(mark.mark))) return [mark];
    if (exact === undefined) return [{ ...mark, to: mark.to + length }];
    // The run is cut round the inserted text, which takes only the marks it names.
    const after = mark.to > at ? [{ ...mark, from: at + length, to: mark.to + length }] : [];
    return [{ ...mark, to: at }, ...after];
  });
  const carried = (exact ?? []).map((mark) => ({
    ...mark,
    from: mark.from + at,
    to: mark.to + at,
  }));
  return joinMarks([...moved, ...carried]);
}

/**
 * A text's marks once `length` characters are deleted from `at`: runs after it move back, runs
 * over it shrink, and a run inside it goes.
 */
export function marksAfterDelete(
  marks: readonly TextMark[],
  at: number,
  length: number,
): TextMark[] {
  const moved = (position: number) =>
    position <= at ? position : position >= at + length ? position - length : at;
  return joinMarks(marks.map((mark) => ({ ...mark, from: moved(mark.from), to: moved(mark.to) })));
}

/**
 * A text's marks with `mark` set over `from` up to `to`, or taken away there with null.
 */
export function marksAfterFormat(
  marks: readonly TextMark[],
  from: number,
  to: number,
  mark: InlineMark,
  value: MarkValue | null,
): TextMark[] {
  const kept = marks.flatMap((each): TextMark[] => {
    if (each.mark !== mark || each.to <= from || each.from >= to) return [each];
    const left = each.from < from ? [{ ...each, to: from }] : [];
    const right = each.to > to ? [{ ...each, from: to }] : [];
    return [...left, ...right];
  });
  const added = value === null
    ? []
    : [value === true ? { from, to, mark } : { from, to, mark, value }];
  return joinMarks([...kept, ...added]);
}
