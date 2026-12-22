/**
 * @module
 * A note's own line states on its card (#1875, note.md section 5 and 11): the lines that changed
 * while the card was at rest, filled for 4 seconds and then faded over `duration-slow` by the kit's
 * own row transition, and a result that changes cross fading over `duration-swap`
 * (`content.swap`), which is at once when motion is reduced. A card at rest is never the person's
 * own typing, which the editor draws, so a line that changes under it is someone else's change, an
 * agent's or a command's.
 *
 * ```mermaid
 * flowchart LR
 *   ROWS["The rows before and now"] -->|"changedRows"| CHANGED["Rows that are new"]
 *   CHANGED -->|"4 s, then duration-slow"| CLEAR["Back to rest"]
 *   RESULT["A row's result"] -->|"another value"| SWAP["content.swap"]
 * ```
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { animateSurface } from "@notorious/ui/motion";
import type { NoteRow } from "./noteRows.ts";

/**
 * How long a changed line keeps its fill before it fades, in milliseconds (note.md section 5).
 */
export const CHANGED_LINE_MS = 4_000;

/**
 * A row's identity for comparing two readings of a note: its text, so a line whose answer only
 * came (and made it a sum row) is not taken for a change.
 */
function rowKey(row: NoteRow): string {
  return row.text;
}

/**
 * Which of `next`'s rows are new since `previous`: each row of `previous` pairs with one row of
 * `next` that reads the same, so a line moved by a line added above it is not new, and a line
 * written twice counts twice. No rows before means nothing changed: the card just came into view.
 */
export function changedRows(
  previous: readonly NoteRow[],
  next: readonly NoteRow[],
): ReadonlySet<number> {
  const changed = new Set<number>();
  if (previous.length === 0) return changed;
  const left = new Map<string, number>();
  for (const row of previous) left.set(rowKey(row), (left.get(rowKey(row)) ?? 0) + 1);
  next.forEach((row, index) => {
    const count = left.get(rowKey(row)) ?? 0;
    if (count > 0) left.set(rowKey(row), count - 1);
    else changed.add(index);
  });
  return changed;
}

/**
 * No changed rows, one set for every card at rest.
 */
const NONE: ReadonlySet<number> = new Set();

/**
 * The rows of a card at rest that changed in the last 4 seconds; a change within them starts the
 * time again. The first rows a card draws are never a change.
 */
export function useChangedRows(rows: readonly NoteRow[]): ReadonlySet<number> {
  const before = useRef<readonly NoteRow[] | null>(null);
  const [changed, setChanged] = useState<ReadonlySet<number>>(NONE);
  useEffect(() => {
    const previous = before.current;
    before.current = rows;
    if (previous === null || previous === rows) return;
    const fresh = changedRows(previous, rows);
    if (fresh.size === 0) return;
    setChanged(fresh);
    const timer = setTimeout(() => setChanged(NONE), CHANGED_LINE_MS);
    return () => clearTimeout(timer);
  }, [rows]);
  return changed;
}

/**
 * A row's result, which cross fades (`content.swap`) when it reads differently from the last
 * time it was drawn, never on the first draw.
 */
export function SwappedResult(props: { readonly value: string }): ReactNode {
  const element = useRef<HTMLSpanElement>(null);
  const shown = useRef(props.value);
  useLayoutEffect(() => {
    if (shown.current === props.value) return;
    shown.current = props.value;
    const surface = element.current;
    if (surface !== null && typeof surface.animate === "function") {
      void animateSurface(surface, "content.swap");
    }
  }, [props.value]);
  return <span ref={element} data-slot="swapped-result">{props.value}</span>;
}
