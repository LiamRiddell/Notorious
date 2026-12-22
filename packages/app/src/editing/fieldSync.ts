/**
 * @module
 * One field of an open edit kept in step with the board while the person types
 * (docs/architecture/block-modules.md, Typing as it happens). The field holds three things: the
 * board's text as far as the page knows it (`base`, including what was sent), the changes typed
 * since (`unsent`) and the change on its way (`sending`). Typing composes CodeMirror's change
 * sets, so a keystroke builds no string. A send turns the unsent changes into the smallest
 * registered commands. A change someone else made, which can land when the person paused past
 * the editing lock, is mapped through what the person typed and laid into the editor, so
 * neither side's typing is lost and every replica ends with the same text.
 *
 * A body whose text holds marks (a sticky's, a text block's or a shape's, ADR-0121) keeps the
 * board's marks beside its text and reads the editor's when it sends: each insertion carries
 * exactly the marks the editor shows on it, and marks set or taken away on text already there go
 * after the text as formats (markSync.ts). Someone else's marks are laid into the editor while
 * the person has none of their own waiting.
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["Keystroke: ChangeSet"] -->|"compose"| UNSENT["unsent"]
 *   UNSENT -->|"send: commands"| SENDING["sending"]
 *   SENDING -->|"done"| BASE["base"]
 *   SENDING -->|"refused: put back"| UNSENT
 *   REMOTE["Someone else's text"] -->|"mapped through unsent"| EDITOR["The editor"]
 * ```
 */
import { ChangeSet, Text } from "@codemirror/state";
import {
  joinMarks,
  type LineFormat,
  sameLines,
  sameMarks,
  type TextMark,
} from "@notorious/model/blocks";
import { MAX_OPERATION_TEXT, MAX_OPERATIONS } from "@notorious/protocol";
import type { CommandCall } from "../edits.ts";
import { type BodyEdit, markCalls, marksAfterEdits, marksWithin } from "./markSync.ts";
import { linesAfterEdits, linesWithin, listCalls, touchesLines } from "./lineSync.ts";

/**
 * Which stored text a field is: the title, set whole by a rename, or the body, edited by
 * insertions and deletions.
 */
export type SyncedField = "title" | "text";

/**
 * A change to a field's text, as `changeBetween` makes it and a remote edit maps onto the text the
 * person sees; the name a plugin's editor reads it by, so it never imports the editor's library.
 */
export type TextChanges = ChangeSet;

/**
 * A string as CodeMirror's document text. Only a line feed breaks a line, as the editors' line
 * separator says, so every position in the editor is the same position on the board.
 */
export function textOf(value: string): Text {
  return Text.of(value.split("\n"));
}

/**
 * Whether a CodeMirror text holds exactly `value`, line breaks read as one character each.
 */
export function sameText(text: Text, value: string): boolean {
  return text.length === value.length && text.toString() === value;
}

/**
 * Whether a UTF-16 unit is the first or the second half of a character made of two.
 */
const HIGH = /[\uD800-\uDBFF]/;
const LOW = /[\uDC00-\uDFFF]/;

/**
 * The one change that turns `before` into `after`: the part between their common start and
 * their common end, never splitting a character made of two UTF-16 units.
 */
export function changeBetween(before: string, after: string): ChangeSet {
  let start = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < shortest - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) end++;
  if (start > 0 && HIGH.test(before[start - 1] ?? "")) start--;
  if (end > 0 && LOW.test(before[before.length - end] ?? "")) end--;
  const from = start, to = before.length - end;
  const insert = after.slice(start, after.length - end);
  return ChangeSet.of(from === to && insert === "" ? [] : [{ from, to, insert }], before.length);
}

/**
 * Splits text into pieces of at most MAX_OPERATION_TEXT units, never between the two halves of
 * one character, so each piece is one insertion the board takes.
 */
export function insertionPieces(text: string, limit: number = MAX_OPERATION_TEXT): string[] {
  const size = Number.isFinite(limit) ? Math.max(2, Math.floor(limit)) : MAX_OPERATION_TEXT;
  const pieces: string[] = [];
  let at = 0;
  while (at < text.length) {
    let end = Math.min(text.length, at + size);
    if (end < text.length && HIGH.test(text[end - 1] ?? "")) end--;
    pieces.push(text.slice(at, end));
    at = end;
  }
  return pieces;
}

/**
 * The editor's list lines over the text after a change, with that text to count lines in.
 */
interface ShownLines {
  readonly formats: readonly LineFormat[];
  readonly text: Text;
}

