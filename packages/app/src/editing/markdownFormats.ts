/**
 * @module
 * A note's formatting written as Markdown into its text (#203, ADR-0121). A note is a Solve
 * document whose text stays the characters a person types, so its toolbar and its keys write the
 * Markdown they would type: `**`, `*`, `~~` or backticks around the selection (taken away again
 * when they are there), `[text](url)` for a link, and `#`, `- ` or `1. ` at the start of the
 * lines the selection touches, `> ` for a quote and a `---` line for a divider (#1839). Each is
 * one plain-text change through the edit, one step of its undo, sent to the board as any typing is. What the toolbar shows is read back from the same
 * characters (`markdownFormatsOf`).
 *
 * ```mermaid
 * flowchart LR
 *   PRESS["Bold on the note's toolbar, or Ctrl+B"] --> CHANGE["markdownChange: ** around the selection"]
 *   CHANGE -->|"one transaction, its own undo step"| FIELD["The note's field"]
 *   FIELD -->|"typing, as any"| BOARD["board.text.insert"]
 *   FIELD -->|"markdownFormatsOf"| BAR["Bold shown on"]
 * ```
 */
import { EditorSelection, type EditorState } from "@codemirror/state";
import type { ChangeSpec, SelectionRange, TransactionSpec } from "@codemirror/state";
import { codemirrorNow } from "../codemirror/host.ts";
import type { MarkdownFormat } from "@notorious/commands";
import { checkMarkAt, markdownItem } from "@notorious/model/blocks";
import type { FormatState, MarkdownFormats } from "../blocks/shared/contract.ts";

/**
 * The formats written as a pair of delimiters around a run.
 */
export type DelimitedFormat = "bold" | "italic" | "strike" | "code";

/**
 * Each delimited format's character and how many of it open and close a run.
 */
const DELIMITERS: Readonly<Record<DelimitedFormat, { character: string; length: number }>> = Object
  .freeze({
    bold: { character: "*", length: 2 },
    italic: { character: "*", length: 1 },
    strike: { character: "~", length: 2 },
    code: { character: "`", length: 1 },
  });

/**
 * The most delimiter characters read on either side of a run: enough for `***`, never a scan of
 * a long line.
 */
const MOST_DELIMITERS = 8;

/**
 * One undo step of its own, as a format change is; read only with an editor on screen, after
 * CodeMirror's commands have loaded (ADR-0167).
 */
function ownStep(): Pick<TransactionSpec, "annotations" | "userEvent"> {
  return { annotations: codemirrorNow().commands.isolateHistory.of("full"), userEvent: "format" };
}

/**
 * A heading's `#` prefix at a line's start: one to six of them and a space.
 */
