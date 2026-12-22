/**
 * @module
 * The words that say what is wrong with a Mermaid diagram's source and where (#1263, #1412): its
 * line and column when Mermaid named both ("Line 3, column 7: Expecting 'NODE'"), its line alone,
 * or Mermaid's words alone. The card and the editor say a problem the same way.
 */
import { translate } from "./diagramsWords.ts";

/**
 * A problem as the card and the editor read it: the column is left out of a look that names none.
 */
export interface ProblemWords {
  readonly message: string;
  readonly line: number | null;
  readonly column?: number | null;
}

/**
 * What is wrong with the source, and where.
 */
export function problemWords(problem: ProblemWords): string {
  if (problem.line === null) return problem.message;
  if (problem.column === null || problem.column === undefined) {
    return translate("mermaid.problemOnLine", { line: problem.line, message: problem.message });
  }
  return translate("mermaid.problemAt", {
    line: problem.line,
    column: problem.column,
    message: problem.message,
  });
}
