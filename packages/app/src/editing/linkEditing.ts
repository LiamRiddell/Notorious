/**
 * @module
 * Links in an open edit (#170, ADR-0121). Ctrl+K marks the run a link field works on: the
 * selected text, the link the caret is in, or the caret itself. The run follows the text as it
 * changes and is drawn as a selection while the field has the keyboard. Setting the link marks
 * the run, or types the address at a caret and marks it; an empty field takes the link away.
 * A web address typed and followed by a space becomes a link of its own, and a web address
 * pasted over selected text links the text instead of replacing it. Addresses are read by the
 * protocol's link rule, so only a web or mail address is ever set.
 */
import {
  type ChangeDesc,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { codemirrorNow } from "../codemirror/host.ts";
import { MAX_LINK, readLink } from "@notorious/protocol";
import { changeMark, marksOf } from "./markField.ts";

/**
 * What a transaction is made from, as `EditorState.update` takes it.
 */
export type LinkChange = TransactionSpec;

/**
 * The run a link field works on, and the address of the link over it now, or null.
 */
export interface LinkTarget {
  readonly from: number;
  readonly to: number;
  readonly value: string | null;
}

/**
 * A target moved through a change: its ends kept around the text it holds, a caret kept after
 * what is typed at it.
 */
function mappedTarget(target: LinkTarget, changes: ChangeDesc): LinkTarget {
  if (target.from === target.to) {
    const at = changes.mapPos(target.from, 1);
    return { ...target, from: at, to: at };
  }
  const from = changes.mapPos(target.from, 1);
  return { ...target, from, to: Math.max(from, changes.mapPos(target.to, -1)) };
}

/**
 * Sets the run a link field works on, or clears it.
 */
export const targetLink = StateEffect.define<LinkTarget | null>({
  map: (target, changes) => target === null ? null : mappedTarget(target, changes),
});

/**
 * The run a link field works on, moved with every change.
 */
export const linkTargetField = StateField.define<LinkTarget | null>({
  create: () => null,
  update(target, transaction) {
    let next = target === null || !transaction.docChanged
      ? target
      : mappedTarget(target, transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(targetLink)) next = effect.value;
    }
    return next;
  },
});

/**
 * The link run the caret or the selection is in: the run of a link that covers all of `from` up
 * to `to`, or holds the caret, or null.
 */
function linkAround(state: EditorState, from: number, to: number) {
  return marksOf(state).find((mark) =>
    mark.mark === "link" && typeof mark.value === "string" && mark.from <= from && mark.to >= to
  ) ?? null;
}

/**
 * The run Ctrl+K works on: the selected text, with the address of a link covering all of it; the
 * whole link the caret is in; or, with no link there, the caret, where the address is typed.
 */
export function linkTargetOf(state: EditorState): LinkTarget {
  const { from, to } = state.selection.main;
  const around = linkAround(state, from, to);
  const value = typeof around?.value === "string" ? around.value : null;
  if (from < to) return { from, to, value };
  return around === null ? { from, to, value: null } : { from: around.from, to: around.to, value };
}

/**
 * What setting the link to `url` (or taking it away, with null) does to the run the field works
 * on: the run marked, or the address typed at a caret and marked, the caret after it and the
 * field's run cleared, as one undo step. Null when no run is held, or a caret with no address.
 */
export function linkChange(state: EditorState, url: string | null): LinkChange | null {
  const target = state.field(linkTargetField, false) ?? null;
  if (target === null) return null;
  const done = {
    annotations: codemirrorNow().commands.isolateHistory.of("full"),
    userEvent: "format",
  };
  // At a caret, the address is typed and linked; with no address there is nothing to type.
  if (target.from === target.to) {
    if (url === null) return { effects: targetLink.of(null) };
    const end = target.from + url.length;
    return {
      ...done,
      changes: { from: target.from, insert: url },
      effects: [
        changeMark.of({ from: target.from, to: end, mark: "link", value: url }),
        targetLink.of(null),
      ],
      selection: { anchor: end },
    };
  }
  // Over a run, the link is set or taken away and the caret goes to the run's end.
  return {
    ...done,
    effects: [
      changeMark.of({ from: target.from, to: target.to, mark: "link", value: url }),
      targetLink.of(null),
    ],
    selection: { anchor: target.to },
  };
}

/**
 * How a typed or pasted word starts when it is taken for a web address: a scheme, or `www.`. A
 * bare `example.com` stays text, as a file name or an abbreviation would.
 */
const ADDRESS_START = /^(?:https?:\/\/|mailto:|www\.)/i;

/**
 * Punctuation that ends a sentence rather than an address.
 */
