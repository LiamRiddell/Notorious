/**
 * @module
 * What the text being edited holds where the person is (#203), as the context toolbar's `text`
 * sections show it: each mark the field takes on, off or mixed over the selection (`mixed` for a
 * partly bold run, drawn half filled with `aria-pressed="mixed"`), or at a caret for the text
 * typed next; the color and the highlight there (#211); whether the lines it touches are list
 * items; and in a note, its Markdown. Read from the field's own state once per change of it, and
 * compared by value, so typing that changes no format leaves the toolbar as it was.
 *
 * ```mermaid
 * flowchart LR
 *   FIELD["The field's state"] --> MARKS["markCoverage per mark"]
 *   FIELD --> COLORS["markValue: color, highlight"]
 *   COLORS --> TEXT
 *   FIELD --> LISTS["listsIn"]
 *   FIELD --> MARKDOWN["markdownFormatsOf, a note's text"]
 *   MARKS & LISTS & MARKDOWN --> TEXT["EditedText"]
 *   TEXT -->|"sameEditedText: the same object"| BAR["The toolbar's text sections"]
 * ```
 */
import type { EditorState } from "@codemirror/state";
import type { InlineMark } from "@notorious/model/blocks";
import type {
  EditedText,
  EditField,
  FieldBehavior,
  FormatState,
} from "../blocks/shared/contract.ts";
import { markCoverage, markValue } from "./markField.ts";
import { listsIn } from "./lineField.ts";
import { markdownFormatsOf } from "./markdownFormats.ts";

/**
 * Whether `mark` is on over every range of the selection, off over every one, or mixed: a caret
 * reads what the next typed text takes.
 */
export function markState(state: EditorState, mark: InlineMark): FormatState {
  let on = false;
  let off = false;
  for (const range of state.selection.ranges) {
    const coverage = markCoverage(state, mark, range.from, range.to);
    if (coverage === "mixed") return "mixed";
    if (coverage) on = true;
    else off = true;
  }
  if (on && off) return "mixed";
  return on;
}

/**
 * The marks that hold a color, which the toolbar shows by their value (#211).
 */
const COLORED: readonly ("color" | "highlight")[] = Object.freeze(["color", "highlight"]);

/**
 * The value `mark` holds over every range of the selection: the one color they all hold, null
 * when none holds it, `mixed` otherwise.
 */
export function colorState(state: EditorState, mark: "color" | "highlight"): string | null {
  let shown: string | null | undefined;
  for (const range of state.selection.ranges) {
    const value = markValue(state, mark, range.from, range.to);
    if (shown !== undefined && shown !== value) return "mixed";
    shown = value;
  }
  return shown ?? null;
}

/**
 * The colors a field shows where its selection is, for the color marks it takes; undefined for a
 * field that takes neither.
 */
function colorsOf(
  state: EditorState,
  behavior: FieldBehavior,
): Partial<Record<"color" | "highlight", string | null>> | undefined {
  const taken = COLORED.filter((mark) => behavior.marks?.includes(mark) === true);
  if (taken.length === 0) return undefined;
  const colors: Partial<Record<"color" | "highlight", string | null>> = {};
  for (const mark of taken) colors[mark] = colorState(state, mark);
  return colors;
}

/**
 * What a field holds where its selection is, by what the field takes.
 */
export function editedTextOf(
  state: EditorState,
  field: EditField,
  behavior: FieldBehavior,
): EditedText {
  const marks: Partial<Record<InlineMark, FormatState>> = {};
  for (const mark of behavior.marks ?? []) marks[mark] = markState(state, mark);
  const { from, to } = state.selection.main;
  const colors = colorsOf(state, behavior);
  return {
    field,
    marks,
    ...(colors === undefined ? {} : { colors }),
    ...(behavior.lists === true ? { lists: listsIn(state, from, to) } : {}),
    ...(behavior.markdown === true ? { markdown: markdownFormatsOf(state) } : {}),
  };
}

/**
 * Whether two plain records of formats hold the same values under the same keys.
 */
function sameRecord(one: object | undefined, other: object | undefined): boolean {
  if (one === undefined || other === undefined) return one === other;
  const keys = Object.keys(one);
  if (keys.length !== Object.keys(other).length) return false;
  return keys.every((key) =>
    Object.hasOwn(other, key) && Object.is(Reflect.get(one, key), Reflect.get(other, key))
  );
}

/**
 * Whether two readings of a field's formats are the same, so the toolbar keeps the first.
 */
export function sameEditedText(one: EditedText | null, other: EditedText | null): boolean {
  if (one === null || other === null) return one === other;
  return one.field === other.field && sameRecord(one.marks, other.marks) &&
    sameRecord(one.colors, other.colors) && sameRecord(one.lists, other.lists) &&
    sameRecord(one.markdown, other.markdown);
}
