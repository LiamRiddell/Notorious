/**
 * @module
 * The slash menu of an open edit (#489, ADR-0262). `/` typed alone on a line in the text of a
 * sticky, a text block or a note opens a small menu under it that turns the block into another
 * of the three, as the context toolbar's Switch type does (ADR-0225). Letters typed after the
 * slash narrow the kinds; Down and Up move through them, Enter turns the block, and Escape closes
 * the menu and leaves the slash in the text. The menu opens only for the slash a person types
 * with nothing else on its line: a slash after anything (a note's division, a path, a date) or
 * pasted, dropped, composed by an input method (#212) or written by someone else never opens it,
 * and look-alike slashes (the division slash, the fraction slash, the full-width slash) are not
 * the key. Off the text of those three kinds, and on the bare board, `/` is untouched; the board's
 * `/` is Chat at the cursor (ADR-0238).
 *
 * Choosing takes the slash and what was typed after it out of the text and ends the edit as a
 * Switch type of that block (`board.block.convert`, the agents' tool too), sent in the edit's
 * group. The conversion is one change and one undo step of its own, as Switch type's is (the
 * board's history merges only text edits of a group), and the typing before it is the edit's. The
 * kinds on offer are the Switch type menu's own, except the block's kind now.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Closed
 *   Closed --> Open: "/" typed alone on a line
 *   Open --> Open: more typed (narrowed), Down, Up
 *   Open --> Closed: Escape, a space, the caret leaves, nothing matches, Backspace over the slash
 *   Open --> Converted: Enter or a click on a kind
 *   Converted --> [*]: slash and filter removed, block converted
 * ```
 */
import {
  EditorSelection,
  type EditorState,
  type Extension,
  Prec,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import { type ConvertibleKind, isConvertibleKind } from "@notorious/model/blocks";
import { SWITCH_TYPE_CHOICES } from "../blocks/shared/switchType.ts";
import { EditorView, keymap } from "../blocks/shared/codemirrorView.ts";
import type {
  EditLink,
  FieldBehavior,
  SlashChoiceView,
  SlashFormat,
} from "../blocks/shared/editingContract.ts";
import { translate } from "../language.ts";
import { isSlashFormat, SLASH_FORMATS } from "./slashFormats.ts";
import { markdownChange } from "./markdownFormats.ts";
import { REMOTE } from "../blocks/shared/remoteChange.ts";
import { anchorOf, type LinkAnchor } from "./linkEditing.ts";

/**
 * The most characters the menu reads after the slash as a filter; a longer run is text, and the
 * menu closes.
 */
export const MAX_SLASH_FILTER = 40;

/**
 * The slash the menu answers to: the ASCII solidus the `/` key types, and no look-alike.
 */
const SLASH = "/";

/**
 * A character a filter cannot hold: white space, a control or format character, another slash.
 */
const NOT_FILTER = /[\s\p{C}/]/u;

/**
 * What the menu reads after the slash on a line: the filter, or null when the line is not a slash
 * and a filter with the caret at its end (`caret` counted from the line's start). The line holds
 * nothing before the slash, and a space, a second slash or a run past MAX_SLASH_FILTER ends it.
 */
export function slashFilter(lineText: string, caret: number): string | null {
  if (!lineText.startsWith(SLASH) || caret !== lineText.length) return null;
  const filter = lineText.slice(SLASH.length);
  if (filter.length > MAX_SLASH_FILTER || NOT_FILTER.test(filter)) return null;
  return filter;
}

/**
 * The kinds the menu offers for `filter` to a block of kind `current`: the Switch type menu's
 * kinds in its order, but the block's own, whose label or name holds the filter, case and
 * compatibility forms ignored; and, with `formats` (a note's text), the Markdown rows after them.
 */
export function slashChoices(
  filter: string,
  current: string,
  formats = false,
): readonly SlashChoiceView[] {
  const wanted = filter.normalize("NFKC").toLowerCase();
  const choices: SlashChoiceView[] = [];
  for (const choice of SWITCH_TYPE_CHOICES) {
    const kind = choice.id;
    if (!isConvertibleKind(kind) || kind === current) continue;
    const label = choice.label.toLowerCase();
    if (label.includes(wanted) || kind.toLowerCase().includes(wanted)) {
      choices.push({ kind, label: choice.label, icon: choice.icon ?? "" });
    }
  }
  if (!formats) return choices;
  for (const row of SLASH_FORMATS) {
    const label = translate(row.label);
    if (label.toLowerCase().includes(wanted) || row.format.includes(wanted)) {
      choices.push({ kind: row.format, label, icon: row.icon });
    }
  }
  return choices;
}

/**
 * The menu while it is open: the line it is on, what is typed after the slash, the kinds that
 * match it and the one chosen.
 */
export interface SlashOpen {
  readonly from: number;
  readonly filter: string;
  readonly choices: readonly SlashChoiceView[];
  readonly chosen: number;
}

/**
 * The field a state edits, as the menu reads it.
 */
export type SlashConfiguration = (
  state: EditorState,
) => { readonly link: EditLink; readonly behavior: FieldBehavior } | null;

/**
 * The kind of the block a state edits when its field takes the menu, else null.
 */
function menuKind(configuration: SlashConfiguration, state: EditorState): ConvertibleKind | null {
  const found = configuration(state);
  if (found === null || found.behavior.slash !== true) return null;
  const session = found.link.session;
  return session.target.item === "block" && isConvertibleKind(session.kind) ? session.kind : null;
}

/**
 * Whether the field a state edits writes Markdown, a note's text, whose menu offers the Markdown
 * rows too.
 */
function takesFormats(configuration: SlashConfiguration, state: EditorState): boolean {
  return configuration(state)?.behavior.markdown === true;
}

const CLOSE = StateEffect.define<null>();
const CHOOSE = StateEffect.define<number>();

/**
 * The filter of the slash a person typed alone on a line, or null when the transaction is not
 * that: one change typing a run that starts with the slash (a lone key, or a few keys the
 * browser handed over together) into a line that then holds only it, the caret after it. Not a
 * paste, a drop, an input method's composition, a remote change or an undo.
 */
function typedAlone(transaction: Transaction): string | null {
  if (!transaction.docChanged || transaction.annotation(REMOTE) === true) return null;
  if (!transaction.isUserEvent("input.type") || transaction.isUserEvent("input.type.compose")) {
    return null;
  }
  let changes = 0;
  let run = "";
  transaction.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
    changes += 1;
    run = inserted.toString();
  });
  const selection = transaction.state.selection.main;
  if (changes !== 1 || !selection.empty) return null;
  const line = transaction.state.doc.lineAt(selection.head);
  if (line.text !== run || selection.head !== line.to) return null;
  return slashFilter(line.text, line.text.length);
}

