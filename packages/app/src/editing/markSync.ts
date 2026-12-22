/**
 * @module
 * The marks of a field being typed in, kept in step with the board (#170, ADR-0121). Each
 * insertion an edit sends carries exactly the marks the editor shows on it, so once the board has
 * applied the edit's text commands its marks are the editor's, but for marks the person set or
 * took away on text that was already there (Ctrl+B over a word, an undo of it). Those go after the
 * text as `board.text.format` calls: the difference, mark by mark, between the marks the board
 * holds once the text commands land, worked out the way the board moves marks (`marksAfterInsert`,
 * `marksAfterDelete`), and the editor's.
 *
 * ```mermaid
 * flowchart LR
 *   BASE["The board's marks"] -->|"through the text commands"| AFTER["What the board will hold"]
 *   AFTER -->|"compared with"| EDITOR["The editor's marks"]
 *   EDITOR --> CALLS["board.text.format for each difference"]
 * ```
 */
import {
  INLINE_MARKS,
  type InlineMark,
  joinMarks,
  type LineFormat,
  marksAfterDelete,
  marksAfterInsert,
  type TextMark,
} from "@notorious/model/blocks";
import type { CommandCall } from "../edits.ts";

/**
 * A mark's value over one run: true, an address or a color.
 */
type RunValue = string | true;

/**
 * The marks of `marks` inside `from` up to `to`, cut at its ends and counted from `from`.
 */
export function marksWithin(marks: readonly TextMark[], from: number, to: number): TextMark[] {
  return marks.flatMap((mark) => {
    const start = Math.max(mark.from, from);
    const end = Math.min(mark.to, to);
    return start < end ? [{ ...mark, from: start - from, to: end - from }] : [];
  });
}

/**
 * One edit of a body's text as an edit sends it: an insertion, with the marks it carries and the
 * formats of the lines its line breaks start when it names them, or a deletion.
 */
export type BodyEdit =
  | {
    readonly action: "insert";
    readonly at: number;
    readonly text: string;
    readonly marks?: readonly TextMark[];
    readonly lines?: readonly LineFormat[];
  }
  | { readonly action: "delete"; readonly at: number; readonly length: number };

/**
 * The marks the board holds once it has applied `edits` to a text holding `marks`: an insertion
 * naming its marks carries exactly those, one naming none takes what the runs around it lend, and
 * a deletion takes its run's marks with it.
 */
export function marksAfterEdits(
  marks: readonly TextMark[],
  edits: readonly BodyEdit[],
): TextMark[] {
  let after = joinMarks(marks);
  for (const edit of edits) {
    after = edit.action === "insert"
      ? marksAfterInsert(after, edit.at, edit.text.length, edit.marks)
      : marksAfterDelete(after, edit.at, edit.length);
  }
  return after;
}

/**
 * One mark's runs, joined, with their values.
 */
function valueRuns(
  marks: readonly TextMark[],
  mark: InlineMark,
): { readonly from: number; readonly to: number; readonly value: RunValue }[] {
  return joinMarks(marks).filter((each) => each.mark === mark)
    .map((each) => ({ from: each.from, to: each.to, value: each.value ?? true }));
}

/**
 * The value one mark has at `at` in its runs, or null.
 */
function valueAt(
  runs: readonly { readonly from: number; readonly to: number; readonly value: RunValue }[],
  at: number,
): RunValue | null {
  return runs.find((run) => run.from <= at && at < run.to)?.value ?? null;
}

/**
 * The stretches where one mark's value differs between `before` and `after`, each with its value
 * in `after`; stretches side by side wanting one value are one.
 */
function differences(
  before: readonly TextMark[],
  after: readonly TextMark[],
  mark: InlineMark,
): { from: number; to: number; value: RunValue | null }[] {
  const was = valueRuns(before, mark);
  const now = valueRuns(after, mark);
  const cuts = [...new Set([...was, ...now].flatMap((run) => [run.from, run.to]))]
    .sort((left, right) => left - right);
  const out: { from: number; to: number; value: RunValue | null }[] = [];
  for (const [index, at] of cuts.entries()) {
    const next = cuts[index + 1];
    if (next === undefined) break;
    const wanted = valueAt(now, at);
    if (valueAt(was, at) === wanted) continue;
    const last = out.at(-1);
    if (last !== undefined && last.to === at && last.value === wanted) last.to = next;
    else out.push({ from: at, to: next, value: wanted });
  }
  return out;
}

/**
 * The `board.text.format` calls that turn the marks `before` into `after` over the same text, mark
 * by mark, in the order of `INLINE_MARKS`.
 */
export function markCalls(
  id: string,
  before: readonly TextMark[],
  after: readonly TextMark[],
): CommandCall[] {
  return INLINE_MARKS.flatMap((mark) =>
    differences(before, after, mark).map((run) => ({
      command: "board.text.format",
      input: { id, from: run.from, to: run.to, mark, value: run.value },
    }))
  );
}
