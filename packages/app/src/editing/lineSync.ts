/**
 * @module
 * The list lines of a text block being typed in, kept in step with the board (#170, ADR-0121).
 * Each insertion an edit sends names exactly the formats of the lines its line breaks start, so
 * once the board has applied the edit's text its lines are the editor's, but for lines the person
 * listed, indented or made plain without typing a line break (Ctrl+Shift+8, Tab, a "- " typed at a
 * line's start). Those go after the text as `board.text.list` calls: line by line, the difference
 * between the lines the board holds once the text lands, worked out the way the board moves them
 * (`linesAfterInsert`, `linesAfterDelete`), and the editor's; lines side by side that want the
 * same format go as one call.
 */
import type { Text } from "@codemirror/state";
import {
  type LineFormat,
  linesAfterDelete,
  linesAfterInsert,
  type ListStyle,
} from "@notorious/model/blocks";
import type { CommandCall } from "../edits.ts";
import type { BodyEdit } from "./markSync.ts";

/**
 * The formats of the lines that line breaks inside `from` up to `to` of `text` start, counted
 * from 1 within that piece, as an insertion of it names them.
 */
export function linesWithin(
  lines: readonly LineFormat[],
  text: Text,
  from: number,
  to: number,
): LineFormat[] {
  if (lines.length === 0 || to <= from) return [];
  const base = text.lineAt(from).number - 1;
  const last = text.lineAt(to).number - 1;
  return lines.flatMap((format) =>
    format.line > base && format.line <= last ? [{ ...format, line: format.line - base }] : []
  );
}

/**
 * The lines the board holds once it has applied `edits` to `text` holding `lines`: an insertion
 * naming its lines carries exactly those, one naming none starts plain lines, and a deletion
 * takes the formats of the lines whose breaks it took.
 */
export function linesAfterEdits(
  lines: readonly LineFormat[],
  text: string,
  edits: readonly BodyEdit[],
): LineFormat[] {
  let after = [...lines];
  let now = text;
  for (const edit of edits) {
    if (edit.action === "insert") {
      after = linesAfterInsert(after, now, edit.at, edit.text, edit.lines);
      now = now.slice(0, edit.at) + edit.text + now.slice(edit.at);
    } else {
      after = linesAfterDelete(after, now, edit.at, edit.length);
      now = now.slice(0, edit.at) + now.slice(edit.at + edit.length);
    }
  }
  return after;
}

/**
 * Whether a set of edits could change any line: one holds a line break, or names lines.
 */
export function touchesLines(edits: readonly BodyEdit[]): boolean {
  return edits.some((edit) =>
    edit.action === "delete" || edit.text.includes("\n") || (edit.lines?.length ?? 0) > 0
  );
}

/**
 * A line's format as a key: its list and indent, or "" for a plain line.
 */
function keyOf(format: LineFormat | undefined): string {
  return format === undefined ? "" : `${format.list}:${format.indent ?? 0}`;
}

/**
 * The `board.text.list` calls that turn the lines `before` into `after` over `text`: one for each
 * run of lines side by side that want the same format.
 */
export function listCalls(
  id: string,
  before: readonly LineFormat[],
  after: readonly LineFormat[],
  text: Text,
): CommandCall[] {
  // The lines whose format differs, in order, then joined into runs that want the same format.
  const was = new Map(before.map((format) => [format.line, format]));
  const now = new Map(after.map((format) => [format.line, format]));
  const changed = [...new Set([...was.keys(), ...now.keys()])]
    .filter((line) => line < text.lines && keyOf(was.get(line)) !== keyOf(now.get(line)))
    .sort((left, right) => left - right);
  const runs: { first: number; last: number; format: LineFormat | undefined }[] = [];
  for (const line of changed) {
    const format = now.get(line);
    const run = runs.at(-1);
    if (run !== undefined && run.last === line - 1 && keyOf(run.format) === keyOf(format)) {
      run.last = line;
    } else runs.push({ first: line, last: line, format });
  }
  // One call a run, from the start of its first line to the start of its last.
  return runs.map((run) => {
    const list: ListStyle | null = run.format?.list ?? null;
    return {
      command: "board.text.list",
      input: {
        id,
        from: text.line(run.first + 1).from,
        to: text.line(run.last + 1).from,
        list,
        ...(list === null ? {} : { indent: run.format?.indent ?? 0 }),
      },
    };
  });
}
