/**
 * @module
 * Paste and copy inside an open edit (#204, ADR-0121). Ctrl+V in a sticky, a text block or a
 * shape reads the clipboard's HTML first, parsed into an inert document and walked into text with
 * the marks the field takes and, in a text block, its list lines (pastedHtml.ts), else its plain
 * text; Ctrl+Shift+V (`app.text.paste_plain`) and a note, a title or a name take the plain text.
 * Line endings become line feeds and control characters other than a tab are left out; a paste
 * the field cannot hold is refused whole with a note, and one into a one line field is joined with
 * spaces and cut to fit. A paste is one change to the text, one step of the field's undo, and one
 * insertion on the board carrying its marks. A copy or a cut from a field with marks writes the
 * plain text and HTML with the marks. A right click in a field opens the browser's own menu.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+V"] --> EVENT["paste event"]
 *   PLAIN["Ctrl+Shift+V: app.text.paste_plain"] -->|"armed"| EVENT
 *   EVENT -->|"rich field, HTML"| WALK["htmlToPasted"]
 *   EVENT -->|"plain"| TEXT["text/plain"]
 *   WALK & TEXT --> ROOM{"Fits the field?"}
 *   ROOM -->|"no"| REFUSE["Refused with a note"]
 *   ROOM -->|"yes"| CHANGE["One transaction: text, marks, lines"]
 *   CHANGE --> SYNC["FieldSync: one board.text.insert with marks"]
 * ```
 */
import {
  EditorSelection,
  type EditorState,
  type Extension,
  StateEffect,
  StateField,
} from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { codemirrorNow } from "../codemirror/host.ts";
import { translate } from "../language.ts";
import { MAX_PASTED_HTML } from "@notorious/commands";
import { ignoreExpected } from "@notorious/validation/errors";
import { MAX_TEXT_MARKS } from "@notorious/protocol";
import type { InlineMark, LineFormat, TextMark } from "@notorious/model/blocks";
import type { EditLink, FieldBehavior } from "../blocks/shared/editingContract.ts";
import { changeMark, marksOf } from "./markField.ts";
import { changeLines, linesOf } from "./lineField.ts";
import { htmlToPasted } from "./pastedHtml.ts";
import type { PastedNode } from "./pastedLook.ts";
import { PASTED_MARKS, withoutControls } from "./pastedWriter.ts";
import { copiedHtml } from "./copiedHtml.ts";

/**
 * The view command whose key, Ctrl+Shift+V, pastes plain text into the field being edited.
 */
export const PLAIN_PASTE_COMMAND = "app.text.paste_plain";

/**
 * How long after Ctrl+Shift+V its paste event is taken as a plain paste, in milliseconds: the
 * browser makes the event while it handles the key, so this only guards against a key whose
 * event never came.
 */
export const PLAIN_PASTE_WINDOW = 1000;

/**
 * Whether a paste keeps the clipboard's formatting (`rich`) or takes its plain text (`plain`).
 */
export type PasteStyle = "rich" | "plain";

/**
 * The clipboard as a paste reads it: its plain text and its HTML, each empty when it holds none,
 * read only when the paste needs it.
 */
export interface PasteData {
  plain(): string;
  html(): string;
}

/**
 * What a paste puts in: the text, its marks and list lines counted from its start, and the marks
 * it sets exactly over its text, taking them away where it does not hold them, rather than taking
 * what the text around it would lend.
 */
export interface Paste {
  readonly text: string;
  readonly marks: readonly TextMark[];
  readonly lines: readonly LineFormat[];
  readonly exact: readonly InlineMark[];
}

/**
 * What a paste does: the change to make, or none, and the note to show, or none.
 */
export interface PasteOutcome {
  readonly change: TransactionSpec | null;
  readonly message: string | null;
}

/**
 * Reads pasted HTML into a tree; null where the page cannot (outside a browser).
 */
export type HtmlParser = (html: string) => PastedNode | null;

/**
 * What a paste the field cannot hold says.
 */
export function pasteTooLong(limit: number): string {
  return translate("pst.tooLong", { limit });
}

