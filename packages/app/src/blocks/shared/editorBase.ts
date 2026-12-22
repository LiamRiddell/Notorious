/**
 * @module
 * The CodeMirror setup every kind's fields share (docs/architecture/block-modules.md, What the
 * editor costs inside 16 ms). The extensions are made once, when the module loads; each field
 * gives only its own link, name and behavior through one facet. They hold CodeMirror's history
 * (undone across fields by the session's history), the keys that leave the edit, move between
 * fields and undo, the guards that refuse text a field cannot hold (too long, a broken
 * character) with a note rather than cutting it, and the listener that hands every change to
 * the link.
 */
import { hasLoneSurrogate } from "@notorious/common";
import { EditorState, type Extension, Facet, Prec, type Transaction } from "@codemirror/state";
import { defaultKeymap, history } from "./codemirrorCommands.ts";
import { EditorView, keymap, placeholder } from "./codemirrorView.ts";
import type { EditField, EditLink, FieldBehavior } from "./editingContract.ts";
import { indentLines } from "./indentLines.ts";
import { REMOTE } from "./remoteChange.ts";
import { translate } from "../../language.ts";
import { markExtensions } from "../../editing/markField.ts";
import { linkExtensions } from "../../editing/linkEditing.ts";
import { listExtensions } from "../../editing/listEditing.ts";
import { pasteExtensions } from "../../editing/pasteEditing.ts";
import { hiddenCharacterMarkers } from "./codemirrorParts.ts";
import { slashExtensions } from "../../editing/slashMenu.ts";

export { REMOTE };

/**
 * One field's place in its edit.
 */
export interface FieldConfiguration {
  readonly link: EditLink;
  readonly field: EditField;
  readonly behavior: FieldBehavior;
}

/**
 * The field a CodeMirror view edits, read by the shared keys and guards.
 */
export const fieldConfiguration = Facet.define<FieldConfiguration, FieldConfiguration | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * The field of a view's state, or null outside an edit.
 */
function configurationOf(state: EditorState): FieldConfiguration | null {
  return state.facet(fieldConfiguration);
}

/**
 * Pasted or dropped text as a field takes it: Windows and old Mac line breaks as one line feed,
 * and in a one line field every line break as a space.
 */
export function pastedText(text: string, singleLine: boolean): string {
  const lines = text.replace(/\r\n?/g, "\n");
  return singleLine ? lines.replace(/\n/g, " ") : lines;
}

/**
 * The keys of an edit, ahead of CodeMirror's own: Escape and Ctrl or Cmd with Enter leave
 * (Escape during an IME composition only ends the composition), Enter does what the field
 * says, Backspace at the start of an empty field goes back, and undo and redo run across the
 * edit's fields. Tab and Shift+Tab indent a field that indents, make the next block in a field
 * that makes one (Ctrl or Cmd with D as Tab, #205) and otherwise keep the keyboard in the field,
 * and Alt+F10 moves it to the context toolbar (#138).
 */
const EDIT_KEYS = keymap.of([
  {
    key: "Escape",
    run: (view) => {
      if (view.composing) return false;
      configurationOf(view.state)?.link.leave("escape");
      return true;
    },
  },
  {
    key: "Mod-Enter",
    run: (view) => {
      configurationOf(view.state)?.link.leave("commit-key");
      return true;
    },
  },
  { key: "Mod-z", run: (view) => configurationOf(view.state)?.link.undo() ?? false },
  { key: "Mod-Shift-z", run: (view) => configurationOf(view.state)?.link.redo() ?? false },
  { key: "Mod-y", run: (view) => configurationOf(view.state)?.link.redo() ?? false },
  { key: "Enter", run: (view) => enter(view) },
  { key: "Backspace", run: (view) => backToPrevious(view) },
  { key: "Tab", run: (view) => tab(view, 1) },
  { key: "Shift-Tab", run: (view) => tab(view, -1) },
  { key: "Mod-d", run: (view) => nextByKey(view) },
  { key: "Alt-F10", run: (view) => focusToolbar(view) },
]);

/**
 * Tab or Shift+Tab: the lines indented or outdented in a field that indents; the edit ended for
 * the next block to the right or below in a field that makes one (#205); in any other, the key
 * taken, so the keyboard never leaves the edit for the next thing on the page.
 */
