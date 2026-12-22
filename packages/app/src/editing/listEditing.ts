/**
 * @module
 * Lists while a text block is edited (#170, ADR-0121): Ctrl+Shift+8 and Ctrl+Shift+7 make the
 * lines the selection touches bulleted or numbered items, or plain lines again when every one is
 * so already. In a list, Tab indents (four levels at most) and Shift+Tab outdents; Enter starts
 * the next item, or ends the list on an empty one; Backspace at an item's start outdents it, then
 * makes it a plain line. "- ", "* ", "1. " and "1) " typed at a plain line's start make it an item,
 * and Ctrl+Z right after puts the characters back. "[] " makes a checklist item, and a press on
 * a checklist item's box turns it on or off (#1740). Each is one step of the field's undo.
 */
import { EditorSelection, type EditorState, type Extension, Prec } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { codemirrorNow } from "../codemirror/host.ts";
import { type ListStyle, MAX_INDENT } from "@notorious/model/blocks";
import { changeLines, itemAt, LEVEL_EM, lineExtensions, sameList } from "./lineField.ts";
import type { LineFormat } from "@notorious/model/blocks";

/**
 * One undo step of its own, as a list change is.
 */
function ownStep() {
  return { annotations: codemirrorNow().commands.isolateHistory.of("full"), userEvent: "format" };
}

/**
 * The first and last line (from 0) the selection touches.
 */
function selectedLines(state: EditorState): { readonly first: number; readonly last: number } {
  const { from, to } = state.selection.main;
  return { first: state.doc.lineAt(from).number - 1, last: state.doc.lineAt(to).number - 1 };
}

/**
 * The change Ctrl+Shift+8 (bullet), Ctrl+Shift+7 (ordered) or the Checklist button (check) makes:
 * every line the selection touches made a `list` item, keeping its indent, or plain lines again
 * when every one is a `list` item already. A checklist line already done stays done (#1740).
 */
export function toggleList(state: EditorState, list: ListStyle): TransactionSpec {
  const { first, last } = selectedLines(state);
  const lines = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  const items = lines.map((line) => itemAt(state, state.doc.line(line + 1).from));
  if (items.every((item) => sameList(item?.list, list))) {
    const from = state.doc.line(first + 1).from;
    const to = state.doc.line(last + 1).from;
    return { ...ownStep(), effects: changeLines.of({ from, to, list: null }) };
  }
  // One effect for each line, so a done checklist line keeps its state under a Checklist press.
  const effects = lines.map((line, index) => {
    const from = state.doc.line(line + 1).from;
    const kept = list === "check" && items[index]?.list === "checked" ? "checked" : list;
    return changeLines.of({ from, to: from, list: kept });
  });
  return { ...ownStep(), effects };
}

/**
 * The change Tab (one level in) or Shift+Tab (one level out) makes to the list items the
 * selection touches, each kept between level 0 and 4; null when the line the selection starts on
 * is no list item, so the key does what the field does with it.
 */
export function indentItems(state: EditorState, step: 1 | -1): TransactionSpec | null {
  const { first, last } = selectedLines(state);
  if (itemAt(state, state.doc.line(first + 1).from) === null) return null;
  const effects = [];
  for (let line = first; line <= last; line++) {
    const from = state.doc.line(line + 1).from;
    const item = itemAt(state, from);
    if (item === null) continue;
    const indent = Math.min(MAX_INDENT, Math.max(0, item.indent + step));
    if (indent !== item.indent) {
      effects.push(changeLines.of({ from, to: from, list: item.list, indent }));
    }
  }
  return { ...ownStep(), effects };
}

/**
 * What Enter does in a list item with nothing selected: on an empty item, the list ends there
 * (the line made plain); elsewhere the line breaks and the new line is an item like it. Null
 * outside a list, or with text selected, so Enter does what the field does.
 */