/**
 * What a paste cut to fit a one line field says.
 */
export function pasteCut(behavior: FieldBehavior): string {
  return translate("pst.cut", { label: behavior.label, limit: behavior.maxLength });
}

/**
 * Pasted text with Windows and old Mac line breaks as one line feed.
 */
export function lineFeeds(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/**
 * The first `length` UTF-16 units of `text`, one fewer where the last would be half a character.
 */
export function cutAt(text: string, length: number): string {
  if (text.length <= length) return text;
  const end = Math.max(0, length);
  return /[\uD800-\uDBFF]/.test(text[end - 1] ?? "") ? text.slice(0, end - 1) : text.slice(0, end);
}

/**
 * How many characters a paste may put in at each caret: what the field holds past its text once
 * the selected text is gone, shared by the carets.
 */
export function roomOf(state: EditorState, maxLength: number): number {
  const ranges = state.selection.ranges;
  const selected = ranges.reduce((sum, range) => sum + range.to - range.from, 0);
  return Math.floor(Math.max(0, maxLength - (state.doc.length - selected)) / ranges.length);
}

/**
 * Plain text as a paste puts it in, with no marks of its own.
 */
function plainPaste(text: string): Paste {
  return { text, marks: [], lines: [], exact: [] };
}

/**
 * The paste a field's HTML gives: its text, marks and lines as the field takes them; null when
 * there is no HTML to read, it is too large to read in time, or it holds no text (a picture); or
 * `too long` when its text passes `room`. With more runs than a text holds, the text alone.
 */
function richPaste(
  html: string,
  behavior: FieldBehavior,
  room: number,
  parse: HtmlParser,
  marksThere: number,
): Paste | "too long" | null {
  if (html === "" || html.length > MAX_PASTED_HTML) return null;
  const root = parse(html);
  if (root === null) return null;
  const marks = behavior.marks ?? [];
  const pasted = htmlToPasted(root, { marks, lists: behavior.lists === true, maxLength: room });
  if (pasted === null) return "too long";
  if (pasted.text === "") return null;
  if (pasted.marks.length + marksThere > MAX_TEXT_MARKS) return plainPaste(pasted.text);
  return { ...pasted, exact: PASTED_MARKS.filter((mark) => marks.includes(mark)) };
}

/**
 * What a paste into a field of many lines puts in, or the reason it is refused. Text more than
 * twice past the room is refused before anything else is read, since even a text of nothing but
 * Windows line breaks halves only once, so a clipboard of many megabytes is refused at once.
 */
export function readPaste(
  state: EditorState,
  data: PasteData,
  behavior: FieldBehavior,
  style: PasteStyle,
  parse: HtmlParser,
): { readonly paste: Paste } | { readonly refused: string } {
  const refused = { refused: pasteTooLong(behavior.maxLength) };
  const room = roomOf(state, behavior.maxLength);
  const plain = data.plain();
  if (plain.length > 2 * room) return refused;
  if (style === "rich" && behavior.marks !== undefined) {
    const html = data.html();
    if (plain === "" && html.length > MAX_PASTED_HTML) return refused;
    const rich = richPaste(html, behavior, room, parse, marksOf(state).length);
    if (rich === "too long") return refused;
    if (rich !== null) return { paste: rich };
  }
  const text = withoutControls(lineFeeds(plain));
  return text.length > room ? refused : { paste: plainPaste(text) };
}

/**
 * The positions where each line of `text` starts, line 0 first.
 */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

/**
 * The effects that format a paste put in at `at`: the marks it sets exactly taken away over its
 * text, then its own runs set, then the list format of each line it starts. Its first line is the
 * line it goes into, which takes its format only when the paste starts that line.
 */
function formatEffects(state: EditorState, at: number, paste: Paste): StateEffect<unknown>[] {
  const end = at + paste.text.length;
  const effects: StateEffect<unknown>[] = paste.exact.map((mark) =>
    changeMark.of({ from: at, to: end, mark, value: null })
  );
  for (const mark of paste.marks) {
    const value = mark.value ?? true;
    effects.push(changeMark.of({ from: at + mark.from, to: at + mark.to, mark: mark.mark, value }));
  }
  if (paste.lines.length === 0) return effects;
  const starts = lineStarts(paste.text);
  const startsLine = state.doc.lineAt(at).from === at;
  for (const format of paste.lines) {
    const offset = starts[format.line];
    if (offset === undefined || (format.line === 0 && !startsLine)) continue;
    const position = at + offset;
    const indent = format.indent ?? 0;
    effects.push(changeLines.of({ from: position, to: position, list: format.list, indent }));
  }
  return effects;
}

/**
 * The change a paste makes: its text over every selected run or at every caret, with its marks
 * and lines, the caret after it, as one step of the field's undo.
 */
export function pasteChange(state: EditorState, paste: Paste): TransactionSpec {
  const length = paste.text.length;
  const ranged = state.changeByRange((range) => ({
    changes: { from: range.from, to: range.to, insert: paste.text },
    range: EditorSelection.cursor(range.from + length),
    effects: formatEffects(state, range.from, paste),
  }));
  return {
    ...ranged,
    scrollIntoView: true,
    userEvent: "input.paste",
    annotations: codemirrorNow().commands.isolateHistory.of("full"),
  };
}

/**
 * A paste into a one line field (a title, a frame's name, a connector's label): the plain text's
 * lines joined with spaces, cut to fit with a note.
 */
function oneLinePaste(state: EditorState, plain: string, behavior: FieldBehavior): PasteOutcome {
  const room = roomOf(state, behavior.maxLength);
  // Text far past the room is read no further than the room's worth of line breaks.
  const read = plain.slice(0, 2 * room + 2);
  const text = withoutControls(lineFeeds(read)).replace(/\n/g, " ");
  const kept = cutAt(text, room);
  const cut = kept.length < text.length || read.length < plain.length;
  return {
    change: kept === "" ? null : pasteChange(state, plainPaste(kept)),
    message: cut ? pasteCut(behavior) : null,
  };
}

/**
 * What a paste into a field does: the change, the note, or both.
 */
export function pasteOutcome(
  state: EditorState,
  data: PasteData,
  behavior: FieldBehavior,
  style: PasteStyle,
  parse: HtmlParser,
): PasteOutcome {
  if (behavior.singleLine) return oneLinePaste(state, data.plain(), behavior);
  const read = readPaste(state, data, behavior, style, parse);
  if ("refused" in read) return { change: null, message: read.refused };
  if (read.paste.text === "") return { change: null, message: null };
  return { change: pasteChange(state, read.paste), message: null };
}

/**
 * Reads pasted HTML into an inert document, where no script runs and nothing loads, and answers
 * its body; null outside a browser.
 */
export function parseHtml(html: string): PastedNode | null {
  if (typeof DOMParser === "undefined") return null;
  return new DOMParser().parseFromString(html, "text/html").body;
}

/**
 * Reads the clipboard's plain text through the browser's asynchronous clipboard, for a plain
 * paste run from the palette rather than its key; null when the browser refuses.
 */
export async function readClipboardText(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText();
  } catch (error) {
    // The browser refused to read the clipboard (a DOMException), or has none (a TypeError).
    ignoreExpected(error, DOMException, TypeError);
    return null;
  }
}