function tab(view: EditorView, direction: 1 | -1): boolean {
  const configuration = configurationOf(view.state);
  if (configuration?.behavior.tab === "next") {
    // Keys during an input method's composition are the composition's.
    if (!view.composing) configuration.link.leave(direction === 1 ? "next-right" : "next-below");
    return true;
  }
  if (configuration?.behavior.tab === "child") {
    // Tab adds a mind map child (#166); Shift+Tab moves a node with a parent up a level (#1832) and
    // otherwise keeps the keyboard in the field.
    if (view.composing) return true;
    if (direction === 1) configuration.link.leave("map-child");
    else if (configuration.link.hasMapParent()) configuration.link.leave("map-promote");
    return true;
  }
  if (configuration?.behavior.tab !== "indent") return true;
  const change = indentLines(view.state, direction);
  if (change !== null) view.dispatch(change);
  return true;
}

/**
 * Ctrl or Cmd with D: Tab's next block to the right in a field that makes one (#205, the reference
 * whiteboard's key); in any other, the key goes on as it would.
 */
function nextByKey(view: EditorView): boolean {
  const configuration = configurationOf(view.state);
  if (configuration?.behavior.tab !== "next") return false;
  if (!view.composing) configuration.link.leave("next-right");
  return true;
}

/**
 * Moves the keyboard to the context toolbar shown over the edit, on its one Tab stop; false when
 * none is shown, so the key goes on as it would.
 */
function focusToolbar(view: EditorView): boolean {
  const bar = view.dom.ownerDocument.querySelector("[data-context-toolbar][data-visible='true']");
  const stop = bar?.querySelector("[data-tab-stop]") ?? bar?.querySelector("button");
  if (!(stop instanceof HTMLElement)) return false;
  stop.focus();
  return true;
}

/**
 * Whether a key press belongs to an input method's composition rather than to the edit: the
 * browser says it is composing, reports the key as processed by the input method (key code 229,
 * which Chrome and WebView2 give every key an IME or a dead key takes), or the field is in a
 * composition (#212).
 */
export function belongsToComposition(
  press: { readonly isComposing: boolean; readonly keyCode: number },
  composing: boolean,
): boolean {
  return press.isComposing || press.keyCode === 229 || composing;
}

/**
 * Keys pressed during an IME composition are the composition's: Escape cancels it and never
 * ends the edit, Enter commits it and never leaves. Marking them handled keeps every keymap off
 * them, and the browser still gives them to the composition.
 */
const COMPOSING = Prec.highest(EditorView.domEventHandlers({
  keydown: (event, view) => belongsToComposition(event, view.composing),
}));

/**
 * A composition's end tells the link, which sends what the composition made as one change
 * (#212). CodeMirror reads the composition's last text right after this, before the send.
 */
const COMPOSITION_END = EditorView.domEventObservers({
  compositionend: (_event, view) => {
    const configuration = configurationOf(view.state);
    configuration?.link.compositionEnded(configuration.field);
  },
});

/**
 * Enter in a field: a new line where the field takes one, otherwise the next field or leaving.
 */
function enter(view: EditorView): boolean {
  const configuration = configurationOf(view.state);
  if (configuration === null || configuration.behavior.enter === "newline") return false;
  if (configuration.behavior.enter === "sibling") {
    // A mind map node with a parent makes a sibling (#166); any other takes a new line.
    if (view.composing || !configuration.link.hasMapParent()) return false;
    configuration.link.leave("map-sibling");
    return true;
  }
  if (configuration.behavior.enter === "leave") {
    configuration.link.leave("commit-key");
    return true;
  }
  return configuration.link.move(configuration.field, "next") || true;
}

/**
 * Backspace at the start of an empty field that goes back moves to the field before it.
 */
function backToPrevious(view: EditorView): boolean {
  const configuration = configurationOf(view.state);
  const selection = view.state.selection.main;
  if (configuration === null || !configuration.behavior.backToPrevious) return false;
  if (view.state.doc.length > 0 || !selection.empty) return false;
  return configuration.link.move(configuration.field, "previous");
}

/**
 * Refuses typing or a paste a field cannot hold, saying why, so nothing is silently cut: past
 * its most characters, or with half of a character. Someone else's change always goes in.
 */
const GUARD = EditorState.transactionFilter.of((transaction) => {
  const configuration = configurationOf(transaction.startState);
  if (!transaction.docChanged || configuration === null) return transaction;
  if (transaction.annotation(REMOTE) === true) return transaction;
  const { behavior, link } = configuration;
  const length = transaction.newDoc.length;
  if (length > behavior.maxLength && length > transaction.startState.doc.length) {
    link.refuse(translate("edit.tooLong", { label: behavior.label, max: behavior.maxLength }));
    return [];
  }
  const broken = brokenBy(transaction);
  if (broken === null) return transaction;
  link.refuse(translate(broken === "inserted" ? "edit.brokenInserted" : "edit.brokenCut"));
  return [];
});

