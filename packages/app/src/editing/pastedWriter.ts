/**
 * @module
 * Writes the text of pasted HTML as a browser lays it out (#204, ADR-0121): runs of spaces and
 * line breaks as one space, none at the start or the end of a line, unless the text keeps its
 * spaces (`pre`); a paragraph, a heading or a list item on a line of its own, with no blank line
 * between blocks that follow one another; a line break (`br`) ending its line, so a trailing one
 * in a paragraph adds nothing and `<p><br></p>` is one blank line. Each piece of text is written
 * with the marks its look holds, as runs, and each line that starts in a list item takes the
 * item's list format. Control characters other than a tab are left out; zero-width and
 * direction characters are kept, for the editor to show.
 */
import {
  type InlineMark,
  type LineFormat,
  lineFormat,
  type ListStyle,
  MAX_INDENT,
  type TextMark,
} from "@notorious/model/blocks";
import { type PastedLook, PLAIN_LOOK } from "./pastedLook.ts";

/**
 * The marks the walk writes, of those a field may take: the ones pasted HTML can say.
 */
export const PASTED_MARKS: readonly InlineMark[] = [
  "bold",
  "italic",
  "underline",
  "strike",
  "link",
];

/**
 * Text written from pasted HTML: its characters, its marks as runs over them, and the list format
 * of its lines, line 0 the first.
 */
export interface PastedText {
  readonly text: string;
  readonly marks: readonly TextMark[];
  readonly lines: readonly LineFormat[];
}

/**
 * A list item open in the walk: its format, and whether a line has taken it yet.
 */
interface OpenItem {
  readonly list: ListStyle;
  readonly indent: number;
  used: boolean;
}

/**
 * A run being written: where it starts and ends, and its value.
 */
interface OpenRun {
  readonly from: number;
  to: number;
  readonly mark: InlineMark;
  readonly value: string | true;
}

/**
 * The value `look` gives `mark`, or null when the text does not take it.
 */
function valueOf(look: PastedLook, mark: InlineMark): string | true | null {
  if (mark === "link") return look.link;
  if (mark === "bold" || mark === "italic" || mark === "underline" || mark === "strike") {
    return look[mark] ? true : null;
  }
  return null;
}

/**
 * Whether a UTF-16 unit is a control character pasted text leaves out: every C0 control but a
 * tab and a line feed, delete, and the C1 controls.
 */
function control(unit: number): boolean {
  return (unit < 0x20 && unit !== 0x09 && unit !== 0x0A) || (unit >= 0x7F && unit <= 0x9F);
}

/**
 * `text` without control characters other than a tab and a line feed, copied only when it holds
 * one.
 */
export function withoutControls(text: string): string {
  let kept = "";
  let from = 0;
  for (let index = 0; index < text.length; index++) {
    if (!control(text.charCodeAt(index))) continue;
    kept += text.slice(from, index);
    from = index + 1;
  }
  return from === 0 ? text : kept + text.slice(from);
}

/**
 * The text of pasted HTML as it is written.
 */
export class PastedWriter {
  readonly #marks: readonly InlineMark[];
  readonly #limit: number;
  readonly #pieces: string[] = [];
  #length = 0;
  readonly #runs: OpenRun[] = [];
  readonly #open = new Map<InlineMark, OpenRun>();
  readonly #lines: LineFormat[] = [];
  readonly #lists: ListStyle[] = [];
  readonly #items: OpenItem[] = [];
  #line = 0;
  #lineClaimed = false;
  #lineHasText = false;
  #breakWaits = false;
  #spaceLook: PastedLook | null = null;

  /**
   * Writes the `marks` a field takes, at most `limit` characters; past it the writer is full.
   */
  constructor(marks: readonly InlineMark[], limit: number) {
    this.#marks = PASTED_MARKS.filter((mark) => marks.includes(mark));
    this.#limit = limit;
  }

  /**
   * Whether more than the limit was written, after which the walk stops.
   */
  get full(): boolean {
    return this.#length > this.#limit;
  }

  /**
   * Writes the characters of a text node with its look.
   */
  text(raw: string, look: PastedLook): void {
    if (look.keepsSpaces) {
      // Kept spaces: each line break in the text ends a line, as a `br` does.
      const lines = raw.replace(/\r\n?/g, "\n").split("\n");
      lines.forEach((line, index) => {
        if (index > 0) this.lineBreak();
        const kept = withoutControls(line);
        if (kept !== "") this.#write(kept, look);
      });
      return;
    }
    // Most text holds no run of spaces to make one, and is read as it is.
    const collapsed = /[\t\n\r\f]| {2}/.test(raw) ? raw.replace(/[ \t\n\r\f]+/g, " ") : raw;
    if (collapsed === "") return;
    const leading = collapsed.startsWith(" ");
    const trailing = collapsed.length > 1 && collapsed.endsWith(" ");
    const core = withoutControls(collapsed.slice(leading ? 1 : 0, trailing ? -1 : undefined));
    if (leading) this.#space(look);
    if (core === "") return;
    this.#write(core.replaceAll("\u00A0", " "), look);
    if (trailing) this.#space(look);
  }

