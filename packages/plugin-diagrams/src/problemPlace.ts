/**
 * @module
 * Where a Mermaid diagram's editor marks a problem (#1412): the line Mermaid named, and the
 * character at the column it named, in the source as it is in the editor now. A line past the
 * source's end marks its last line; a column past a line's end marks the place after it, where the
 * text Mermaid wanted would go. Positions are the editor's, in UTF-16 units from the start of the
 * source. No CodeMirror view, so it is tested on its own.
 */
import type { Text } from "@notorious/app/fieldEditor";
import type { DiagramProblem } from "@notorious/app/plugin";

/**
 * A problem's place in the editor: the start of its line, and the span its column marks (empty at
 * a line's end), or null when Mermaid named no column.
 */
export interface ProblemSpan {
  readonly line: number;
  readonly lineStart: number;
  readonly mark: { readonly from: number; readonly to: number } | null;
}

/**
 * The place in `source` of `problem`, or null for a problem with no line.
 */
export function problemSpan(
  source: Text,
  problem: Pick<DiagramProblem, "line" | "column">,
): ProblemSpan | null {
  if (problem.line === null || !Number.isSafeInteger(problem.line) || problem.line < 1) {
    return null;
  }
  const number = Math.min(problem.line, source.lines);
  const line = source.line(number);
  const column = problem.column;
  if (column === null || !Number.isSafeInteger(column) || column < 1) {
    return { line: number, lineStart: line.from, mark: null };
  }
  let from = Math.min(line.from + column - 1, line.to);
  // Mermaid's older grammars start a token at the blanks before it (" -->"): the mark goes on the
  // token itself, never on a blank, unless only blanks are left on the line.
  const rest = source.sliceString(from, line.to);
  const blanks = rest.length - rest.trimStart().length;
  if (blanks < rest.length) from += blanks;
  // One character, whole when it is two units; none at the line's end.
  const code = from < line.to ? source.sliceString(from, from + 2).codePointAt(0) ?? 0 : 0;
  const to = from >= line.to ? from : Math.min(line.to, from + (code > 0xffff ? 2 : 1));
  return { line: number, lineStart: line.from, mark: { from, to } };
}
