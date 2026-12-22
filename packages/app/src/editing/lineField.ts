/**
 * @module
 * A text block's list lines in its editor (#170, ADR-0121), held as the board holds them: the
 * first line's format apart, and every other line's on the line break that starts it, so a line
 * break typed or pasted starts a plain line unless it says otherwise, and one taken away takes its
 * line's format with it. Each list line is drawn indented, after its bullet or number. A list
 * format set or taken away is a step of the field's undo, and undoing a deletion puts back the
 * formats of the lines it took.
 */
import {
  type ChangeDesc,
  type EditorState,
  type Extension,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import { codemirrorNow } from "../codemirror/host.ts";
import {
  type LineFormat,
  lineFormat,
  listMarker,
  type ListStyle,
  MAX_INDENT,
  numberedItems,
} from "@notorious/model/blocks";
import type { FormatState, ListFormats } from "../blocks/shared/contract.ts";

/**
 * A list item's format: its list and how many levels it is indented.
 */
export interface ItemFormat {
  readonly list: ListStyle;
  readonly indent: number;
}

/**
 * A line break that starts a list item, where it is now.
 */
interface ItemBreak extends ItemFormat {
  readonly at: number;
}

/**
 * The list lines of a field: the first line's format, and the line breaks that start the others.
 */
interface LineState {
  readonly first: ItemFormat | null;
  readonly breaks: readonly ItemBreak[];
}

/**
 * Sets the lines `from` up to `to` touch (both ends counted, in the text after the transaction)
 * as `list` items, at `indent` or each at its own, or plain lines with `list` null.
 */
export interface LineChange {
  readonly from: number;
  readonly to: number;
  readonly list: ListStyle | null;
  readonly indent?: number;
}

/**
 * Sets a run of lines' list format.
 */
export const changeLines = StateEffect.define<LineChange>({
  map: (change, changes) => ({
    ...change,
    from: changes.mapPos(change.from, 1),
    to: Math.max(changes.mapPos(change.from, 1), changes.mapPos(change.to, -1)),
  }),
});

/**
 * Lays in the board's lines whole: someone else's change.
 */
export const replaceLines = StateEffect.define<readonly LineFormat[]>();

/**
 * No lists.
 */
const NO_LINES: LineState = { first: null, breaks: [] };

/**
 * A field's lines from the board's line formats.
 */
function stateOf(lines: readonly LineFormat[], content: Text): LineState {
  let first: ItemFormat | null = null;
  const breaks: ItemBreak[] = [];
  for (const format of lines) {
    const item = { list: format.list, indent: format.indent ?? 0 };
    if (format.line === 0) first = item;
    else if (format.line < content.lines) {
      breaks.push({ ...item, at: content.line(format.line + 1).from - 1 });
    }
  }
  return { first, breaks: breaks.sort((left, right) => left.at - right.at) };
}

/**
 * The line breaks still there after a change, where they are now: a line break replaced or taken
 * away is gone with its line's format.
 */
function mappedBreaks(
  breaks: readonly ItemBreak[],
  changes: ChangeDesc,
  content: Text,
): ItemBreak[] {
  return breaks.flatMap((item) => {
    const start = changes.mapPos(item.at, 1);
    const end = changes.mapPos(item.at + 1, -1);
    if (end - start !== 1 || content.sliceString(start, end) !== "\n") return [];
    return [{ ...item, at: start }];
  });
}

/**
 * Each line's format in a field, from line 0, null for a plain line: read once for a whole run.
 */
function formatsOf(
  state: LineState,
  content: Text,
  first = 0,
  last = content.lines - 1,
): (ItemFormat | null)[] {
  const byBreak = new Map(state.breaks.map((item) => [item.at, item]));
  const formats: (ItemFormat | null)[] = [];
  for (let line = first; line <= last; line++) {
    formats.push(line === 0 ? state.first : byBreak.get(content.line(line + 1).from - 1) ?? null);
  }
  return formats;
}

/**
 * The format of line `line` (from 0) of a field, or null for a plain line.
 */
function formatAt(state: LineState, content: Text, line: number): ItemFormat | null {
  return formatsOf(state, content, line, line)[0] ?? null;
}

/**
 * `state` with one change of a run of lines' format.
 */
function withChange(state: LineState, change: LineChange, content: Text): LineState {
  const first = content.lineAt(Math.min(Math.max(change.from, 0), content.length)).number - 1;
  const last =
    content.lineAt(Math.min(Math.max(change.to, change.from, 0), content.length)).number - 1;
  let head = state.first;
  const touched = new Set<number>();
  const set: ItemBreak[] = [];
  const owns = formatsOf(state, content, first, last);
  for (let line = first; line <= last; line++) {
    const own = owns[line - first] ?? null;
    const item = change.list === null ? null : {
      list: change.list,
      indent: Math.min(MAX_INDENT, Math.max(0, change.indent ?? own?.indent ?? 0)),
    };
    if (line === 0) {
      head = item;
      continue;
    }
    const at = content.line(line + 1).from - 1;
    touched.add(at);
    if (item !== null) set.push({ ...item, at });
  }
  const kept = state.breaks.filter((item) => !touched.has(item.at));
  return { first: head, breaks: [...kept, ...set].sort((left, right) => left.at - right.at) };
}

/**
 * The list lines of a field: moved with each change, set by the line effects.
 */
export const lineField = StateField.define<LineState>({
  create: () => NO_LINES,
  update(state, transaction) {
    let next = transaction.docChanged
      ? { ...state, breaks: mappedBreaks(state.breaks, transaction.changes, transaction.newDoc) }
      : state;
    for (const effect of transaction.effects) {
      if (effect.is(replaceLines)) next = stateOf(effect.value, transaction.newDoc);
      else if (effect.is(changeLines)) next = withChange(next, effect.value, transaction.newDoc);
    }
    return next;
  },
});

/**
 * A field's lines as the board names them: each list line by its number, from 0.
 */
export function linesOf(state: EditorState): LineFormat[] {
  const lines = state.field(lineField, false);
  if (lines === undefined) return [];
  const formats: LineFormat[] = [];
  if (lines.first !== null) formats.push(lineFormat(0, lines.first.list, lines.first.indent));
  for (const item of lines.breaks) {
    formats.push(lineFormat(state.doc.lineAt(item.at + 1).number - 1, item.list, item.indent));
  }
  return formats;
}

/**
 * The list format of the line `position` is on, or null.
 */
export function itemAt(state: EditorState, position: number): ItemFormat | null {
  const lines = state.field(lineField, false);
  if (lines === undefined) return null;
  return formatAt(lines, state.doc, state.doc.lineAt(position).number - 1);
}

/**
 * Whether a line's list is `wanted`, an open and a done checklist item being one list (#1740).
 */
export function sameList(list: ListStyle | undefined, wanted: ListStyle): boolean {
  if (list === undefined) return false;
  const checklist = (style: ListStyle) => style === "check" || style === "checked";
  return checklist(wanted) ? checklist(list) : list === wanted;
}

/**
 * Whether the lines `from` up to `to` touch are bulleted, numbered or checklist items, as the
 * toolbar's list toggles show it (#203): each on when every line is one, off when none is, mixed
 * in between. The lines' formats are read once for the whole run.
 */
export function listsIn(state: EditorState, from: number, to: number): ListFormats {
  const lines = state.field(lineField, false);
  if (lines === undefined) return { bullet: false, ordered: false, check: false };
  const content = state.doc;
  const first = content.lineAt(Math.min(Math.max(from, 0), content.length)).number - 1;
  const last = content.lineAt(Math.min(Math.max(to, from, 0), content.length)).number - 1;
  const formats = formatsOf(lines, content, first, last);
  const count = (list: ListStyle) =>
    formats.filter((format) => sameList(format?.list, list)).length;
  const stateOf = (found: number): FormatState =>
    found === 0 ? false : found === formats.length ? true : "mixed";
  return {
    bullet: stateOf(count("bullet")),
    ordered: stateOf(count("ordered")),
    check: stateOf(count("check")),
  };
}

/**
 * How far one level indents a list item, in the text's own size.
 */
export const LEVEL_EM = 1.5;

/**
 * The decorations that draw a field's list lines: each indented by its level, its bullet or
 * number drawn before it from the line's `data-marker`, never part of its text.
 */
function drawnLines(state: EditorState): DecorationSet {
  const { Decoration } = codemirrorNow().view;
  const lines = state.field(lineField, false);
  if (lines === undefined || (lines.first === null && lines.breaks.length === 0)) {
    return Decoration.none;
  }
  const content = state.doc;
  const items = numberedItems(formatsOf(lines, content));
  const ranges = items.flatMap((item, line) => {
    if (item === null) return [];
    const from = content.line(line + 1).from;
    const padding = `padding-left: ${(item.indent + 1) * LEVEL_EM}em`;
    const attributes = {
      class: "cm-list-item",
      style: padding,
      "data-marker": listMarker(item),
      "data-list": item.list,
    };
    return [Decoration.line({ attributes }).range(from)];
  });
  return Decoration.set(ranges, true);
}

/**
 * The effects that put back what a transaction's line changes and deletions took: before each
 * line change, the formats of the lines it set as they were; for each deletion, the formats of the
 * lines whose line breaks it took, which the undo puts back with the text.
 */
function undoneLines(transaction: Transaction): readonly StateEffect<LineChange>[] {
  const before = transaction.startState.field(lineField, false);
  if (before === undefined) return [];
  const content = transaction.startState.doc;
  const back = transaction.changes.invertedDesc;
  const restores: StateEffect<LineChange>[] = [];
  // One line as it was; a plain line a deletion took is left out, as there is nothing to put back.
  const restore = (line: number, always: boolean) => {
    const format = formatAt(before, content, line);
    if (format === null && !always) return;
    const from = content.line(line + 1).from;
    restores.push(
      changeLines.of({ from, to: from, list: format?.list ?? null, indent: format?.indent ?? 0 }),
    );
  };
  for (const effect of transaction.effects) {
    if (!effect.is(changeLines)) continue;
    // Given in the new text; read back where it stood in the old one.
    const from = Math.min(back.mapPos(effect.value.from, -1), content.length);
    const to = Math.min(Math.max(from, back.mapPos(effect.value.to, 1)), content.length);
    for (let line = content.lineAt(from).number - 1; line < content.lineAt(to).number; line++) {
      restore(line, true);
    }
  }
  transaction.changes.iterChanges((fromA, toA) => {
    if (toA <= fromA) return;
    for (let line = content.lineAt(fromA).number; line < content.lineAt(toA).number; line++) {
      restore(line, false);
    }
  });
  return restores;
}

/**
 * The extensions that hold a field's list lines, opened on `lines`: the lines, their drawing (the
 * marker in the space the indent leaves) and their undo. CodeMirror's view and commands are in
 * hand by the time a field is made (ADR-0167), so they are read then.
 */
export function lineExtensions(lines: readonly LineFormat[]): Extension {
  const { view, commands } = codemirrorNow();
  return [
    lineField.init((state) => stateOf(lines, state.doc)),
    view.EditorView.decorations.compute([lineField], (state) => drawnLines(state)),
    commands.invertedEffects.of(undoneLines),
    view.EditorView.baseTheme({
      ".cm-list-item::before": {
        content: "attr(data-marker)",
        display: "inline-block",
        width: `${LEVEL_EM}em`,
        marginInlineStart: `-${LEVEL_EM}em`,
        textAlign: "center",
        fontVariantNumeric: "tabular-nums",
        userSelect: "none",
      },
      // A checklist item's box takes a press (#1740).
      ".cm-list-item[data-list=check]::before, .cm-list-item[data-list=checked]::before": {
        cursor: "pointer",
      },
      ".cm-list-item[data-list=checked]": {
        textDecoration: "line-through",
        opacity: "var(--opacity-secondary)",
      },
    }),
  ];
}

/**
 * Whether a transaction set or took away a list format.
 */
export function changesLines(transaction: Transaction): boolean {
  return transaction.effects.some((effect) => effect.is(changeLines) || effect.is(replaceLines));
}
