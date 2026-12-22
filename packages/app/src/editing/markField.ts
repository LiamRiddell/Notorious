/**
 * @module
 * The marks of a field being edited (#170, ADR-0121): bold, italic, underline, strikethrough,
 * links, colors and highlights as CodeMirror decorations over the text. They move with typing as
 * the board's marks do: bold, italic, underline, color and highlight take in text typed at their
 * end, strikethrough and a link do not. A mark key pressed with nothing selected sets what the
 * text typed next takes, which holds while the person types on and is dropped when the caret moves
 * some other way. Setting or taking away a mark is a step of the field's own undo, and undoing a
 * deletion puts its text back with its marks. The field's marks are read back as runs for the
 * board (`marksOf`).
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+B over a word"] -->|"changeMark"| FIELD["markField: decorations"]
 *   CARET["Ctrl+B at the caret"] -->|"pendMark"| PENDING["pending"]
 *   TYPE["Typing"] -->|"mapped, and pending set over it"| FIELD
 *   BOARD["Someone else's marks"] -->|"replaceMarks"| FIELD
 *   FIELD -->|"marksOf"| RUNS["Runs for the board"]
 * ```
 */
import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import type { Decoration, DecorationSet } from "@codemirror/view";
import { codemirrorNow } from "../codemirror/host.ts";
import {
  EXPANDING_MARKS,
  INLINE_MARKS,
  type InlineMark,
  type MarkValue,
  type TextMark,
} from "@notorious/model/blocks";
import { markCss } from "../blocks/shared/markLook.ts";

/**
 * One mark set over a run, or taken away there with null.
 */
export interface MarkChange {
  readonly from: number;
  readonly to: number;
  readonly mark: InlineMark;
  readonly value: MarkValue | null;
}

/**
 * Sets one mark over a run of the field, or takes it away: a mark key, the toolbar, a link.
 */
export const changeMark = StateEffect.define<MarkChange>({
  map: (change, mapping) => ({
    ...change,
    from: mapping.mapPos(change.from, 1),
    to: mapping.mapPos(change.to, -1),
  }),
});

/**
 * Lays marks into the field whole: the board's, when someone else changed them.
 */
export const replaceMarks = StateEffect.define<readonly TextMark[]>();

/**
 * Sets what the next typed text takes of one mark, with nothing selected: on, its value, or off
 * with null.
 */
export const pendMark = StateEffect.define<{
  readonly mark: InlineMark;
  readonly value: MarkValue | null;
}>();

/**
 * A CSS property's name as a style attribute writes it.
 */
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * The decoration one run of a mark is drawn with, holding the mark and its value. A link's
 * address is its tooltip.
 */
function markDecoration(mark: InlineMark, value: MarkValue): Decoration {
  const style = Object.entries(markCss(mark, value))
    .map(([key, part]) => `${kebab(key)}: ${String(part)}`)
    .join("; ");
  return codemirrorNow().view.Decoration.mark({
    inclusiveEnd: EXPANDING_MARKS.includes(mark),
    attributes: {
      style,
      "data-mark": mark,
      ...(mark === "link" && typeof value === "string" ? { title: value } : {}),
    },
    mark,
    value,
  });
}

/**
 * The mark and the value a decoration holds, or null for one that is not a mark's.
 */
function markOf(decoration: Decoration): { mark: InlineMark; value: MarkValue } | null {
  // CodeMirror's own name for what a decoration was made with, quoted as the style check asks.
  const made: { readonly mark?: unknown; readonly value?: unknown } = decoration["spec"];
  const mark = INLINE_MARKS.find((each) => each === made.mark);
  const value = made.value;
  if (mark === undefined || (value !== true && typeof value !== "string")) return null;
  return { mark, value };
}

/**
 * Decorations for a list of runs, each kept inside a text of `length`.
 */