/**
 * The open menu after a change to the text or the caret: kept and narrowed while the caret is at
 * the end of the line the slash is on, closed once it is not or nothing matches.
 */
function narrowedBy(
  open: SlashOpen,
  transaction: Transaction,
  kind: string,
  formats: boolean,
): SlashOpen | null {
  const state = transaction.state;
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const line = state.doc.lineAt(selection.head);
  if (line.from !== transaction.changes.mapPos(open.from, -1)) return null;
  const filter = slashFilter(line.text, selection.head - line.from);
  if (filter === null) return null;
  const choices = slashChoices(filter, kind, formats);
  if (choices.length === 0) return null;
  const chosen = filter === open.filter ? Math.min(open.chosen, choices.length - 1) : 0;
  return { from: line.from, filter, choices, chosen };
}

/**
 * The menu's state field for the fields `configuration` finds a slash-taking field in.
 */
function slashField(configuration: SlashConfiguration): StateField<SlashOpen | null> {
  return StateField.define<SlashOpen | null>({
    create: () => null,
    update(open, transaction) {
      // Only a field of a block that converts holds a menu; every other state keeps none.
      const kind = menuKind(configuration, transaction.state);
      if (kind === null) return null;
      let next = open;
      const formats = takesFormats(configuration, transaction.state);
      if (next !== null && (transaction.docChanged || transaction.selection !== undefined)) {
        next = narrowedBy(next, transaction, kind, formats);
      }
      for (const effect of transaction.effects) {
        if (effect.is(CLOSE)) next = null;
        if (effect.is(CHOOSE) && next !== null) {
          const count = next.choices.length;
          next = { ...next, chosen: ((effect.value % count) + count) % count };
        }
      }
      const typed = next === null ? typedAlone(transaction) : null;
      if (typed !== null) {
        const choices = slashChoices(typed, kind, formats);
        const from = transaction.state.selection.main.head - SLASH.length - typed.length;
        if (choices.length > 0) next = { from, filter: typed, choices, chosen: 0 };
      }
      return next;
    },
  });
}

/**
 * The slash menu for fields `configuration` says take it: its state field, which holds the open
 * menu (a test reads it), and the extension that carries the field, its keys and its report.
 */
export function slashMenu(
  configuration: SlashConfiguration,
): { readonly field: StateField<SlashOpen | null>; readonly extension: Extension } {
  const field = slashField(configuration);
  return {
    field,
    extension: [field, slashKeys(field, configuration), slashReport(field, configuration)],
  };
}

/**
 * The slash menu as a CodeMirror extension for fields `configuration` says take it.
 */
export function slashExtensions(configuration: SlashConfiguration): Extension {
  return slashMenu(configuration).extension;
}

/**
 * Writes the Markdown `format` on the line the slash was on, now empty (#1839): its own step of the
 * edit's undo, the caret left at the end of the line (a divider leaves it below).
 */