const HEADING = /^(#{1,6}) /;

/**
 * Whether a run of `count` delimiter characters opens or closes `format`: `**` and more for bold,
 * one or three and more `*` for italic (`***` is both), `~~` for strikethrough, a backtick for
 * code.
 */
export function delimits(format: DelimitedFormat, count: number): boolean {
  switch (format) {
    case "bold":
    case "strike":
      return count >= 2;
    case "italic":
      return count === 1 || count >= 3;
    case "code":
      return count >= 1;
  }
}

/**
 * How many `character` there are in a row from `at` toward `step`, at most MOST_DELIMITERS and
 * never past `limit`.
 */
function runAt(
  state: EditorState,
  at: number,
  step: 1 | -1,
  character: string,
  limit: number,
): number {
  let count = 0;
  let position = at;
  while (count < MOST_DELIMITERS) {
    const next = step === 1 ? position : position - 1;
    if (step === 1 ? next >= limit : next < limit) break;
    if (state.sliceDoc(next, next + 1) !== character) break;
    count++;
    position += step;
  }
  return count;
}

/**
 * Where a run's delimiters are, if `format` wraps it: just outside it (`**word**` with the word
 * selected), or as its own first and last characters (the whole `**word**` selected); null when
 * it is not wrapped.
 */
function wrappingOf(
  state: EditorState,
  range: { readonly from: number; readonly to: number },
  format: DelimitedFormat,
): "outside" | "inside" | null {
  const { character, length } = DELIMITERS[format];
  const before = runAt(state, range.from, -1, character, 0);
  const after = runAt(state, range.to, 1, character, state.doc.length);
  if (delimits(format, Math.min(before, after))) return "outside";
  if (range.to - range.from < 2 * length + 1) return null;
  const opening = runAt(state, range.from, 1, character, range.to);
  const closing = runAt(state, range.to, -1, character, range.from);
  return delimits(format, Math.min(opening, closing)) ? "inside" : null;
}

/**
 * The change and the new selection one range takes for a delimited format: its delimiters taken
 * away when they are there, else put around it (at a caret, a pair with the caret inside).
 */
function wrapRange(
  state: EditorState,
  range: SelectionRange,
  format: DelimitedFormat,
): { changes: ChangeSpec[]; range: SelectionRange } {
  const { character, length } = DELIMITERS[format];
  const delimiter = character.repeat(length);
  const { from, to } = range;
  const wrapped = wrappingOf(state, range, format);
  if (wrapped === "outside") {
    return {
      changes: [{ from: from - length, to: from }, { from: to, to: to + length }],
      range: EditorSelection.range(from - length, to - length),
    };
  }
  if (wrapped === "inside") {
    return {
      changes: [{ from, to: from + length }, { from: to - length, to }],
      range: EditorSelection.range(from, to - 2 * length),
    };
  }
  return {
    changes: [{ from, insert: delimiter }, { from: to, insert: delimiter }],
    range: EditorSelection.range(from + length, to + length),
  };
}

/**
 * The change a link makes to one range: `[text](url)` around the selection with `url` selected,
 * for the address to be typed over it, or at a caret `[text](url)` with `text` selected.
 */
function linkRange(
  state: EditorState,
  range: SelectionRange,
): { changes: ChangeSpec; range: SelectionRange } {
  const { from, to } = range;
  if (from === to) {
    return {
      changes: { from, insert: "[text](url)" },
      range: EditorSelection.range(from + 1, from + 5),
    };
  }
  const text = state.sliceDoc(from, to);
  const address = from + text.length + 3;
  return {
    changes: { from, to, insert: `[${text}](url)` },
    range: EditorSelection.range(address, address + 3),
  };
}

/**
 * The lines (from 1) the main selection touches; empty lines left out when it touches several,
 * as a list or a heading over a selection skips the blank lines between paragraphs.
 */
function touchedLines(state: EditorState): number[] {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const lines: number[] = [];
  for (let line = first; line <= last; line++) {
    if (first === last || state.doc.line(line).text.trim() !== "") lines.push(line);
  }
  return lines;
}

/**
 * Where a line's own text starts after its list marker and heading prefix, and what they are.
 */
interface LineStart {
  readonly heading: number;
  readonly headingEnd: number;
  readonly list: "bullet" | "ordered" | "check" | null;
  readonly markerFrom: number;
  readonly markerTo: number;
}

/**
 * A line's heading prefix and list marker, counted from the line's start.
 */
function lineStart(text: string): LineStart {
  // A task line, `- [ ] ` or `- [x] `, is a checklist item whose marker takes in its box (#1740).
  const mark = checkMarkAt(text);
  if (mark !== -1) {
    const markerTo = Math.min(text.length, mark + 3);
    return { heading: 0, headingEnd: 0, list: "check", markerFrom: mark - 3, markerTo };
  }
  const item = markdownItem(text);
  if (item !== null) {
    return {
      heading: 0,
      headingEnd: 0,
      list: item.list,
      markerFrom: item.marker,
      markerTo: item.text,
    };
  }
  const heading = HEADING.exec(text);
  const level = heading?.[1]?.length ?? 0;
  const end = heading?.[0].length ?? 0;
  return { heading: level, headingEnd: end, list: null, markerFrom: 0, markerTo: 0 };
}

/**
 * The changes that give each touched line the heading `level`, or none with 0 (a paragraph):
 * its list marker and its old prefix taken away; every line back to a paragraph when every one
 * is that heading already.
 */
function headingChanges(state: EditorState, lines: readonly number[], level: number): ChangeSpec[] {
  const starts = startsOf(state, lines);
  const every = level > 0 && starts.every(({ start }) => start.heading === level);
  const prefix = every || level === 0 ? "" : `${"#".repeat(level)} `;
  return starts.map(({ line, start }) => {
    // A paragraph takes away only a heading's prefix; a heading takes a list marker's place too.
    const end = prefix === "" || start.list === null ? start.headingEnd : start.markerTo;
    return { from: line.from, to: line.from + end, insert: prefix };
  });
}

/**
 * Each of `lines` (from 1) with its heading prefix and list marker.
 */
function startsOf(
  state: EditorState,
  lines: readonly number[],
): {
  readonly line: { readonly from: number; readonly text: string };
  readonly start: LineStart;
}[] {
  return lines.map((number) => {
    const line = state.doc.line(number);
    return { line, start: lineStart(line.text) };
  });
}

/**
 * The changes that make each touched line a `list` item, numbered from 1 in order for a numbered
 * list, its heading prefix taken away; every line plain again when every one is such an item.
 * A checklist item is `- [ ] `, and a line that is one, open or done, already counts as it.
 */
function listChanges(
  state: EditorState,
  lines: readonly number[],
  list: "bullet" | "ordered" | "check",
): ChangeSpec[] {
  const starts = startsOf(state, lines);
  const every = starts.every(({ start }) => start.list === list);
  let number = 0;
  return starts.map(({ line, start }) => {
    if (every) return { from: line.from + start.markerFrom, to: line.from + start.markerTo };
    number++;
    const marker = list === "bullet" ? "- " : list === "check" ? "- [ ] " : `${number}. `;
    if (start.list !== null) {
      return { from: line.from + start.markerFrom, to: line.from + start.markerTo, insert: marker };
    }
    // A plain line keeps its leading spaces, the marker going after them.
    if (start.heading > 0) {
      return { from: line.from, to: line.from + start.headingEnd, insert: marker };
    }
    const spaces = line.text.length - line.text.trimStart().length;
    return { from: line.from + spaces, insert: marker };
  });
}

/**
 * A quote line's prefix: up to three spaces, `>` and one optional space, as the note's reader
 * takes it.
 */
const QUOTE = /^ {0,3}> ?/;

/**
 * The changes that make each touched line a quote, its heading prefix or list marker taken in
 * the `> ` prefix's place; every line plain again when every one is a quote.
 */
function quoteChanges(state: EditorState, lines: readonly number[]): ChangeSpec[] {
  const starts = startsOf(state, lines);
  const every = starts.every(({ line }) => QUOTE.test(line.text));
  return starts.map(({ line, start }) => {
    if (every) return { from: line.from, to: line.from + (QUOTE.exec(line.text)?.[0].length ?? 0) };
    if (start.heading > 0) {
      return { from: line.from, to: line.from + start.headingEnd, insert: "> " };
    }
    if (start.list !== null) {
      return { from: line.from + start.markerFrom, to: line.from + start.markerTo, insert: "> " };
    }
    // A quote may be indented by three spaces at most, so any more are replaced by the prefix.
    const spaces = line.text.length - line.text.trimStart().length;
    return { from: line.from, to: line.from + spaces, insert: "> " };
  });
}

/**
 * The change that puts a `---` divider line under the line the caret is on: in place of the line
 * when it is empty, else after it with a blank line between, since Markdown reads a `---` right
 * under text as that text's underline. The caret ends after the divider.
 */
function dividerChange(state: EditorState): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head);
  const above = line.number > 1 ? state.doc.line(line.number - 1).text.trim() : "";
  const empty = line.text.trim() === "";
  const insert = empty ? `${above === "" ? "" : "\n"}---\n` : "\n\n---\n";
  const from = empty ? line.from : line.to;
  const to = line.to;
  return {
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    ...ownStep(),
  };
}

