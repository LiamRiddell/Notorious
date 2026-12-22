/**
 * @module
 * What the find bar (#210) tells a card about its lines (#1875): the words typed, the blocks that
 * matched and the match shown now. The board screen hands it in (`boardContexts.tsx`), and a
 * note's card marks each of its lines that holds the words, the first of them in the match shown
 * as the current one, so a reader sees where in the note the words are, not only which note.
 *
 * ```mermaid
 * flowchart LR
 *   BAR["The find bar's view"] -->|"findMarksOf"| MARKS["FindMarks"]
 *   MARKS -->|"FindMarksContext"| CARD["A note's card"]
 *   CARD -->|"lineMatches"| ROWS["Each row: match, current or none"]
 * ```
 */
import { createContext } from "react";

/**
 * The words a find looks for, which blocks matched and which match is shown now.
 */
export interface FindMarks {
  /**
   * The words typed, in lower case, never empty.
   */
  readonly query: string;
  /**
   * The ids of the blocks that matched.
   */
  readonly matched: ReadonlySet<string>;
  /**
   * The id of the match shown now, or null before the first step.
   */
  readonly current: string | null;
}

/**
 * The find on the board now, or null while the bar is closed or its words find nothing.
 */
export const FindMarksContext = createContext<FindMarks | null>(null);

/**
 * The longest query a line is searched for, as the find bar cuts it (`findQuery`).
 */
export const MAX_FIND_QUERY = 256;

/**
 * What the bar shows, as much of it as a card reads: null while it is closed, or while its words
 * are only spaces, as those find nothing.
 */
export function findMarksOf(
  view:
    | {
      readonly query: string;
      readonly matches: readonly { readonly id: string }[];
      readonly current: number | null;
    }
    | null,
): FindMarks | null {
  if (view === null) return null;
  const query = view.query.slice(0, MAX_FIND_QUERY).trim().toLocaleLowerCase();
  if (query.length === 0) return null;
  const current = view.current === null ? null : view.matches[view.current]?.id ?? null;
  return { query, matched: new Set(view.matches.map((match) => match.id)), current };
}

/**
 * How a row is marked by a find: a match, the match shown now, or not at all.
 */
export type LineMatch = "match" | "current" | undefined;

/**
 * How each of `lines` of block `block` is marked by `marks`: a line that holds the words, read as
 * plain text in lower case, is a match, and the first of them in the match shown now is the
 * current one. A block that did not match marks nothing, so the card never claims a match the
 * bar does not count.
 */
export function lineMatches(
  lines: readonly string[],
  block: string,
  marks: FindMarks | null,
): readonly LineMatch[] {
  if (marks === null || !marks.matched.has(block)) return lines.map(() => undefined);
  let first = marks.current === block;
  return lines.map((line) => {
    if (!line.toLocaleLowerCase().includes(marks.query)) return undefined;
    if (!first) return "match";
    first = false;
    return "current";
  });
}
