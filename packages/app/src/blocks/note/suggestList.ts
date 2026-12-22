/**
 * @module
 * The words a note's editor offers as a word is typed (ADR-0161): a name the note defines on a
 * line above, one of Solve's functions, a unit, or another word Solve reads. As a word is typed
 * the editor asks the note's Solve worker, through the core, for the words that start with it,
 * and lists them under the caret, drawn as the kit draws a note's autocomplete (its Menu at size
 * sm). The list narrows at once as more of the word is typed, and the worker's answer for the
 * longer word replaces it when it comes.
 *
 * The keys, while the list is open: Down and Up move through it, Enter and Tab put the chosen
 * word in place of the one typed, and Escape closes the list and nothing else, so the edit stays
 * open. A click on a word puts it in too. With the list closed every key does what it always does.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Closed
 *   Closed --> Open: a word typed, and words come back
 *   Open --> Open: more typed (narrowed), Down, Up
 *   Open --> Closed: Enter, Tab, a click (word put in), Escape, the caret leaves the word
 * ```
 */
import { isCodeOf } from "@notorious/validation/errors";
import {
  type EditorState,
  type Extension,
  Prec,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import type { Tooltip, TooltipView, ViewUpdate } from "@codemirror/view";
// An editor part of the second script (`codemirror/editorParts.ts`, #1174): it takes CodeMirror's
// view directly, and the note's editor takes it from `blocks/shared/codemirrorParts.ts`.
import { type EditorView, keymap, showTooltip, ViewPlugin } from "@codemirror/view";
import type { AskWords, Suggestion } from "./suggestWords.ts";

/**
 * The list while it is open: where the word being typed starts in the note, the words offered
 * for it, and the one chosen.
 */
export interface OpenList {
  readonly from: number;
  readonly words: readonly Suggestion[];
  readonly chosen: number;
}

/**
 * The end of a word: letters, digits and underscores, as Solve's names are spelled.
 */
const WORD_END = /[\p{L}\p{N}_]+$/u;

/**
 * The word being typed at `caret` on a line that starts at `lineFrom`: where it starts in the
 * note and the word itself; null after no word.
 */
export function wordAt(
  lineText: string,
  lineFrom: number,
  caret: number,
): { readonly from: number; readonly word: string } | null {
  const before = lineText.slice(0, Math.max(0, caret - lineFrom));
  const word = WORD_END.exec(before);
  return word === null ? null : { from: lineFrom + before.length - word[0].length, word: word[0] };
}

/**
 * The words of `words` that still start with `word`, as more of it is typed, and not the word
 * itself, the one chosen kept where it is still there.
 */
export function narrowed(list: OpenList, from: number, word: string): OpenList | null {
  const typed = word.toLowerCase();
  const chosen = list.words[list.chosen]?.label;
  const words = list.words.filter((each) =>
    each.label !== word && each.label.toLowerCase().startsWith(typed)
  );
  if (words.length === 0) return null;
  const kept = words.findIndex((each) => each.label === chosen);
  return { from, words, chosen: Math.max(0, kept) };
}

/**
 * Opens the list with an answer, moves the choice, or closes it.
 */
const SHOW = StateEffect.define<OpenList>();
const CHOOSE = StateEffect.define<number>();
const CLOSE = StateEffect.define<null>();

/**
 * The effect that opens the list with `list`, as an answer does; an empty list closes it.
 */
export function showList(list: OpenList): StateEffect<OpenList> {
  return SHOW.of(list);
}

/**
 * The effect that moves the choice to word `index`, round the ends.
 */
export function chooseWord(index: number): StateEffect<number> {
  return CHOOSE.of(index);
}

/**
 * The list as the text changes: kept and narrowed while the caret stays in the word it is for,
 * closed once it leaves.
 */
function listAfterEdit(list: OpenList, state: EditorState): OpenList | null {
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const line = state.doc.lineAt(selection.head);
  const at = wordAt(line.text, line.from, selection.head);
  return at === null || at.from !== list.from ? null : narrowed(list, at.from, at.word);
}

/**
 * The open list, or null.
 */
export const suggestionList = StateField.define<OpenList | null>({
  create: () => null,
  update(list, transaction) {
    let next = list;
    if (next !== null && (transaction.docChanged || transaction.selection !== undefined)) {
      next = listAfterEdit(
        { ...next, from: transaction.changes.mapPos(next.from) },
        transaction.state,
      );
    }
    for (const effect of transaction.effects) {
      if (effect.is(SHOW)) next = effect.value.words.length === 0 ? null : effect.value;
      if (effect.is(CLOSE)) next = null;
      if (effect.is(CHOOSE) && next !== null) {
        const count = next.words.length;
        next = { ...next, chosen: ((effect.value % count) + count) % count };
      }
    }
    return next;
  },
  provide: (field) => showTooltip.from(field, (list) => (list === null ? null : tooltipOf(list))),
});

/**
 * The change that puts word `index` of the open list (the chosen one by default) in place of the
 * word typed, up to the caret, and closes the list; null when the list is closed.
 */
export function acceptance(state: EditorState, index?: number): Transaction | null {
  const list = state.field(suggestionList, false) ?? null;
  const word = list?.words[index ?? list.chosen];
  if (list === null || word === undefined) return null;
  return state.update({
    changes: { from: list.from, to: state.selection.main.head, insert: word.label },
    // The word as the note holds it: a line break in it counts as the note counts one.
    selection: { anchor: list.from + state.toText(word.label).length },
    effects: CLOSE.of(null),
    userEvent: "input.complete",
  });
}

/**
 * Puts word `index` of the open list in place of the word typed. False when the list is closed,
 * so the key goes on as it would.
 */
function accept(view: EditorView, index?: number): boolean {
  const change = acceptance(view.state, index);
  if (change === null) return false;
  view.dispatch(change);
  return true;
}

/**
 * Moves the choice by `step`, round the ends. False when the list is closed.
 */
function move(view: EditorView, step: number): boolean {
  const list = view.state.field(suggestionList, false) ?? null;
  if (list === null) return false;
  view.dispatch({ effects: CHOOSE.of(list.chosen + step) });
  return true;
}

/**
 * Closes the list. False when it is closed, so Escape goes on to end the edit.
 */
function close(view: EditorView): boolean {
  if ((view.state.field(suggestionList, false) ?? null) === null) return false;
  view.dispatch({ effects: CLOSE.of(null) });
  return true;
}

/**
 * The list's keys, ahead of the edit's own.
 */
const LIST_KEYS = Prec.highest(keymap.of([
  { key: "ArrowDown", run: (view) => move(view, 1) },
  { key: "ArrowUp", run: (view) => move(view, -1) },
  { key: "Enter", run: (view) => accept(view) },
  { key: "Tab", run: (view) => accept(view) },
  { key: "Escape", run: (view) => close(view) },
]));

/**
 * The words drawn under the caret, where the word typed starts.
 */
function tooltipOf(list: OpenList): Tooltip {
  return { pos: list.from, above: false, create: (view) => listView(view, list) };
}

/**
 * The list as a listbox: the kit styles the note editor's `cm-tooltip-autocomplete` as its Menu
 * at size sm. It draws again as the list narrows or the choice moves.
 */
function listView(view: EditorView, list: OpenList): TooltipView {
  const element = document.createElement("div");
  element.className = "cm-tooltip-autocomplete";
  const items = document.createElement("ul");
  items.setAttribute("role", "listbox");
  items.setAttribute("aria-label", "Suggestions");
  element.append(items);
  // A press on a word keeps the caret in the note, and the word goes in.
  element.addEventListener("mousedown", (event) => {
    const target = event.target instanceof Element ? event.target.closest("li") : null;
    event.preventDefault();
    if (target !== null) accept(view, Number(target.dataset["index"]));
  });
  drawWords(items, list);
  return {
    dom: element,
    update(update) {
      const shown = update.state.field(suggestionList, false) ?? null;
      if (shown !== null) drawWords(items, shown);
    },
  };
}

/**
 * Draws the words of `list` into `items`, the chosen one marked and in view.
 */
function drawWords(items: HTMLElement, list: OpenList): void {
  items.replaceChildren(...list.words.map((word, index) => {
    const item = document.createElement("li");
    item.setAttribute("role", "option");
    item.dataset["index"] = String(index);
    item.dataset["kind"] = word.kind;
    if (index === list.chosen) item.setAttribute("aria-selected", "true");
    const label = document.createElement("span");
    label.className = "cm-completionLabel";
    label.textContent = word.label;
    item.append(label);
    if (word.detail !== undefined) {
      const detail = document.createElement("span");
      detail.className = "cm-completionDetail";
      detail.textContent = word.detail;
      item.append(detail);
    }
    return item;
  }));
  items.children[list.chosen]?.scrollIntoView?.({ block: "nearest" });
}

/**
 * Whether an update is the person typing or deleting in the note, not a change from someone
 * else, an undo, or a word put in from the list.
 */
function typed(update: ViewUpdate): boolean {
  return update.docChanged &&
    update.transactions.some((transaction) =>
      transaction.isUserEvent("input.type") || transaction.isUserEvent("delete.backward")
    );
}

/**
 * Asks for the words for the word being typed after each keystroke in it; an answer that comes
 * after the text moved on is dropped.
 */
function asking(ask: AskWords): Extension {
  return ViewPlugin.fromClass(
    class {
      asked = 0;
      gone = false;
      destroy() {
        this.gone = true;
      }
      update(update: ViewUpdate) {
        if (!typed(update)) return;
        const state = update.state;
        const caret = state.selection.main.head;
        const line = state.doc.lineAt(caret);
        if (wordAt(line.text, line.from, caret) === null) return;
        const asked = ++this.asked;
        const askedText = state.doc;
        ask(line.number - 1, line.text, caret - line.from).then((answer) => {
          // Only the answer for the text still in the note is shown.
          if (this.gone || asked !== this.asked || update.view.state.doc !== askedText) return;
          const from = line.from + answer.from;
          update.view.dispatch({ effects: SHOW.of({ from, words: answer.words, chosen: 0 }) });
        }, (error: unknown) => {
          // Nothing is offered when the core cannot answer; typing goes on.
          if (!isCoreFailure(error)) throw error;
        });
      }
    },
  );
}

/**
 * The note's suggestions as a CodeMirror extension, asking with `ask`.
 */
export function noteSuggestions(ask: AskWords): Extension {
  return [suggestionList, LIST_KEYS, asking(ask)];
}

/**
 * True for a failed call to the core: a BridgeError (an IOError) or the FormatError of an answer
 * that does not read. This file is carried by the page's second script, whose error classes are
 * a copy of the first's, so the failure is told by its code and the platform's Error, never by
 * the class of a copy.
 */
function isCoreFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code: unknown = Reflect.get(error, "code");
  return isCodeOf(code, "IOError") || isCodeOf(code, "FormatError");
}