function decorationsOf(marks: readonly TextMark[], length: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const mark of marks) {
    const from = Math.max(0, Math.min(mark.from, length));
    const to = Math.max(0, Math.min(mark.to, length));
    if (from < to) ranges.push(markDecoration(mark.mark, mark.value ?? true).range(from, to));
  }
  return codemirrorNow().view.Decoration.set(ranges, true);
}

/**
 * `set` with one mark set over a run, or taken away there: every run of that mark the change
 * overlaps is cut back to its parts outside the run.
 */
function withChange(set: DecorationSet, change: MarkChange): DecorationSet {
  const { from, to, mark, value } = change;
  if (from >= to) return set;
  const kept: Range<Decoration>[] = [];
  set.between(from, to, (start, end, decoration) => {
    // A run that only touches the change's ends is left as it is.
    if (markOf(decoration)?.mark !== mark || end <= from || start >= to) return;
    if (start < from) kept.push(decoration.range(start, from));
    if (end > to) kept.push(decoration.range(to, end));
  });
  const add = value === null ? kept : [...kept, markDecoration(mark, value).range(from, to)];
  return set.update({
    filterFrom: from,
    filterTo: to,
    filter: (start, end, decoration) =>
      markOf(decoration)?.mark !== mark || end <= from || start >= to,
    add,
    sort: true,
  });
}

/**
 * The marks a field holds, and those the next typed text takes.
 */
interface MarkState {
  readonly decorations: DecorationSet;
  readonly pending: ReadonlyMap<InlineMark, MarkValue | null>;
}

/**
 * Nothing pending.
 */
const NOTHING_PENDING: ReadonlyMap<InlineMark, MarkValue | null> = new Map();

/**
 * Sets what is pending over every run a typing transaction put in.
 */
function withPending(
  decorations: DecorationSet,
  pending: ReadonlyMap<InlineMark, MarkValue | null>,
  transaction: Transaction,
): DecorationSet {
  let set = decorations;
  transaction.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    for (const [mark, value] of pending) {
      set = withChange(set, { from: fromB, to: toB, mark, value });
    }
  });
  return set;
}

/**
 * The state a field's marks move to with one transaction.
 */
function updatedMarks(state: MarkState, transaction: Transaction): MarkState {
  let decorations = state.decorations.map(transaction.changes);
  let pending = transaction.selection !== undefined && !transaction.docChanged
    ? NOTHING_PENDING
    : state.pending;
  for (const effect of transaction.effects) {
    if (effect.is(replaceMarks)) {
      decorations = decorationsOf(effect.value, transaction.newDoc.length);
    } else if (effect.is(changeMark)) {
      decorations = withChange(decorations, effect.value);
    } else if (effect.is(pendMark)) {
      pending = new Map(pending).set(effect.value.mark, effect.value.value);
    }
  }
  if (pending.size > 0 && transaction.docChanged && transaction.isUserEvent("input")) {
    decorations = withPending(decorations, pending, transaction);
  }
  return decorations === state.decorations && pending === state.pending
    ? state
    : { decorations, pending };
}

/**
 * The field once made. It is made on first use rather than when the module loads, because it is
 * built on CodeMirror's view, which the page brings in when an edit first needs it (ADR-0167).
 */
let markFieldMade: StateField<MarkState> | undefined;

/**
 * The marks of a field: moved with each change, changed by the mark effects, and over typed text
 * set to what is pending. A caret moved without typing drops what is pending. Needs CodeMirror's
 * view to have loaded, which an edit has.
 */
export function markField(): StateField<MarkState> {
  if (markFieldMade !== undefined) return markFieldMade;
  const { Decoration: Decorations, EditorView } = codemirrorNow().view;
  markFieldMade = StateField.define<MarkState>({
    create: () => ({ decorations: Decorations.none, pending: NOTHING_PENDING }),
    update: updatedMarks,
    provide: (field) => EditorView.decorations.from(field, (state) => state.decorations),
  });
  return markFieldMade;
}