/**
 * The heading level each Markdown format of lines sets, in a Map so a name that is no format
 * (`__proto__`) finds nothing.
 */
const HEADING_LEVELS: ReadonlyMap<unknown, number> = new Map<unknown, number>([
  ["paragraph", 0],
  ["heading1", 1],
  ["heading2", 2],
  ["heading3", 3],
]);

/**
 * The transaction a Markdown format makes in a note's field, one step of its undo; null for a
 * format that changes nothing.
 */
export function markdownChange(state: EditorState, format: MarkdownFormat): TransactionSpec | null {
  if (format === "link") {
    return { ...state.changeByRange((range) => linkRange(state, range)), ...ownStep() };
  }
  if (format === "bullet" || format === "ordered" || format === "check") {
    return { changes: listChanges(state, touchedLines(state), format), ...ownStep() };
  }
  if (format === "quote") {
    return { changes: quoteChanges(state, touchedLines(state)), ...ownStep() };
  }
  if (format === "divider") return dividerChange(state);
  const level = HEADING_LEVELS.get(format);
  if (level !== undefined) {
    return { changes: headingChanges(state, touchedLines(state), level), ...ownStep() };
  }
  if (format === "bold" || format === "italic" || format === "strike" || format === "code") {
    return { ...state.changeByRange((range) => wrapRange(state, range, format)), ...ownStep() };
  }
  return null;
}

