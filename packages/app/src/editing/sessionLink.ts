/**
 * @module
 * The link between one open edit and its fields on screen (docs/architecture/block-modules.md,
 * The editing lifecycle). It opens each field on the text the sender holds, places the caret
 * where the edit was asked to start (at the character under the pointer, at the end, the whole
 * text selected, or replaced by the key that opened it), hands each keystroke to the sender
 * without building strings, keeps the one undo order across the fields, moves between them on
 * Enter and Backspace, keeps the caret in view, and lays someone else's change into a field.
 */
import { type BoardMessage, failure } from "../boardMessage.ts";
import { type ChangeSet, Transaction } from "@codemirror/state";
import { codemirrorNow } from "../codemirror/host.ts";
import type { Point, Rect } from "@notorious/canvas";
import type {
  ConvertibleKind,
  InlineMark,
  LineFormat,
  ListStyle,
  TextMark,
} from "@notorious/model/blocks";
import type { MarkdownFormat } from "@notorious/commands";
import type {
  EditedText,
  EditField,
  EditLink,
  EditSession,
  FieldBehavior,
  FieldUpdate,
  FieldView,
  LeaveReason,
  SlashMenuView,
} from "../blocks/shared/contract.ts";
import { REMOTE } from "../blocks/shared/remoteChange.ts";
import { changeMark, changesMarks, markOn, marksOf, pendMark, replaceMarks } from "./markField.ts";
import { anchorOf, type LinkAnchor, linkChange, linkTargetOf, targetLink } from "./linkEditing.ts";
import { changesLines, linesOf, replaceLines } from "./lineField.ts";
import { toggleList } from "./listEditing.ts";
import { markdownChange } from "./markdownFormats.ts";
import { editedTextOf, sameEditedText } from "./textFormats.ts";
import { armPlainPaste, pasteOutcome } from "./pasteEditing.ts";
import { type HistoryField, SessionHistory } from "./sessionHistory.ts";
import type { SessionSender } from "./sessionSender.ts";
import { PendingKeys, type PressedKey } from "./pendingKeys.ts";

/**
 * What a link needs from the controller and the board.
 */
export interface LinkHost {
  leave(reason: LeaveReason): void;
  /**
   * Whether the block edited has a parent in a mind map (#166); none where nothing says.
   */
  hasMapParent?(): boolean;
  say(message: BoardMessage): void;
  /**
   * A board point in the page's coordinates, or null when it has none.
   */
  toClient(point: Point): Point | null;
  /**
   * Pans just enough to keep a rectangle of the page (the caret) in view.
   */
  reveal(rect: Rect): void;
  /**
   * The caret is in place: the edit may now make its text readable.
   */
  placed(): void;
  /**
   * Runs `callback` after `ms`, with a function that cancels it; none where nothing waits.
   */
  later?(callback: () => void, ms: number): () => void;
  /**
   * What the text holds where the person is may have changed (#203): the caret moved, text was
   * typed, a mark set, another field focused. Left out where nothing shows it.
   */
  formatsChanged?(): void;
  /**
   * A field's slash menu opened, changed or closed with null (#489); none where nothing shows it.
   */
  slashChanged?(menu: SlashMenuView | null): void;
  /**
   * Ends the edit and turns the block into `kind` as part of it (#489); none where nothing
   * converts.
   */
  convert?(kind: ConvertibleKind): void;
}

/**
 * The fields of an edit in their order, which Enter and Backspace move through.
 */
/**
 * The longest a caret placed at the pointer waits for the editor's measure frame, in
 * milliseconds, before it is placed without it.
 */
export const PLACE_LATEST_MS = 100;

const FIELD_ORDER: readonly EditField[] = ["title", "text"];

/**
 * The fields past `field` in `direction`, nearest first, which Enter and Backspace try in turn.
 * A field the order does not hold has every field after it and none before.
 */
export function fieldsToward(field: EditField, direction: "next" | "previous"): EditField[] {
  const at = FIELD_ORDER.indexOf(field);
  return direction === "next"
    ? FIELD_ORDER.slice(at + 1)
    : FIELD_ORDER.slice(0, Math.max(at, 0)).reverse();
}