/**
 * The runs of a set of decorations, in order of where they start, runs of one mark and value side
 * by side joined.
 */
function runsOf(set: DecorationSet): TextMark[] {
  const marks: TextMark[] = [];
  const open = new Map<InlineMark, number>();
  // Decorations come in order of where they start; one mark never overlaps itself.
  for (const iterator = set.iter(); iterator.value !== null; iterator.next()) {
    const found = markOf(iterator.value);
    if (found === null) continue;
    const index = open.get(found.mark);
    const last = index === undefined ? undefined : marks[index];
    if (last !== undefined && last.to === iterator.from && (last.value ?? true) === found.value) {
      marks[index ?? 0] = { ...last, to: iterator.to };
      continue;
    }
    const { from, to } = iterator;
    open.set(found.mark, marks.length);
    marks.push(
      found.value === true
        ? { from, to, mark: found.mark }
        : { from, to, mark: found.mark, value: found.value },
    );
  }
  return marks;
}

/**
 * A field's marks as runs; none for a field that holds no marks.
 */
export function marksOf(state: EditorState): TextMark[] {
  const field = state.field(markField(), false);
  return field === undefined ? [] : runsOf(field.decorations);
}

/**
 * Whether a mark is on everywhere in `from` up to `to`, or, at a caret, on for the next typed
 * text: what a mark key turns off rather than on.
 */
export function markOn(state: EditorState, mark: InlineMark, from: number, to: number): boolean {
  const field = state.field(markField(), false);
  if (field === undefined) return false;
  if (from === to) {
    const pending = field.pending.get(mark);
    return pending === undefined ? markAtCaret(field.decorations, mark, from) : pending !== null;
  }
  let covered = from;
  field.decorations.between(from, to, (start, end, decoration) => {
    if (markOf(decoration)?.mark !== mark || start > covered) return;
    covered = Math.max(covered, end);
  });
  return covered >= to;
}

/**
 * How much of `from` up to `to` `mark` covers, as the toolbar shows it (#203): all of it, some of
 * it (`mixed`) or none; at a caret, whether the next typed text takes it. Reads only the runs
 * that meet the range.
 */
export function markCoverage(
  state: EditorState,
  mark: InlineMark,
  from: number,
  to: number,
): boolean | "mixed" {
  if (from >= to) return markOn(state, mark, from, from);
  const field = state.field(markField(), false);
  if (field === undefined) return false;
  let covered = from;
  let whole = true;
  let touched = false;
  field.decorations.between(from, to, (start, end, decoration) => {
    if (markOf(decoration)?.mark !== mark || end <= from || start >= to) return;
    touched = true;
    if (start > covered) whole = false;
    covered = Math.max(covered, end);
  });
  if (!touched) return false;
  return whole && covered >= to ? true : "mixed";
}

/**
 * The value `mark` holds over `from` up to `to`, as the toolbar's color controls show it (#211):
 * the one value when runs of it cover all of the range, null when none touches it, `mixed`
 * otherwise; at a caret, the value the next typed text takes. Reads only the runs that meet the
 * range.
 */
export function markValue(
  state: EditorState,
  mark: InlineMark,
  from: number,
  to: number,
): string | null {
  const field = state.field(markField(), false);
  if (field === undefined) return null;
  if (from >= to) return caretValue(field, mark, from);
  const values = new Set<string>();
  let covered = from;
  let whole = true;
  field.decorations.between(from, to, (start, end, decoration) => {
    const found = markOf(decoration);
    if (found?.mark !== mark || end <= from || start >= to) return;
    values.add(String(found.value));
    if (start > covered) whole = false;
    covered = Math.max(covered, end);
  });
  if (values.size === 0) return null;
  const [only] = values;
  return values.size === 1 && whole && covered >= to && only !== undefined ? only : "mixed";
}