/**
 * The edits for one replaced range: delete it, then insert the new text piece by piece. With
 * `marks`, the editor's marks over the text after the change, each piece carries exactly the marks
 * over it, and with `lines` the formats of the lines its line breaks start; the inserted text
 * starts at `insertedAt` in that text.
 */
function rangeEdits(
  range: { readonly from: number; readonly to: number; readonly inserted: string },
  insertedAt: number,
  marks: readonly TextMark[] | null,
  lines: ShownLines | null = null,
): BodyEdit[] {
  const { from, to, inserted } = range;
  const edits: BodyEdit[] = [];
  if (to > from) edits.push({ action: "delete", at: from, length: to - from });
  let at = from;
  for (const piece of insertionPieces(inserted)) {
    const start = insertedAt + (at - from);
    const end = start + piece.length;
    const named = lines === null ? [] : linesWithin(lines.formats, lines.text, start, end);
    edits.push({
      action: "insert",
      at,
      text: piece,
      ...(marks === null ? {} : { marks: marksWithin(marks, start, end) }),
      ...(named.length === 0 ? {} : { lines: named }),
    });
    at += piece.length;
  }
  return edits;
}

/**
 * The edits that make a body's text `base` into `base` with `changes` applied: a deletion and
 * insertions per changed range, from the last range to the first so each position is still right
 * when it is applied; when that would pass the most commands one change carries, one range
 * covering them all instead. With `marks`, each insertion carries the editor's marks over it.
 */
export function bodyEdits(
  base: Text,
  changes: ChangeSet,
  marks: readonly TextMark[] | null = null,
  lines: readonly LineFormat[] | null = null,
): BodyEdit[] {
  if (changes.empty) return [];
  const ranges: { from: number; to: number; fromB: number; inserted: string }[] = [];
  changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
    ranges.push({ from: fromA, to: toA, fromB, inserted: inserted.toString() });
  });
  // The editor's lines are counted in the text after the change; none to name, none counted.
  const shown = lines === null || lines.length === 0
    ? null
    : { formats: lines, text: changes.apply(base) };
  const edits = ranges.reverse().flatMap((range) => rangeEdits(range, range.fromB, marks, shown));
  if (edits.length <= MAX_OPERATIONS) return edits;
  // Many scattered ranges (a multi-caret edit): one range from the first change to the last.
  let from = base.length, to = 0, fromB = Number.MAX_SAFE_INTEGER, toB = 0;
  changes.iterChangedRanges((startA, endA, startB, endB) => {
    from = Math.min(from, startA);
    to = Math.max(to, endA);
    fromB = Math.min(fromB, startB);
    toB = Math.max(toB, endB);
  });
  const inserted = changes.apply(base).sliceString(fromB, toB);
  return rangeEdits({ from, to, inserted }, fromB, marks, shown);
}

/**
 * One body edit as the registered command that makes it.
 */
function editCall(id: string, edit: BodyEdit): CommandCall {
  if (edit.action === "delete") {
    return { command: "board.text.delete", input: { id, at: edit.at, length: edit.length } };
  }
  const { at, text, marks, lines } = edit;
  return {
    command: "board.text.insert",
    input: {
      id,
      at,
      text,
      ...(marks === undefined ? {} : { marks: [...marks] }),
      ...(lines === undefined ? {} : { lines: [...lines] }),
    },
  };
}

/**
 * The commands that make the board's text `base` into `base` with `changes` applied. A title is
 * one rename to the whole new title; a body its `bodyEdits`, each insertion carrying the editor's
 * `marks` over it when the body holds marks.
 */
export function commandsFor(
  field: SyncedField,
  id: string,
  base: Text,
  changes: ChangeSet,
  marks: readonly TextMark[] | null = null,
  lines: readonly LineFormat[] | null = null,
): CommandCall[] {
  if (changes.empty) return [];
  if (field === "title") {
    return [{
      command: "board.block.rename",
      input: { id, title: changes.apply(base).toString() },
    }];
  }
  return bodyEdits(base, changes, marks, lines).map((edit) => editCall(id, edit));
}

/**
 * Where a field reads the editor's marks when it sends: the latest state's, read only then.
 */
export type MarksReader = () => readonly TextMark[];

/**
 * Where a field reads the editor's list lines when it sends: the latest state's, read only then.
 */
export type LinesReader = () => readonly LineFormat[];

/**
 * One field of an open edit, kept in step with the board.
 */
