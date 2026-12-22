/**
 * @module
 * Tab and Shift+Tab in a field that indents (a note's text, #138): each line the selection
 * touches gains two spaces at its start, or loses up to two, and the selection stays on the same
 * characters; a list item goes four levels deep at most (#170). Pure over CodeMirror's state, so
 * it is tested without a view.
 *
 * ```mermaid
 * flowchart LR
 *   RANGES["Selection ranges"] --> LINES["Each line they touch, once"]
 *   LINES -->|Tab| ADD["Two spaces at its start"]
 *   LINES -->|Shift+Tab| REMOVE["Up to two leading spaces off"]
 *   ADD & REMOVE --> SPEC["One change, the selection mapped"]
 * ```
 */
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { markdownItem, MAX_INDENT } from "@notorious/model/blocks";

/**
 * The indent one Tab adds.
 */
export const INDENT = "  ";

/**
 * The change that indents (`direction` 1) or outdents (-1) every line the selection touches, or
 * null when an outdent finds no leading space to take.
 */
export function indentLines(state: EditorState, direction: 1 | -1): TransactionSpec | null {
  const starts = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    // A selection that ends at the start of a line leaves that line alone, as editors do.
    const end = range.to > range.from && state.doc.lineAt(range.to).from === range.to
      ? range.to - 1
      : range.to;
    const last = state.doc.lineAt(end).number;
    for (let number = first; number <= last; number++) starts.add(state.doc.line(number).from);
  }
  const changes: { from: number; to?: number; insert?: string }[] = [];
  for (const from of [...starts].sort((left, right) => left - right)) {
    if (direction === 1) {
      // A list item goes four levels below the first at most (#170).
      const item = markdownItem(state.doc.lineAt(from).text);
      if (item === null || item.indent < MAX_INDENT) changes.push({ from, insert: INDENT });
      continue;
    }
    // An outdent takes the spaces there are, up to one indent, and never a tab or a letter.
    const head = state.doc.sliceString(from, from + INDENT.length);
    const taken = /^ */.exec(head)?.[0].length ?? 0;
    if (taken > 0) changes.push({ from, to: from + taken });
  }
  if (changes.length === 0) return null;
  const changeSet = state.changes(changes);
  return {
    changes: changeSet,
    selection: state.selection.map(changeSet, 1),
    userEvent: direction === 1 ? "input.indent" : "delete.dedent",
  };
}