export function enterInList(state: EditorState): TransactionSpec | null {
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const item = itemAt(state, selection.head);
  if (item === null) return null;
  const line = state.doc.lineAt(selection.head);
  if (line.length === 0) {
    return {
      ...ownStep(),
      effects: changeLines.of({ from: line.from, to: line.from, list: null }),
    };
  }
  const at = selection.head + 1;
  return {
    changes: { from: selection.head, insert: "\n" },
    // The next line of a done checklist item is an open one.
    effects: changeLines.of({
      from: at,
      to: at,
      list: item.list === "checked" ? "check" : item.list,
      indent: item.indent,
    }),
    selection: EditorSelection.cursor(at),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/**
 * What Backspace does at the start of a list item with nothing selected: an indented item comes
 * out one level, an item at the first level becomes a plain line; its text stays. Null anywhere
 * else, so Backspace deletes as it does.
 */
export function backspaceInList(state: EditorState): TransactionSpec | null {
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const line = state.doc.lineAt(selection.head);
  const item = selection.head === line.from ? itemAt(state, line.from) : null;
  if (item === null) return null;
  const change = item.indent > 0
    ? { from: line.from, to: line.from, list: item.list, indent: item.indent - 1 }
    : { from: line.from, to: line.from, list: null };
  return { ...ownStep(), effects: changeLines.of(change) };
}

/**
 * The characters that start a list when typed at a plain line's start and followed by a space.
 */
const MARKERS: ReadonlyMap<string, ListStyle> = new Map([
  ["-", "bullet"],
  ["*", "bullet"],
  ["1.", "ordered"],
  ["1)", "ordered"],
  ["[]", "check"],
  ["[ ]", "check"],
]);

/**
 * What a space just typed after a list marker at a plain line's start does: the marker and the
 * space go and the line becomes an item, as a step of its own, so Ctrl+Z puts the characters
 * back. Null when the caret is anywhere else.
 */
export function autoformat(state: EditorState): TransactionSpec | null {
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const line = state.doc.lineAt(selection.head);
  const typed = state.doc.sliceString(line.from, selection.head);
  if (!typed.endsWith(" ") || itemAt(state, line.from) !== null) return null;
  const list = MARKERS.get(typed.slice(0, -1));
  if (list === undefined) return null;
  return {
    changes: { from: line.from, to: selection.head },
    effects: changeLines.of({ from: line.from, to: line.from, list }),
    selection: EditorSelection.cursor(line.from),
    annotations: codemirrorNow().commands.isolateHistory.of("before"),
    userEvent: "format",
  };
}

/**
 * The list a press on a checklist item's box turns it into: a done item open, an open one done.
 */
const FLIPPED: ReadonlyMap<string, ListStyle> = new Map([
  ["check", "checked"],
  ["checked", "check"],
]);

/**
 * The change a press at `x` on the line `line` makes when it lands on a checklist item's box: the
 * item flipped between open and done, one step of the field's undo; null for any other press, so
 * the field takes it as it does. The box is the marker drawn before the text, one level's width
 * wide, `em` the line's type size.
 */
export function pressOnBox(
  state: EditorState,
  line: { readonly position: number; readonly left: number; readonly em: number },
  x: number,
): TransactionSpec | null {
  const item = itemAt(state, line.position);
  const flipped = item === null ? undefined : FLIPPED.get(item.list);
  if (item === null || flipped === undefined) return null;
  const start = line.left + item.indent * LEVEL_EM * line.em;
  // Written so that a position that is no number is no press on the box.
  if (!(x >= start && x <= start + LEVEL_EM * line.em)) return null;
  const from = state.doc.lineAt(line.position).from;
  return { ...ownStep(), effects: changeLines.of({ from, to: from, list: flipped }) };
}

/**
 * Runs a list change on a view when there is one, answering whether the key was taken.
 */
function run(view: EditorView, change: TransactionSpec | null): boolean {
  if (change === null) return false;
  view.dispatch(change);
  return true;
}

/**
 * The extensions of a field that takes lists, opened on `lines`: the lines themselves, the list
 * keys and the markers that start a list.
 */
export function listExtensions(lines: readonly LineFormat[]): Extension {
  const { keymap, EditorView } = codemirrorNow().view;
  // The list keys, ahead of the field's own Tab, Enter and Backspace; keys during an input
  // method's composition are the composition's.
  const keys = Prec.high(keymap.of([
    { key: "Tab", run: (view) => !view.composing && run(view, indentItems(view.state, 1)) },
    { key: "Shift-Tab", run: (view) => !view.composing && run(view, indentItems(view.state, -1)) },
    { key: "Enter", run: (view) => !view.composing && run(view, enterInList(view.state)) },
    { key: "Backspace", run: (view) => !view.composing && run(view, backspaceInList(view.state)) },
  ]));
  // A space typed after a list marker at a line's start: the space goes in as typed, then the
  // marker becomes the line's list as a step of its own.
  const markers = EditorView.inputHandler.of((view, _from, _to, text, insert) => {
    if (text !== " " || view.composing) return false;
    view.dispatch(insert());
    const change = autoformat(view.state);
    if (change !== null) view.dispatch(change);
    return true;
  });
  // A press on a checklist item's box, which is drawn before the line's text, flips the item.
  const boxes = EditorView.domEventHandlers({
    mousedown: (event, view) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.classList.contains("cm-list-item")) {
        return false;
      }
      const box = target.getBoundingClientRect();
      const em = Number.parseFloat(getComputedStyle(target).fontSize);
      const change = pressOnBox(
        view.state,
        { position: view.posAtDOM(target), left: box.left, em },
        event.clientX,
      );
      if (change === null) return false;
      event.preventDefault();
      view.dispatch(change);
      return true;
    },
  });
  return [lineExtensions(lines), keys, markers, boxes];
}