const TRAILING = /[.,;:!?'"\]>]+$/;

/**
 * Brackets and quotes that open a sentence's aside rather than an address.
 */
const LEADING = /^[(\["'<]+/;

/**
 * The address a word holds, the brackets and quotes around it and its trailing punctuation left
 * out (and a closing bracket the address did not open), with where in the word it starts and how
 * long it is; null when it is no web or mail address.
 */
export function addressIn(
  word: string,
): { readonly url: string; readonly start: number; readonly length: number } | null {
  if (word.length > MAX_LINK) return null;
  const start = LEADING.exec(word)?.[0].length ?? 0;
  let cut = word.slice(start).replace(TRAILING, "");
  if (!ADDRESS_START.test(cut)) return null;
  while (cut.endsWith(")") && cut.split("(").length < cut.split(")").length) {
    cut = cut.slice(0, -1).replace(TRAILING, "");
  }
  const read = readLink(cut);
  return read.ok ? { url: read.url, start, length: cut.length } : null;
}

/**
 * The word that ends at `end` in `content`: the characters back to the last space or line break,
 * looked for no further back than the longest link, so a huge run with no space is passed over
 * at once.
 */
function wordBefore(
  content: Text,
  end: number,
): { readonly from: number; readonly word: string } {
  const start = Math.max(0, end - MAX_LINK - 1);
  const before = content.sliceString(start, end);
  const from = start + Math.max(...[" ", "\n", "\t"].map((space) => before.lastIndexOf(space))) + 1;
  return { from, word: content.sliceString(from, end) };
}

/**
 * The web addresses a transaction ended with a space or a line break it put in, in the new
 * document, as runs with the address each links to.
 */
function endedAddresses(transaction: Transaction): { from: number; to: number; url: string }[] {
  const found: { from: number; to: number; url: string }[] = [];
  transaction.changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
    const text = inserted.toString();
    for (const space of text.matchAll(/\s/g)) {
      const { from, word } = wordBefore(transaction.newDoc, fromB + space.index);
      const address = addressIn(word);
      if (address === null) continue;
      const at = from + address.start;
      found.push({ from: at, to: at + address.length, url: address.url });
    }
  });
  return found;
}

/**
 * The links a typed space or a paste makes (ADR-0121): every web address in the new document
 * that a space or line break the transaction put in ends, with no link over it yet. Each is
 * marked in the same transaction, so undo takes the link away with the typing.
 */
function autolinks(transaction: Transaction): StateEffect<unknown>[] {
  if (!transaction.isUserEvent("input") || !transaction.docChanged) return [];
  const found = endedAddresses(transaction);
  if (found.length === 0) return [];
  // The links there already, moved to the new document.
  const links = marksOf(transaction.startState)
    .filter((mark) => mark.mark === "link")
    .map((mark) => ({
      from: transaction.changes.mapPos(mark.from, 1),
      to: transaction.changes.mapPos(mark.to, -1),
    }));
  return found
    .filter((run) => !links.some((link) => link.from < run.to && link.to > run.from))
    .map((run) => changeMark.of({ from: run.from, to: run.to, mark: "link", value: run.url }));
}

/**
 * Pasting a web address over selected text links the text, as Google Docs and a notes app do,
 * instead of replacing it.
 */
function pastedOverSelection(transaction: Transaction): LinkChange | null {
  if (!transaction.isUserEvent("input.paste")) return null;
  const selection = transaction.startState.selection;
  const { from, to } = selection.main;
  if (selection.ranges.length !== 1 || from === to) return null;
  const pieces: { fromA: number; toA: number; text: string }[] = [];
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    pieces.push({ fromA, toA, text: inserted.toString().trim() });
  });
  const piece = pieces.length === 1 ? pieces[0] : undefined;
  if (piece === undefined || piece.fromA !== from || piece.toA !== to) return null;
  if (/\s/.test(piece.text) || !ADDRESS_START.test(piece.text)) return null;
  const read = readLink(piece.text);
  if (!read.ok) return null;
  return {
    effects: changeMark.of({ from, to, mark: "link", value: read.url }),
    selection: { anchor: to },
    annotations: codemirrorNow().commands.isolateHistory.of("full"),
    userEvent: "format",
  };
}

/**
 * The run a link field works on, drawn as the selection is while the field has the keyboard.
 * CodeMirror's view is in hand by the time a field is made (ADR-0167), so it is read then.
 */
function targetDrawing(): Extension {
  const { Decoration, EditorView } = codemirrorNow().view;
  const drawn = Decoration.mark({ class: "cm-link-target" });
  return [
    EditorView.decorations.from(
      linkTargetField,
      (target) =>
        target === null || target.from >= target.to
          ? Decoration.none
          : Decoration.set([drawn.range(target.from, target.to)]),
    ),
    EditorView.baseTheme({ ".cm-link-target": { backgroundColor: "var(--selection-soft)" } }),
  ];
}

/**
 * The extensions a field that takes links holds: the link field's run, links made by typing and
 * pasting, and a web address pasted over a selection linking it.
 */
export function linkExtensions(): Extension {
  return [
    linkTargetField,
    targetDrawing(),
    EditorState.transactionFilter.of((transaction) =>
      pastedOverSelection(transaction) ?? transaction
    ),
    EditorState.transactionExtender.of((transaction) => {
      const effects = autolinks(transaction);
      return effects.length === 0 ? null : { effects };
    }),
  ];
}

/**
 * Where a run is drawn on the page, in pixels: what the link field opens under.
 */
export interface LinkAnchor {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where the run from `from` to `to` is drawn: from its first character's top to its last one's
 * bottom, as wide as both reach. Null when the field is not laid out.
 */
export function anchorOf(
  view: Pick<EditorView, "coordsAtPos">,
  from: number,
  to: number,
): LinkAnchor | null {
  const start = view.coordsAtPos(from, 1);
  const end = view.coordsAtPos(to, -1);
  if (start === null || end === null) return null;
  const left = Math.min(start.left, end.left);
  const right = Math.max(start.right, end.right);
  return { x: left, y: start.top, width: right - left, height: end.bottom - start.top };
}