function writeFormat(view: EditorView, format: SlashFormat): void {
  const change = markdownChange(view.state, format);
  if (change === null) return;
  view.dispatch(change);
  if (format === "divider") return;
  const end = view.state.doc.lineAt(view.state.selection.main.head).to;
  view.dispatch({ selection: EditorSelection.cursor(end) });
}

/**
 * Takes the choice: the slash and its filter come out of the text, in the edit's own change, and
 * then either the edit ends as a conversion to a kind, or a Markdown row is written on the line
 * and the edit goes on. False when the menu is closed.
 */
function accept(
  view: EditorView,
  field: StateField<SlashOpen | null>,
  configuration: SlashConfiguration,
  kind?: ConvertibleKind | SlashFormat,
): boolean {
  const open = view.state.field(field, false) ?? null;
  const link = configuration(view.state)?.link;
  const target = kind ?? open?.choices[open.chosen]?.kind;
  if (open === null || link === undefined || target === undefined) return false;
  view.dispatch({
    changes: { from: open.from, to: view.state.selection.main.head, insert: "" },
    effects: CLOSE.of(null),
    userEvent: "delete.slash",
  });
  if (isSlashFormat(target)) writeFormat(view, target);
  else link.convert(target);
  return true;
}

/**
 * The menu's keys, ahead of the edit's own and only while it is open; an input method's
 * composition keeps its keys.
 */
function slashKeys(
  field: StateField<SlashOpen | null>,
  configuration: SlashConfiguration,
): Extension {
  const whileOpen = (run: (view: EditorView, open: SlashOpen) => void) => (view: EditorView) => {
    const open = view.state.field(field, false) ?? null;
    if (open === null || view.composing) return false;
    run(view, open);
    return true;
  };
  const move = (step: number) =>
    whileOpen((view, open) => view.dispatch({ effects: CHOOSE.of(open.chosen + step) }));
  return Prec.highest(keymap.of([
    { key: "ArrowDown", run: move(1) },
    { key: "ArrowUp", run: move(-1) },
    { key: "Enter", run: whileOpen((view) => void accept(view, field, configuration)) },
    { key: "Escape", run: whileOpen((view) => view.dispatch({ effects: CLOSE.of(null) })) },
  ]));
}

/**
 * How many frames an open menu waits for its slash to be laid out before it closes.
 */
export const MAX_SLASH_MEASURES = 30;

/**
 * The part of an edit's view the report measures and closes through.
 */
export interface SlashReportView extends Pick<EditorView, "coordsAtPos"> {
  dispatch(change: { readonly effects: StateEffect<null> }): void;
  requestMeasure(
    request: { read(): LinkAnchor | null; write(anchor: LinkAnchor | null): void },
  ): void;
}

/**
 * Hands the open menu to its field's link once the slash is laid out. A text still being laid out
 * (a sticky fitting its new line) has no place for the menu yet, so the next frame measures again;
 * a menu that finds no place closes, since Enter must never pick from a menu nobody can see.
 */
export function reportOpen(
  view: SlashReportView,
  link: Pick<EditLink, "slashChanged">,
  open: SlashOpen,
  menu: {
    readonly isOpen: () => boolean;
    readonly choose: (kind: ConvertibleKind | SlashFormat) => void;
  },
  measures = MAX_SLASH_MEASURES,
): void {
  const dismiss = () => view.dispatch({ effects: CLOSE.of(null) });
  view.requestMeasure({
    read: () => anchorOf(view, open.from, open.from + open.filter.length + SLASH.length),
    write: (anchor) => {
      if (!menu.isOpen()) return;
      if (anchor !== null) {
        const { choices, chosen } = open;
        link.slashChanged({ anchor, choices, chosen, choose: menu.choose, dismiss });
        return;
      }
      // A view that is measuring neither asks for a new frame nor takes a change, so both wait
      // until it is done.
      queueMicrotask(() => {
        if (!menu.isOpen()) return;
        if (measures > 1) reportOpen(view, link, open, menu, measures - 1);
        else dismiss();
      });
    },
  });
}

/**
 * Tells the field's link where the menu is drawn and what it holds after every change to it, and
 * that it closed. The place is measured after the update, never inside it.
 */
function slashReport(
  field: StateField<SlashOpen | null>,
  configuration: SlashConfiguration,
): Extension {
  return EditorView.updateListener.of((update) => {
    const before = update.startState.field(field, false) ?? null;
    const open = update.state.field(field, false) ?? null;
    // The field gives a new value whenever the menu opens, narrows, moves or closes.
    if (before === open) return;
    const link = configuration(update.state)?.link;
    if (link === undefined) return;
    if (open === null) {
      link.slashChanged(null);
      return;
    }
    const view = update.view;
    reportOpen(view, link, open, {
      isOpen: () => view.state.field(field, false) === open,
      choose: (kind) => void accept(view, field, configuration, kind),
    });
  });
}