/**
 * The key CodeMirror merges the caret's measurements under, so a burst of keys measures once.
 */
const REVEAL_KEY = {};

/**
 * One open edit's link.
 */
export class SessionLink implements EditLink {
  readonly session: EditSession;
  readonly #sender: SessionSender;
  readonly #host: LinkHost;
  readonly #views = new Map<EditField, FieldView>();
  readonly #behaviors = new Map<EditField, FieldBehavior>();
  readonly #history = new SessionHistory<EditField>();
  /**
   * Keys pressed while the edit opened, played into the field once its caret is in place.
   */
  readonly #pending: PendingKeys;
  #placed = false;
  /**
   * The field a link field works in, while one is open (#170).
   */
  #linking: EditField | null = null;
  /**
   * Whether the caret is in place, after which keys go straight to the focused field.
   */
  #ready = false;
  #closed = false;
  /**
   * The field that has the keyboard, or had it last, whose formats the toolbar shows (#203).
   */
  #lastField: EditField | null = null;
  /**
   * The formats last read, and whether a change since makes them stale.
   */
  #formats: EditedText | null = null;
  #stale = true;

  constructor(
    session: EditSession,
    sender: SessionSender,
    host: LinkHost,
    pending = new PendingKeys(),
  ) {
    this.session = session;
    this.#sender = sender;
    this.#host = host;
    this.#pending = pending;
  }

  initial(field: EditField): string {
    return this.#sender.current(field);
  }

  initialMarks(field: EditField): readonly TextMark[] | null {
    return this.#sender.currentMarks(field);
  }

  initialLines(field: EditField): readonly LineFormat[] | null {
    return this.#sender.currentLines(field);
  }

  attach(field: EditField, view: FieldView, behavior: FieldBehavior): () => void {
    this.#views.set(field, view);
    this.#behaviors.set(field, behavior);
    this.#history.stepped(field, codemirrorNow().commands.undoDepth(view.state));
    this.#formatsMoved();
    if (!this.#placed && field === this.session.field && !this.#closed) {
      this.#placed = true;
      this.#place(view);
    }
    return () => {
      if (this.#views.get(field) === view) this.#views.delete(field);
      // A field remade before its caret was placed (its editor mounted again as the block
      // redrew) places it in the new one, so the keys kept for it are not lost (parity_10).
      if (field === this.session.field && !this.#ready) this.#placed = false;
    };
  }

  /**
   * Focuses the edit's field and places the caret as the session asks.
   */
  #place(view: FieldView): void {
    view.focus();
    const { entry, caret, seed } = this.session;
    const length = view.state.doc.length;
    if (entry === "replace" || entry === "append") {
      // A label's text is replaced by the key; a body keeps its text and the key goes at its end.
      const text = (seed ?? "") + this.#pending.takeLeadingText();
      const from = entry === "replace" ? 0 : length;
      view.dispatch({
        changes: { from, to: length, insert: text },
        selection: { anchor: from + text.length },
        userEvent: "input.type",
      });
      this.#finishPlacing(view);
      return;
    }
    if (entry === "select-all") view.dispatch({ selection: { anchor: 0, head: length } });
    const client = entry === "pointer" && caret !== null ? this.#host.toClient(caret) : null;
    if (client === null) {
      if (entry !== "select-all") view.dispatch({ selection: { anchor: length } });
      this.#finishPlacing(view);
      return;
    }
    // The text as it was when the edit opened: text put in before the caret is placed (a script,
    // an assistive tool) keeps the caret where it left it, since the place under the pointer
    // no longer means what it did.
    const opened = view.state.doc;
    // The position under the pointer is read in CodeMirror's measure phase, once every field
    // of the edit is laid out, from the field nearest the point.
    view.requestMeasure({
      read: () => this.#pointAt(client),
      // CodeMirror takes no transaction while it measures, so the caret moves right after.
      write: (found) => queueMicrotask(() => this.#placeAt(view, found, opened)),
    });
    // A frame that does not come soon (a busy page, a window behind others) never holds the keys
    // typed meanwhile: the caret is placed without it (parity_10).
    this.#host.later?.(() => {
      if (!this.#ready && !this.#closed) this.#placeAt(view, this.#pointAt(client), opened);
    }, PLACE_LATEST_MS);
  }

  /**
   * Puts the caret at a place found under the pointer, or at the end of `view`, and plays in the
   * keys kept for it; nothing once the caret is placed, or when the field left the page (the one
   * that replaces it places the caret). When text went into the opening field since `opened`, the
   * caret stays where that text left it: moving it would pull it off the text just typed, and
   * close the slash menu a slash typed alone had opened.
   */
  #placeAt(
    view: FieldView,
    found: { view: FieldView; position: number } | null,
    opened: FieldView["state"]["doc"],
  ): void {
    const target = found?.view ?? view;
    if (this.#closed || this.#ready || !target.dom.isConnected) return;
    target.focus();
    if (view.state.doc !== opened) {
      this.#finishPlacing(target);
      return;
    }
    target.dispatch({ selection: { anchor: found?.position ?? target.state.doc.length } });
    this.#finishPlacing(target);
  }

  /**
   * Types the keys that waited for the block, then says the caret is in place.
   */
  #finishPlacing(view: FieldView): void {
    // Ready first: the keys played in reach the field, never this list again.
    this.#ready = true;
    this.#pending.playInto(view);
    this.#host.placed();
  }