/**
 * Whether the caret at `at` sits inside a delimited run on its line: an odd number of the
 * format's delimiter runs before it on the line, after any list marker or heading prefix, and one
 * after it to close the run.
 */
function caretInside(state: EditorState, at: number, format: DelimitedFormat): boolean {
  const line = state.doc.lineAt(at);
  const start = lineStart(line.text);
  const offset = at - line.from;
  const text = line.text;
  const { character } = DELIMITERS[format];
  let before = 0;
  let after = false;
  let index = Math.max(start.markerTo, start.headingEnd);
  while (index < text.length) {
    if (text[index] !== character) {
      index++;
      continue;
    }
    let end = index;
    while (end < text.length && text[end] === character) end++;
    if (delimits(format, end - index)) {
      if (end <= offset) before++;
      else if (index >= offset) after = true;
    }
    index = end;
  }
  return before % 2 === 1 && after;
}

/**
 * Whether the main selection, or the caret, is inside `format`.
 */
function delimitedState(state: EditorState, format: DelimitedFormat): FormatState {
  const range = state.selection.main;
  if (range.empty) return caretInside(state, range.head, format);
  return wrappingOf(state, range, format) !== null;
}

/**
 * The heading level of the touched lines, mixed when they differ, and their lists.
 */
function lineStates(
  state: EditorState,
): {
  heading: number | "mixed";
  bullet: FormatState;
  ordered: FormatState;
  check: FormatState;
} {
  const starts = touchedLines(state).map((number) => lineStart(state.doc.line(number).text));
  const levels = new Set(starts.map((start) => start.heading));
  const [only = 0] = levels;
  const heading = levels.size > 1 ? "mixed" : only;
  const listState = (list: "bullet" | "ordered" | "check"): FormatState => {
    const found = starts.filter((start) => start.list === list).length;
    return found === 0 ? false : found === starts.length ? true : "mixed";
  };
  return {
    heading,
    bullet: listState("bullet"),
    ordered: listState("ordered"),
    check: listState("check"),
  };
}

/**
 * What a note's Markdown holds where the person is, as its toolbar shows it.
 */
export function markdownFormatsOf(state: EditorState): MarkdownFormats {
  return {
    bold: delimitedState(state, "bold"),
    italic: delimitedState(state, "italic"),
    strike: delimitedState(state, "strike"),
    code: delimitedState(state, "code"),
    ...lineStates(state),
  };
}