/**
 * How a change would leave half of a character made of two UTF-16 units in the text, which the
 * board refuses: `inserted` when the text it adds holds one, `split` when it cuts a character in
 * half (a deletion of one half, or typing between the two), or null when it leaves none. Only
 * the edges of each change are read, and an edge already broken before the change does not
 * count, so text that came in broken can still be mended around.
 */
export function brokenBy(
  transaction: Pick<Transaction, "changes" | "newDoc" | "startState">,
): "inserted" | "split" | null {
  let found: "inserted" | "split" | null = null;
  const before = transaction.startState.doc;
  const after = transaction.newDoc;
  transaction.changes.iterChanges((fromA, toA, fromB, toB, text) => {
    if (found !== null) return;
    if (hasLoneSurrogate(text.toString())) {
      found = "inserted";
      return;
    }
    // One unit either side of the change is enough to see a pair cut at its edges.
    const edgesAfter = after.sliceString(Math.max(0, fromB - 1), Math.min(after.length, toB + 1));
    if (!hasLoneSurrogate(edgesAfter)) return;
    const edgesBefore = before.sliceString(
      Math.max(0, fromA - 1),
      Math.min(before.length, toA + 1),
    );
    if (!hasLoneSurrogate(edgesBefore)) found = "split";
  });
  return found;
}

/**
 * Hands every update to the field's link.
 */
const LISTENER = EditorView.updateListener.of((update) => {
  const configuration = configurationOf(update.state);
  configuration?.link.changed(configuration.field, update);
});

/**
 * Dropped text as the field takes it; a paste is read by the field's paste handler
 * (pasteEditing.ts), which CodeMirror's own paste never reaches.
 */
const PASTE = EditorView.clipboardInputFilter.of((text, state) =>
  pastedText(text, configurationOf(state)?.behavior.singleLine === true)
);

/**
 * A field drawn in its kit part's own type: no padding, no outline, the part's font, color and
 * line height, and a placeholder in the subtle color.
 */
export const PLAIN_LOOK: Extension = EditorView.theme({
  "&": { font: "inherit", color: "inherit", background: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit", overflow: "visible" },
  ".cm-content": { padding: "0", caretColor: "currentColor", minHeight: "1lh" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "var(--subtle-foreground)" },
});

/**
 * The extensions every field shares, made once. Only a line feed breaks a line, so every
 * position in a field is the same position in the board's text.
 */
export const EDITOR_BASE: Extension = [
  EditorState.lineSeparator.of("\n"),
  history(),
  COMPOSING,
  COMPOSITION_END,
  EDIT_KEYS,
  keymap.of(defaultKeymap),
  GUARD,
  LISTENER,
  PASTE,
  EditorView.perLineTextDirection.of(true),
  // Zero-width, direction and control characters drawn as a named dot, never invisibly (#204).
  hiddenCharacterMarkers(),
  // `/` alone on a line opens the menu that turns the block into another kind (#489).
  slashExtensions(configurationOf),
];

/**
 * A field that keeps one line however long it gets: it scrolls sideways under the caret, with
 * no scroll bar drawn, as a frame's name does in its band.
 */
const ONE_LINE_LOOK: Extension = EditorView.theme({
  ".cm-scroller": { overflowX: "auto", overflowY: "hidden", scrollbarWidth: "none" },
});

/**
 * The extensions of one field: the shared ones and the field's own place, name and placeholder.
 */
export function fieldExtensions(
  link: EditLink,
  field: EditField,
  behavior: FieldBehavior,
): Extension {
  return [
    EDITOR_BASE,
    fieldConfiguration.of({ link, field, behavior }),
    placeholder(behavior.placeholder),
    // Paste and copy as the field takes them: formatting kept where it holds marks (#204).
    pasteExtensions(link, behavior),
    // The field says it takes the keyboard, so a scrolling box round it (a sticky's text) has
    // focusable content a keyboard reaches and a checker can see; no new tab stop is added (#3267).
    EditorView.contentAttributes.of({ "aria-label": behavior.label, tabindex: "0" }),
    behavior.wraps ? EditorView.lineWrapping : ONE_LINE_LOOK,
    // A field whose text takes marks draws them and keeps them with its typing (ADR-0121).
    behavior.marks === undefined ? [] : markExtensions(link.initialMarks(field) ?? []),
    // A field that takes links holds the link field's run and makes links as they are typed.
    behavior.marks?.includes("link") === true ? linkExtensions() : [],
    // A field whose lines can be list items draws them and takes the list keys.
    behavior.lists === true ? listExtensions(link.initialLines(field) ?? []) : [],
  ];
}