  /**
   * A `br`: the line ends here, and a line with nothing on it before it is a blank line.
   */
  lineBreak(): void {
    this.#flushBreak();
    this.#claim();
    this.#breakWaits = true;
    this.#lineHasText = false;
    this.#spaceLook = null;
  }

  /**
   * The start or the end of a block: what follows goes on a line of its own.
   */
  boundary(): void {
    if (this.#lineHasText) {
      this.#breakWaits = true;
      this.#lineHasText = false;
    }
    this.#spaceLook = null;
  }

  /**
   * The start of a table cell: a space from the cell before it on the same line.
   */
  cell(): void {
    if (this.#lineHasText && !this.#breakWaits) this.#spaceLook = PLAIN_LOOK;
  }

  /**
   * A list opens (`ul` or `ol`): its items are `list` items, one level in from the list round it.
   */
  openList(list: ListStyle): void {
    this.#lists.push(list);
  }

  /**
   * The list closes.
   */
  closeList(): void {
    this.#lists.pop();
  }

  /**
   * A list item opens: the next line to start in it takes its format.
   */
  openItem(): void {
    const depth = this.#lists.length;
    this.#items.push({
      list: this.#lists[depth - 1] ?? "bullet",
      indent: Math.min(MAX_INDENT, Math.max(0, depth - 1)),
      used: false,
    });
  }

  /**
   * The list item closes.
   */
  closeItem(): void {
    this.#items.pop();
  }

  /**
   * What was written.
   */
  finish(): PastedText {
    const marks: TextMark[] = this.#runs.map((run) =>
      run.value === true
        ? { from: run.from, to: run.to, mark: run.mark }
        : { from: run.from, to: run.to, mark: run.mark, value: run.value }
    );
    return { text: this.#pieces.join(""), marks, lines: this.#lines };
  }

  /**
   * A space between words, written only when a word follows it on the same line.
   */
  #space(look: PastedLook): void {
    if (this.#lineHasText && !this.#breakWaits) this.#spaceLook = look;
  }

  /**
   * Writes text that shows: the line break waiting before it, the space waiting before it, then
   * the text.
   */
  #write(text: string, look: PastedLook): void {
    this.#flushBreak();
    this.#claim();
    if (this.#spaceLook !== null) this.#emit(" ", this.#spaceLook);
    this.#spaceLook = null;
    this.#emit(text, look);
    this.#lineHasText = true;
  }

  /**
   * Writes the line break that waits, starting the next line.
   */
  #flushBreak(): void {
    if (!this.#breakWaits) return;
    this.#breakWaits = false;
    this.#spaceLook = null;
    this.#emit("\n", PLAIN_LOOK);
    this.#line++;
    this.#lineClaimed = false;
  }

  /**
   * The line now being written takes the format of the list item it starts in, when that item has
   * given its format to no line yet.
   */
  #claim(): void {
    if (this.#lineClaimed) return;
    this.#lineClaimed = true;
    const item = this.#items[this.#items.length - 1];
    if (item === undefined || item.used) return;
    item.used = true;
    this.#lines.push(lineFormat(this.#line, item.list, item.indent));
  }

  /**
   * Appends characters with the marks of `look`, each mark's run grown or a new one started.
   */
  #emit(text: string, look: PastedLook): void {
    const from = this.#length;
    const to = from + text.length;
    this.#pieces.push(text);
    this.#length = to;
    // Most pasted text holds no mark, and with no run open there is nothing to grow or end.
    const marked = look.bold || look.italic || look.underline || look.strike || look.link !== null;
    if (this.#open.size === 0 && (!marked || text === "\n")) return;
    for (const mark of this.#marks) {
      const value = text === "\n" ? null : valueOf(look, mark);
      const run = this.#open.get(mark);
      if (run !== undefined && run.to === from && run.value === value) {
        run.to = to;
        continue;
      }
      if (value === null) {
        this.#open.delete(mark);
        continue;
      }
      const started: OpenRun = { from, to, mark, value };
      this.#runs.push(started);
      this.#open.set(mark, started);
    }
  }
}