  /**
   * Keeps a key pressed before the caret was in place, to play it into the field once it is, in
   * order with the rest; false when the caret is already in place and the key belongs to the
   * field, or when it is no key the field answers.
   */
  buffer(press: PressedKey): boolean {
    if (this.#ready || this.#closed) return false;
    return this.#pending.add(press);
  }

  /**
   * Keeps text the browser inserts before the caret is in place (a paste, a dictation), to play
   * it into the field in order with the keys; false when the caret is already in place, or when
   * there is no text to keep.
   */
  bufferText(text: string): boolean {
    if (this.#ready || this.#closed) return false;
    return this.#pending.addText(text);
  }

  /**
   * A press on the edit outside its fields, at a point of the page: the nearest field takes the
   * keyboard with the caret at the place nearest the point. Before the caret is first placed,
   * the place the edit opened on wins.
   */
  pressAt(client: Point): void {
    if (this.#closed || !this.#ready) return;
    if (!Number.isFinite(client.x) || !Number.isFinite(client.y)) return;
    const found = this.#pointAt(client);
    if (found === null) return;
    found.view.focus();
    found.view.dispatch({ selection: { anchor: found.position } });
  }

  /**
   * The field nearest a point of the page, and the position under the point in it. Fields are
   * rows: the one whose row is nearest the point wins, and only between rows as near does the
   * side count, so a press beside a short title (a note's header) is the title's, never the
   * text's below it.
   */
  #pointAt(client: Point): { view: FieldView; position: number } | null {
    let best: { view: FieldView; dy: number; dx: number } | null = null;
    for (const view of this.#views.values()) {
      const box = view.dom.getBoundingClientRect();
      const dx = Math.max(box.left - client.x, 0, client.x - box.right);
      const dy = Math.max(box.top - client.y, 0, client.y - box.bottom);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
      if (best === null || dy < best.dy || (dy === best.dy && dx < best.dx)) {
        best = { view, dy, dx };
      }
    }
    if (best === null) return null;
    return { view: best.view, position: best.view.posAtCoords(client, false) };
  }

  changed(field: EditField, update: FieldUpdate): void {
    if (this.#closed) return;
    let typed = false;
    let stepped = false;
    // The field's marks and lines are read from this update's state, and only when they are sent.
    const marks = () => marksOf(update.state);
    const lines = () => linesOf(update.state);
    for (const transaction of update.transactions) {
      if (transaction.annotation(REMOTE) === true) continue;
      const marked = changesMarks(transaction);
      const listed = changesLines(transaction);
      if (!transaction.docChanged && !marked && !listed) continue;
      if (transaction.docChanged) this.#sender.local(field, transaction.changes, marks, lines);
      // A mark or a list line set or taken away is a step of the field's undo, sent as a format
      // or a list (ADR-0121).
      if (marked) this.#sender.marked(field, marks);
      if (listed) this.#sender.listed(field, lines);
      typed = true;
      if (transaction.isUserEvent("undo") || transaction.isUserEvent("redo")) stepped = true;
    }
    if (typed) {
      const depth = codemirrorNow().commands.undoDepth(update.state);
      if (stepped) this.#history.stepped(field, depth);
      else this.#history.typed(field, depth);
    }
    if ((update.selectionSet || update.docChanged) && update.view.hasFocus) {
      this.#reveal(update.view);
    }
    if (update.view.hasFocus) this.#lastField = field;
    const effects = update.transactions.some((transaction) => transaction.effects.length > 0);
    if (update.selectionSet || update.docChanged || update.focusChanged === true || effects) {
      this.#formatsMoved();
    }
  }

  /**
   * The formats may have changed: read again when next asked, and say so.
   */
  #formatsMoved(): void {
    this.#stale = true;
    this.#host.formatsChanged?.();
  }

  /**
   * What the field that has the keyboard, or had it last, holds where its selection is (#203);
   * null before a field is on screen. The same object while nothing it holds changed.
   */
  formats(): EditedText | null {
    if (!this.#stale) return this.#formats;
    this.#stale = false;
    const field = this.#keyboardField()?.[0] ?? this.#lastField ?? this.session.field;
    const view = this.#views.get(field);
    const behavior = this.#behaviors.get(field);
    const next = view === undefined || behavior === undefined || this.#closed
      ? null
      : editedTextOf(view.state, field, behavior);
    if (!sameEditedText(next, this.#formats)) this.#formats = next;
    return this.#formats;
  }

  /**
   * Gives the keyboard back to the field that had it last, with its selection as it was, after
   * a popup of the toolbar took it (#203); false when no field is on screen.
   */
  refocus(): boolean {
    if (this.#closed) return false;
    const view = this.#views.get(this.#lastField ?? this.session.field);
    if (view === undefined) return false;
    if (!view.hasFocus) view.focus();
    return true;
  }

  /**
   * The field that has the keyboard, with its view.
   */
  #keyboardField(): [EditField, FieldView] | undefined {
    return [...this.#views].find(([, view]) => view.hasFocus);
  }

  /**
   * Keeps the caret in view, measured in CodeMirror's own measure phase.
   */
  #reveal(view: FieldView): void {
    view.requestMeasure({
      key: REVEAL_KEY,
      read: (measured) => measured.coordsAtPos(measured.state.selection.main.head),
      write: (rect) => {
        if (rect === null) return;
        this.#host.reveal({
          x: rect.left,
          y: rect.top,
          w: rect.right - rect.left,
          h: rect.bottom - rect.top,
        });
      },
    });
  }

  hasMapParent(): boolean {
    return this.#host.hasMapParent?.() === true;
  }

  leave(reason: LeaveReason): void {
    if (!this.#closed) this.#host.leave(reason);
  }

  slashChanged(menu: SlashMenuView | null): void {
    if (!this.#closed) this.#host.slashChanged?.(menu);
  }

  convert(kind: ConvertibleKind): void {
    if (!this.#closed) this.#host.convert?.(kind);
  }

  undo(): boolean {
    this.#step("undo");
    return true;
  }

  redo(): boolean {
    this.#step("redo");
    return true;
  }

  #step(way: "undo" | "redo"): void {
    const fields = new Map<EditField, HistoryField>();
    const { undo, redo } = codemirrorNow().commands;
    for (const [field, view] of this.#views) {
      fields.set(field, { undo: () => undo(view), redo: () => redo(view) });
    }
    const field = way === "undo" ? this.#history.undo(fields) : this.#history.redo(fields);
    const view = field === null ? undefined : this.#views.get(field);
    if (view !== undefined && !view.hasFocus) view.focus();
  }

  move(field: EditField, direction: "next" | "previous"): boolean {
    for (const next of fieldsToward(field, direction)) {
      const view = this.#views.get(next);
      if (view === undefined) continue;
      view.focus();
      view.dispatch({ selection: { anchor: direction === "next" ? 0 : view.state.doc.length } });
      return true;
    }
    return false;
  }

  refuse(message: string): void {
    this.#host.say(failure(message));
  }

  /**
   * Lays someone else's change into a field's editor, with the marks and list lines it shows after
   * it when they changed: not the person's typing, so it is neither sent back nor undone by their
   * undo.
   */
  remote(
    field: EditField,
    changes: ChangeSet | null,
    marks: readonly TextMark[] | null = null,
    lines: readonly LineFormat[] | null = null,
  ): void {
    const effects = [
      ...(marks === null ? [] : [replaceMarks.of(marks)]),
      ...(lines === null ? [] : [replaceLines.of(lines)]),
    ];
    this.#views.get(field)?.dispatch({
      ...(changes === null ? {} : { changes }),
      effects,
      annotations: [REMOTE.of(true), Transaction.addToHistory.of(false)],
    });
  }

  /**
   * Turns one mark on or off where the person is (ADR-0121), as Ctrl+B does: over the selection,
   * on everywhere unless it is on everywhere already, then off; at a caret, for the text typed
   * next. False when no field of the edit has the keyboard or the field takes no such mark.
   */
  toggleMark(mark: InlineMark): boolean {
    const found = [...this.#views].find(([, view]) => view.hasFocus);
    if (found === undefined || this.#closed) return false;
    const [field, view] = found;
    if (this.#behaviors.get(field)?.marks?.includes(mark) !== true) return false;
    const state = view.state;
    const ranges = state.selection.ranges.filter((range) => !range.empty);
    if (ranges.length === 0) {
      const at = state.selection.main.head;
      view.dispatch({
        effects: pendMark.of({ mark, value: markOn(state, mark, at, at) ? null : true }),
      });
      return true;
    }
    const on = ranges.every((range) => markOn(state, mark, range.from, range.to));
    view.dispatch({
      effects: ranges.map((range) =>
        changeMark.of({ from: range.from, to: range.to, mark, value: on ? null : true })
      ),
      annotations: codemirrorNow().commands.isolateHistory.of("full"),
      userEvent: "format",
    });
    return true;
  }

  /**
   * Sets a mark that holds a value (a color, a highlight) to `value`, or takes it away with null
   * (#211): over every range of the selection, one step of the field's undo, or at a caret for the
   * text typed next. Works on the field that has the keyboard or had it last, since the palette
   * that chose the color may hold the keyboard now. False when no such field is open or it takes
   * no such mark.
   */
  setMark(mark: InlineMark, value: string | null): boolean {
    if (this.#closed) return false;
    const field = this.#keyboardField()?.[0] ?? this.#lastField ?? this.session.field;
    const view = this.#views.get(field);
    if (view === undefined || this.#behaviors.get(field)?.marks?.includes(mark) !== true) {
      return false;
    }
    const ranges = view.state.selection.ranges.filter((range) => !range.empty);
    if (ranges.length === 0) {
      view.dispatch({ effects: pendMark.of({ mark, value }) });
      return true;
    }
    view.dispatch({
      effects: ranges.map((range) =>
        changeMark.of({ from: range.from, to: range.to, mark, value })
      ),
      annotations: codemirrorNow().commands.isolateHistory.of("full"),
      userEvent: "format",
    });
    return true;
  }

  /**
   * Makes the lines the selection touches bulleted or numbered items, or plain lines again when
   * every one is so already, as Ctrl+Shift+8 and Ctrl+Shift+7 do (ADR-0121). False when no field
   * has the keyboard or its lines are no list items: a sticky's, a shape's.
   */
  toggleList(list: ListStyle): boolean {
    const found = [...this.#views].find(([, view]) => view.hasFocus);
    if (found === undefined || this.#closed) return false;
    const [field, view] = found;
    if (this.#behaviors.get(field)?.lists !== true) return false;
    view.dispatch(toggleList(view.state, list));
    return true;
  }

  /**
   * Writes Markdown into the field that has the keyboard (#203), as typing it would, one step of
   * its undo: a pair of delimiters around the selection, a link, or the lines' heading or list
   * markers. False when no field has the keyboard or its text is not Markdown.
   */
  markdown(format: MarkdownFormat): boolean {
    const found = this.#keyboardField();
    if (found === undefined || this.#closed) return false;
    const [field, view] = found;
    if (this.#behaviors.get(field)?.markdown !== true) return false;
    const change = markdownChange(view.state, format);
    if (change !== null) view.dispatch(change);
    return true;
  }

  /**
   * The field that has the keyboard and how it behaves, or null when none has it.
   */
  #focused(): { readonly view: FieldView; readonly behavior: FieldBehavior } | null {
    if (this.#closed) return null;
    for (const [field, view] of this.#views) {
      const behavior = this.#behaviors.get(field);
      if (view.hasFocus && behavior !== undefined) return { view, behavior };
    }
    return null;
  }

  /**
   * Ctrl+Shift+V was pressed (#204): the paste event the browser makes next in the field that has
   * the keyboard takes the clipboard's plain text. False when no field has it.
   */
  armPlainPaste(now: number = performance.now()): boolean {
    const focused = this.#focused();
    if (focused === null) return false;
    focused.view.dispatch({ effects: armPlainPaste.of(now) });
    return true;
  }

  /**
   * Pastes `text` as plain text into the field that has the keyboard, as Ctrl+Shift+V does (#204):
   * one step of its undo, or refused with a note when the field cannot hold it. False when no
   * field has the keyboard.
   */
  pastePlain(text: string): boolean {
    const focused = this.#focused();
    if (focused === null) return false;
    const { view, behavior } = focused;
    const data = { plain: () => text, html: () => "" };
    const outcome = pasteOutcome(view.state, data, behavior, "plain", () => null);
    if (outcome.message !== null) this.#host.say(failure(outcome.message));
    if (outcome.change !== null) view.dispatch(outcome.change);
    return true;
  }

  /**
   * Opens a link field on the field that has the keyboard (Ctrl+K, ADR-0121): holds the run it
   * works on (the selection, the link the caret is in, or the caret) and tells `shown` where the
   * run is drawn and the link's address now, once the field is measured. False when no field
   * has the keyboard or the field takes no links.
   */
  openLink(shown: (anchor: LinkAnchor, value: string | null) => void): boolean {
    const found = [...this.#views].find(([, view]) => view.hasFocus);
    if (found === undefined || this.#closed) return false;
    const [field, view] = found;
    if (this.#behaviors.get(field)?.marks?.includes("link") !== true) return false;
    const target = linkTargetOf(view.state);
    view.dispatch({ effects: targetLink.of(target) });
    this.#linking = field;
    view.requestMeasure({
      read: (measured) => anchorOf(measured, target.from, target.to),
      write: (anchor) => {
        if (anchor !== null && this.#linking === field && !this.#closed) {
          shown(anchor, target.value);
        }
      },
    });
    return true;
  }

  /**
   * Sets the link over the link field's run to `url`, or takes it away with null, as one undo
   * step, and gives the keyboard back to the text.
   */
  applyLink(url: string | null): void {
    const view = this.#linkView();
    if (view === undefined) return;
    const change = linkChange(view.state, url);
    view.focus();
    if (change !== null) view.dispatch(change);
  }

  /**
   * Closes the link field with nothing changed, the keyboard back in the text.
   */
  closeLink(): void {
    const view = this.#linkView();
    if (view === undefined) return;
    view.dispatch({ effects: targetLink.of(null) });
    view.focus();
  }

  /**
   * The field the link field worked in, which it no longer does.
   */
  #linkView(): FieldView | undefined {
    const field = this.#linking;
    this.#linking = null;
    return field === null || this.#closed ? undefined : this.#views.get(field);
  }

  /**
   * Whether a field is in an IME composition; never once the edit has ended.
   */
  composing(): boolean {
    if (this.#closed) return false;
    return [...this.#views.values()].some((view) => view.composing);
  }

  /**
   * A composition ended in a field: what it made is sent on the next frame (#212).
   */
  compositionEnded(_field: EditField): void {
    if (!this.#closed) this.#sender.compositionEnded();
  }

  /**
   * The edit ended: later updates from fields still on screen are not the edit's any more.
   */
  close(): void {
    this.#closed = true;
  }
}