/**
 * Arms the next paste event as a plain one, at a time from `performance.now()`, or disarms it
 * with null.
 */
export const armPlainPaste = StateEffect.define<number | null>();

/**
 * When Ctrl+Shift+V armed the next paste, or null.
 */
const plainPasteField = StateField.define<number | null>({
  create: () => null,
  update(armed, transaction) {
    let next = armed;
    for (const effect of transaction.effects) {
      if (effect.is(armPlainPaste)) next = effect.value;
    }
    return next;
  },
});

/**
 * Whether a paste event at `now` was armed as a plain one by Ctrl+Shift+V just before.
 */
export function plainPasteArmed(state: EditorState, now: number): boolean {
  const armed = state.field(plainPasteField, false);
  return typeof armed === "number" && now >= armed && now - armed <= PLAIN_PASTE_WINDOW;
}

/**
 * The plain text and HTML a copy of a field's selected text writes, the selected runs joined by
 * line breaks; null with nothing selected, which CodeMirror copies as it does.
 */
export function copiedContent(
  state: EditorState,
  lists: boolean,
): { readonly text: string; readonly html: string } | null {
  const ranges = state.selection.ranges.filter((range) => !range.empty);
  if (ranges.length === 0) return null;
  const marks = marksOf(state);
  const lines = lists ? linesOf(state) : [];
  const texts: string[] = [];
  let html = "";
  for (const { from, to } of ranges) {
    const text = state.sliceDoc(from, to);
    // The marks and list lines over the run, counted from its start and its first line.
    const runs = marks
      .filter((mark) => mark.from < to && mark.to > from)
      .map((mark) => ({
        ...mark,
        from: Math.max(mark.from, from) - from,
        to: Math.min(mark.to, to) - from,
      }));
    const first = state.doc.lineAt(from).number - 1;
    const last = state.doc.lineAt(to).number - 1;
    const formats = lines
      .filter((format) => format.line >= first && format.line <= last)
      .map((format) => ({ ...format, line: format.line - first }));
    texts.push(text);
    html += copiedHtml(text, runs, formats);
  }
  return { text: texts.join("\n"), html };
}