/**
 * The value of `mark` the next text typed at `at` takes: what is pending, else the run it is in
 * or at the end of when the mark grows, else null.
 */
function caretValue(field: MarkState, mark: InlineMark, at: number): string | null {
  const pending = field.pending.get(mark);
  if (pending !== undefined) return pending === null ? null : String(pending);
  let value: string | null = null;
  field.decorations.between(Math.max(0, at - 1), at, (start, end, decoration) => {
    const found = markOf(decoration);
    if (found?.mark !== mark) return;
    if (start < at && (end > at || (end === at && EXPANDING_MARKS.includes(mark)))) {
      value = String(found.value);
    }
  });
  return value;
}

/**
 * Whether text typed at `at` takes `mark`: inside a run of it, or at the end of one that grows.
 */
function markAtCaret(set: DecorationSet, mark: InlineMark, at: number): boolean {
  let on = false;
  set.between(Math.max(0, at - 1), at, (start, end, decoration) => {
    if (markOf(decoration)?.mark !== mark) return;
    if (start < at && (end > at || (end === at && EXPANDING_MARKS.includes(mark)))) on = true;
  });
  return on;
}

/**
 * The effects that put back what a transaction's mark changes and deletions took: before each mark
 * change, the mark as it was over its run; for each deletion, the marks of the text it deleted,
 * which the undo puts back with the text, exactly, whatever the runs around it would lend.
 */
function undoneMarks(transaction: Transaction): readonly StateEffect<MarkChange>[] {
  const before = transaction.startState.field(markField(), false);
  if (before === undefined) return [];
  const restores: StateEffect<MarkChange>[] = [];
  // A mark set with a change to the text (a link typed in, #170) is given in the new text; it is
  // read back where it stood in the old one, where the undo puts it.
  const back = transaction.changes.invertedDesc;
  for (const effect of transaction.effects) {
    if (!effect.is(changeMark)) continue;
    const from = back.mapPos(effect.value.from, 1);
    const to = Math.max(from, back.mapPos(effect.value.to, -1));
    restores.push(...asBefore(before.decorations, { ...effect.value, from, to }, true));
  }
  transaction.changes.iterChanges((fromA, toA) => {
    if (toA <= fromA) return;
    for (const mark of INLINE_MARKS) {
      restores.push(...asBefore(before.decorations, { from: fromA, to: toA, mark, value: null }));
    }
  });
  return restores;
}

/**
 * The effects that set one mark back over a run as `set` holds it: taken away over the whole run,
 * then set over each piece of it that held it. None when the mark is nowhere near the run, unless
 * `always`, for the undo of a mark change, which is a step even where there was nothing.
 */
function asBefore(
  set: DecorationSet,
  change: MarkChange,
  always = false,
): StateEffect<MarkChange>[] {
  const pieces: MarkChange[] = [];
  let near = false;
  set.between(change.from, change.to, (start, end, decoration) => {
    const found = markOf(decoration);
    if (found?.mark !== change.mark) return;
    near = true;
    const from = Math.max(start, change.from);
    const to = Math.min(end, change.to);
    if (from < to) pieces.push({ from, to, mark: change.mark, value: found.value });
  });
  if (!near && !always) return [];
  return [{ ...change, value: null }, ...pieces].map((piece) => changeMark.of(piece));
}

/**
 * The extensions that hold a field's marks, opened on `marks`.
 */
export function markExtensions(marks: readonly TextMark[]): Extension {
  return [
    markField().init((state) => ({
      decorations: decorationsOf(marks, state.doc.length),
      pending: NOTHING_PENDING,
    })),
    codemirrorNow().commands.invertedEffects.of(undoneMarks),
  ];
}

/**
 * Whether a transaction set or took away a mark by an effect, which goes to the board as a
 * format beside the typing.
 */
export function changesMarks(transaction: Transaction): boolean {
  return transaction.effects.some((effect) => effect.is(changeMark));
}