export class FieldSync {
  readonly field: SyncedField;
  #base: Text;
  #unsent: ChangeSet;
  #sending: {
    readonly changes: ChangeSet;
    readonly previous: Text;
    readonly previousMarks: readonly TextMark[] | null;
    readonly previousLines: readonly LineFormat[] | null;
  } | null = null;
  /**
   * The board's marks over `base` (ADR-0121), or null for a field whose text holds none: a title,
   * a note's text.
   */
  #baseMarks: readonly TextMark[] | null;
  /**
   * The editor's marks, read when a change is sent; null until the editor has said where.
   */
  #marks: MarksReader | null = null;
  /**
   * Whether the person set or took away a mark since the last send, which a send must carry
   * even with no text typed.
   */
  #marked = false;
  /**
   * The board's list lines over `base` (ADR-0121), or null for a field whose text holds none:
   * every body but a text block's.
   */
  #baseLines: readonly LineFormat[] | null;
  /**
   * The editor's list lines, read when a change is sent; null until the editor has said where.
   */
  #lines: LinesReader | null = null;
  /**
   * Whether the person listed, indented or unlisted a line since the last send.
   */
  #listed = false;

  /**
   * Starts from the board's value and, for a body holding marks, its `marks`, and for one holding
   * list lines, its `lines`; with a `draft` that differs (text kept from an edit that could not be
   * saved), the difference is typing not yet sent.
   */
  constructor(
    field: SyncedField,
    board: string,
    draft: string = board,
    marks: readonly TextMark[] | null = null,
    lines: readonly LineFormat[] | null = null,
  ) {
    this.field = field;
    this.#base = textOf(board);
    this.#unsent = draft === board
      ? ChangeSet.empty(this.#base.length)
      : changeBetween(this.#base.toString(), draft);
    this.#baseMarks = marks === null ? null : joinMarks(marks);
    this.#baseLines = lines === null ? null : [...lines];
  }

  /**
   * Whether typing, a mark or a list line waits to be sent.
   */
  get dirty(): boolean {
    return !this.#unsent.empty || this.#marked || this.#listed;
  }

  /**
   * Whether a change is on its way to the board.
   */
  get busy(): boolean {
    return this.#sending !== null;
  }

  /**
   * The text as the person sees it: the board's, with what is on its way and what was typed.
   */
  current(): string {
    return this.#unsent.apply(this.#base).toString();
  }

  /**
   * The marks as the person sees them: the editor's once it has said, else the board's moved
   * through what was typed; null for a field whose text holds none.
   */
  currentMarks(): readonly TextMark[] | null {
    if (this.#baseMarks === null) return null;
    if (this.#marks !== null) return this.#marks();
    return marksAfterEdits(this.#baseMarks, bodyEdits(this.#base, this.#unsent));
  }

  /**
   * The list lines as the person sees them: the editor's once it has said, else the board's moved
   * through what was typed; null for a field whose text holds none.
   */
  currentLines(): readonly LineFormat[] | null {
    if (this.#baseLines === null) return null;
    if (this.#lines !== null) return this.#lines();
    const edits = bodyEdits(this.#base, this.#unsent);
    return linesAfterEdits(this.#baseLines, this.#base.toString(), edits);
  }

  /**
   * The person typed: `changes` apply to the text as they see it, and `marks` and `lines` read
   * the editor's marks and list lines after them.
   */
  local(changes: ChangeSet, marks?: MarksReader, lines?: LinesReader): void {
    this.#unsent = this.#unsent.compose(changes);
    if (marks !== undefined) this.#marks = marks;
    if (lines !== undefined) this.#lines = lines;
  }

  /**
   * The person listed, indented or unlisted lines (ADR-0121): `lines` reads the editor's list
   * lines after it.
   */
  listed(lines: LinesReader): void {
    if (this.#baseLines === null) return;
    this.#lines = lines;
    this.#listed = true;
  }

  /**
   * The person set or took away a mark (ADR-0121): `marks` reads the editor's marks after it.
   */
  marked(marks: MarksReader): void {
    if (this.#baseMarks === null) return;
    this.#marks = marks;
    this.#marked = true;
  }

  /**
   * The commands that send what was typed and marked, which are then on their way; none when
   * nothing waits or a change is already on its way. A body holding marks sends each insertion with
   * the marks the editor shows on it, then a format for each mark that differs from what the board
   * will hold once the text lands.
   */
  send(id: string): CommandCall[] {
    if (this.#sending !== null || !this.dirty) return [];
    const marks = this.currentMarks();
    const lines = this.currentLines();
    // The text first, each insertion with its marks and lines; then what is set on text there.
    const calls = commandsFor(this.field, id, this.#base, this.#unsent, marks, lines);
    this.#sending = {
      changes: this.#unsent,
      previous: this.#base,
      previousMarks: this.#baseMarks,
      previousLines: this.#baseLines,
    };
    if (this.#baseMarks !== null && marks !== null) {
      const landed = marksAfterEdits(this.#baseMarks, bodyEdits(this.#base, this.#unsent, marks));
      calls.push(...markCalls(id, landed, marks));
      this.#baseMarks = joinMarks(marks);
    }
    if (this.#baseLines !== null && lines !== null) {
      calls.push(...this.#listCalls(id, this.#baseLines, lines));
      this.#baseLines = [...lines];
    }
    this.#base = this.#unsent.apply(this.#base);
    this.#unsent = ChangeSet.empty(this.#base.length);
    this.#marked = false;
    this.#listed = false;
    return calls;
  }

  /**
   * The list calls a send carries after its text: each line whose format differs between what the
   * board holds once the text lands and what the editor shows. Nothing is worked out for a text
   * with no list lines on either side.
   */
  #listCalls(id: string, base: readonly LineFormat[], lines: readonly LineFormat[]): CommandCall[] {
    if (base.length === 0 && lines.length === 0) return [];
    const edits = bodyEdits(this.#base, this.#unsent, null, lines);
    const landed = touchesLines(edits)
      ? linesAfterEdits(base, this.#base.toString(), edits)
      : [...base];
    return listCalls(id, landed, lines, this.#unsent.apply(this.#base));
  }

  /**
   * The change on its way was applied, or refused; a refused change waits again with
   * everything typed after it, its marks to be sent again with it.
   */
  sent(applied: boolean): void {
    const sending = this.#sending;
    if (sending === null) return;
    this.#sending = null;
    if (applied) return;
    this.#base = sending.previous;
    this.#unsent = sending.changes.compose(this.#unsent);
    this.#baseMarks = sending.previousMarks;
    if (this.#baseMarks !== null) this.#marked = true;
    this.#baseLines = sending.previousLines;
    if (this.#baseLines !== null) this.#listed = true;
  }

  /**
   * The board holds `value` now, with nothing on its way. Answers the change someone else made,
   * mapped onto the text the person sees, or null when the board holds what the page expects.
   */
  remote(value: string): ChangeSet | null {
    if (this.#sending !== null || sameText(this.#base, value)) return null;
    const theirs = changeBetween(this.#base.toString(), value);
    const mapped = theirs.map(this.#unsent);
    this.#unsent = this.#unsent.map(theirs, true);
    this.#base = textOf(value);
    return mapped;
  }

  /**
   * The board holds `marks` over the text `remote` was last told of, with nothing on its way
   * (ADR-0121). Answers the marks to lay into the editor when someone else changed them, or null
   * when the editor shows them already or the person has marks of their own waiting to be sent,
   * which go first. `textChanged` says someone else's text was laid in too, after which the
   * editor's marks over the person's own typing cannot be read in the board's places, so the
   * board's marks wait for the next send.
   */
  remoteMarks(marks: readonly TextMark[], textChanged: boolean): TextMark[] | null {
    if (this.#baseMarks === null || this.#sending !== null) return null;
    this.#baseMarks = joinMarks(marks);
    if (this.#marked) return null;
    const shown = this.#marks?.() ?? null;
    if (this.#unsent.empty) {
      return shown !== null && sameMarks(shown, this.#baseMarks) ? null : [...this.#baseMarks];
    }
    if (textChanged || shown === null) return null;
    const next = marksAfterEdits(this.#baseMarks, bodyEdits(this.#base, this.#unsent, shown));
    return sameMarks(shown, next) ? null : next;
  }

  /**
   * The board holds `lines` over the text `remote` was last told of, with nothing on its way
   * (ADR-0121). Answers the lines to lay into the editor when someone else changed them, or null
   * when the editor shows them already or the person has lines of their own waiting, which go
   * first; as `remoteMarks`, the board's lines wait for the next send once someone else's text
   * was laid in over the person's own typing.
   */
  remoteLines(lines: readonly LineFormat[], textChanged: boolean): LineFormat[] | null {
    if (this.#baseLines === null || this.#sending !== null) return null;
    this.#baseLines = [...lines];
    if (this.#listed) return null;
    const shown = this.#lines?.() ?? null;
    if (this.#unsent.empty) {
      return shown !== null && sameLines(shown, lines) ? null : [...lines];
    }
    if (textChanged || shown === null) return null;
    const edits = bodyEdits(this.#base, this.#unsent, null, shown);
    const next = linesAfterEdits(lines, this.#base.toString(), edits);
    return sameLines(shown, next) ? null : next;
  }
}