/**
 * The paste event in a field: the clipboard read as the field takes it, armed as a plain paste or
 * not; a note when it is refused or cut. Nothing is pasted from a clipboard with no text (a
 * picture alone), and the browser never puts anything into the field itself.
 */
function onPaste(
  event: ClipboardEvent,
  view: EditorView,
  link: EditLink,
  behavior: FieldBehavior,
): boolean {
  const data = event.clipboardData;
  if (data === null) return false;
  event.preventDefault();
  const plain = plainPasteArmed(view.state, performance.now());
  if (plain) view.dispatch({ effects: armPlainPaste.of(null) });
  const outcome = pasteOutcome(
    view.state,
    { plain: () => data.getData("text/plain"), html: () => data.getData("text/html") },
    behavior,
    plain ? "plain" : "rich",
    parseHtml,
  );
  if (outcome.message !== null) link.refuse(outcome.message);
  if (outcome.change !== null) view.dispatch(outcome.change);
  return true;
}

/**
 * A copy or a cut in a field whose text takes marks: the plain text and HTML with the marks
 * written, and for a cut the selected text taken out as one step. Nothing selected is left to
 * CodeMirror, which copies the line.
 */
function onCopy(
  event: ClipboardEvent,
  view: EditorView,
  behavior: FieldBehavior,
  cut: boolean,
): boolean {
  const data = event.clipboardData;
  if (data === null || behavior.marks === undefined) return false;
  const copied = copiedContent(view.state, behavior.lists === true);
  if (copied === null) return false;
  event.preventDefault();
  data.clearData();
  data.setData("text/plain", copied.text);
  data.setData("text/html", copied.html);
  if (cut) {
    const changes = view.state.selection.ranges
      .filter((range) => !range.empty)
      .map((range) => ({ from: range.from, to: range.to }));
    view.dispatch({ changes, scrollIntoView: true, userEvent: "delete.cut" });
  }
  return true;
}

/**
 * The extensions of a field's clipboard: paste, copy and cut as the field takes them, and a right
 * click left to the browser's own menu of cut, copy and paste rather than the board's.
 */
export function pasteExtensions(link: EditLink, behavior: FieldBehavior): Extension {
  // CodeMirror's view is in hand by the time a field is made (ADR-0167), so it is read then.
  const { EditorView } = codemirrorNow().view;
  return [
    plainPasteField,
    EditorView.domEventHandlers({
      paste: (event, view) => onPaste(event, view, link, behavior),
      copy: (event, view) => onCopy(event, view, behavior, false),
      cut: (event, view) => onCopy(event, view, behavior, true),
      contextmenu: (event) => {
        event.stopPropagation();
        return false;
      },
    }),
  ];
}
