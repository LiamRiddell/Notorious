/**
 * @module
 * One line of a note's Markdown read into what the card, the canvas's middle drawing and the
 * image of the note draw (#1742, note.md section 3): its kind (a blank line, a heading of level 1
 * to 3, a bulleted, numbered or checklist item, a quote, a divider or prose), and its text cut
 * into runs of bold, italic, strike, code and link. The note's text stays plain Markdown; this
 * only reads it, a line at a time and never the whole note, and a line is read once: the result
 * is cached by the line's text.
 *
 * The reading is small on purpose. `**bold**` and `__bold__`, `*italic*` and `_italic_`,
 * `~~strike~~`, `` `code` `` and `[label](address)` are marks, a backslash makes the next
 * punctuation plain, and anything that does not close is the characters as typed. A mark must
 * touch its text and may not sit inside a word, so a sum such as `2*3*4` is never read as italic.
 * A link's address must be http, https or mailto; any other address leaves the label as plain
 * text. A line longer than `MAX_MARKDOWN_LINE` characters is read as plain text, so a hostile
 * line costs nothing.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["A line of the note's text"] --> CACHE{"read before?"}
 *   CACHE -->|"yes"| LINE_READ["MarkdownLine"]
 *   CACHE -->|"no"| KIND["kind: blank, heading, list, quote, divider or prose"]
 *   KIND --> INLINE["inline runs: bold, italic, strike, code, link"]
 *   INLINE --> LINE_READ
 * ```
 */
import { markdownItem } from "./markdownLists.ts";

/**
 * What a line of a note is.
 */
export type MarkdownLineKind =
  | "blank"
  | "heading"
  | "bullet"
  | "ordered"
  | "check"
  | "quote"
  | "divider"
  | "prose";

/**
 * A run of a line's text under one set of marks.
 */
export interface MarkdownRun {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly strike: boolean;
  readonly code: boolean;
  /**
   * The link's address, an http, https or mailto one, or null.
   */
  readonly href: string | null;
}

/**
 * One line of a note read.
 */
export interface MarkdownLine {
  readonly kind: MarkdownLineKind;
  /**
   * A heading's level, 1 to 3 (more `#` read as 3), and 0 for every other kind.
   */
  readonly level: 0 | 1 | 2 | 3;
  /**
   * A list item's level, 0 to 4, and 0 for every other kind.
   */
  readonly indent: number;
  /**
   * A numbered item's number as typed, or null.
   */
  readonly number: number | null;
  /**
   * Whether a checklist item is checked, or null for every other kind.
   */
  readonly checked: boolean | null;
  /**
   * Where the line's text starts in the source line, after its markers; the characters of a task
   * item's box are before it, so `[` of `- [ ] x` is at `start - 4` for a task item.
   */
  readonly start: number;
  /**
   * The text drawn, as runs.
   */
  readonly runs: readonly MarkdownRun[];
  /**
   * Whether any run has a mark, so the line is drawn as prose and never as a sum.
   */
  readonly marked: boolean;
}

/**
 * The longest line that is read for marks, in characters; a longer one is plain text.
 */
export const MAX_MARKDOWN_LINE = 2_000;

/**
 * The most lines kept in the cache before it starts again.
 */
const CACHE_LIMIT = 4_000;

/**
 * The deepest marks may nest.
 */
const MAX_DEPTH = 4;

/**
 * The longest link address read, in characters.
 */
const MAX_ADDRESS = 2_048;

/**
 * A link address that may be followed: http, https or mailto.
 */
const SAFE_ADDRESS = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i;

/**
 * Punctuation a backslash makes plain.
 */
const ESCAPABLE = "\\`*_{}[]()#+-.!~>";

/**
 * A heading line: its `#` marks, then its text.
 */
const HEADING = /^\s*(#+)\s*/;

/**
 * A divider: three or more of one of `-`, `*` and `_`, alone on the line.
 */
const DIVIDER = /^ {0,3}(?:-{3,}|\*{3,}|_{3,}) *$/;

/**
 * A checklist item: its indent, `-` or `*`, the box and its mark, then the text.
 */
const CHECK = /^( *)[-*] \[([ xX])\](?: |$)/;

/**
 * A quote: up to three spaces, `>`, and one optional space.
 */
const QUOTE = /^ {0,3}> ?/;

/**
 * The lines read, by text.
 */
const READ = new Map<string, MarkdownLine>();

/**
 * The run flags in force.
 */
interface Flags {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly strike: boolean;
  readonly href: string | null;
}

/**
 * Whether `character` is a letter or a digit of any script.
 */
function isWordCharacter(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}]/u.test(character);
}

/**
 * Whether `character` is a space of any kind, or nothing.
 */
function isSpace(character: string | undefined): boolean {
  return character === undefined || /\s/u.test(character);
}

/**
 * Where the closing `delimiter` of a mark opened at `from` is in `text`, or -1: it touches the
 * text before it, and for `*` and `_` is not followed by a word character.
 */
function closerOf(text: string, delimiter: string, from: number): number {
  const first = delimiter.charAt(0);
  let at = text.indexOf(delimiter, from);
  while (at !== -1) {
    const before = text.charAt(at - 1);
    const after = text.charAt(at + delimiter.length);
    const escaped = text.charAt(at - 1) === "\\";
    // A longer run of the same character closes at its end: `***` closes `**` with its last two.
    const longer = after === first;
    const touches = at > from && !isSpace(before) && !escaped;
    if (touches && !longer && (first === "~" || !isWordCharacter(after))) return at;
    at = text.indexOf(delimiter, at + 1);
  }
  return -1;
}

/**
 * The delimiter a mark opens with at `index` in `text` and the flag it turns on, or null: `**`,
 * `__`, `~~`, `*` and `_`, the opener followed by text and, for `*` and `_`, not after a word.
 */
function openerAt(
  text: string,
  index: number,
): { delimiter: string; flag: "bold" | "italic" | "strike" } | null {
  const character = text.charAt(index);
  if (character !== "*" && character !== "_" && character !== "~") return null;
  const double = text.charAt(index + 1) === character;
  if (character === "~" && !double) return null;
  const delimiter = double ? character + character : character;
  const after = text.charAt(index + delimiter.length);
  if (isSpace(after) || after === character) return null;
  if (character !== "~" && isWordCharacter(text.charAt(index - 1))) return null;
  const flag = character === "~" ? "strike" : delimiter.length === 2 ? "bold" : "italic";
  return { delimiter, flag };
}

/**
 * The link `[label](address)` starting at `index`, as where it ends and its parts, or null.
 */
function linkAt(
  text: string,
  index: number,
): { end: number; label: string; address: string } | null {
  const close = text.indexOf("](", index + 1);
  if (close === -1) return null;
  const label = text.slice(index + 1, close);
  if (label === "" || label.includes("[") || label.includes("]")) return null;
  // The address ends at the bracket that balances the opening one, so `(1)` may be inside it.
  let depth = 1;
  let end = close + 2;
  while (end < text.length && depth > 0 && end - close - 2 <= MAX_ADDRESS) {
    const at = text.charAt(end);
    depth += at === "(" ? 1 : at === ")" ? -1 : 0;
    end += 1;
  }
  if (depth !== 0) return null;
  return { end, label, address: text.slice(close + 2, end - 1) };
}

/**
 * Adds `text` as a run under `flags`, joining it to the run before when the marks are the same.
 */
function push(runs: MarkdownRun[], text: string, flags: Flags, code: boolean): void {
  if (text === "") return;
  const last = runs[runs.length - 1];
  if (
    last !== undefined && last.bold === flags.bold && last.italic === flags.italic &&
    last.strike === flags.strike && last.code === code && last.href === flags.href
  ) {
    runs[runs.length - 1] = { ...last, text: last.text + text };
    return;
  }
  runs.push({
    text,
    bold: flags.bold,
    italic: flags.italic,
    strike: flags.strike,
    code,
    href: flags.href,
  });
}

/**
 * Reads the marks of `text` into `runs`, under `flags`, at most `MAX_DEPTH` marks deep.
 */
function readInline(text: string, flags: Flags, depth: number, runs: MarkdownRun[]): void {
  let plain = "";
  let index = 0;
  const flush = () => {
    push(runs, plain, flags, false);
    plain = "";
  };
  while (index < text.length) {
    const character = text.charAt(index);
    if (character === "\\" && ESCAPABLE.includes(text.charAt(index + 1))) {
      plain += text.charAt(index + 1);
      index += 2;
      continue;
    }
    const next = depth < MAX_DEPTH ? readMark(text, index, flags, depth, runs, flush) : -1;
    if (next === -1) {
      plain += character;
      index += 1;
    } else index = next;
  }
  flush();
}

/**
 * Reads a code span, a link or an emphasis opened at `index`, adding its runs after `flush` has
 * put down the plain text before it; answers where reading goes on, or -1 when nothing opens.
 */
function readMark(
  text: string,
  index: number,
  flags: Flags,
  depth: number,
  runs: MarkdownRun[],
  flush: () => void,
): number {
  const character = text.charAt(index);
  // A code span first (its text is never read for marks), then a link, then an emphasis.
  if (character === "`") {
    const close = text.indexOf("`", index + 1);
    if (close <= index + 1) return -1;
    flush();
    push(runs, text.slice(index + 1, close), flags, true);
    return close + 1;
  }
  if (character === "[") {
    const link = linkAt(text, index);
    if (link === null) return -1;
    flush();
    const safe = SAFE_ADDRESS.test(link.address);
    readInline(link.label, { ...flags, href: safe ? link.address : flags.href }, depth + 1, runs);
    return link.end;
  }
  const opener = openerAt(text, index);
  if (opener === null) return -1;
  const close = closerOf(text, opener.delimiter, index + opener.delimiter.length);
  if (close === -1) return -1;
  flush();
  const inner = text.slice(index + opener.delimiter.length, close);
  readInline(inner, { ...flags, [opener.flag]: true }, depth + 1, runs);
  return close + opener.delimiter.length;
}

/**
 * The marks of `text` as runs: one plain run when it holds none, or when it is past
 * `MAX_MARKDOWN_LINE`.
 */
export function markdownRuns(text: string): readonly MarkdownRun[] {
  const plain: Flags = { bold: false, italic: false, strike: false, href: null };
  const runs: MarkdownRun[] = [];
  if (text.length > MAX_MARKDOWN_LINE) push(runs, text, plain, false);
  else readInline(text, plain, 0, runs);
  return runs;
}

/**
 * Whether any run carries a mark.
 */
function hasMarks(runs: readonly MarkdownRun[]): boolean {
  return runs.some((run) => run.bold || run.italic || run.strike || run.code || run.href !== null);
}

/**
 * A line of `kind` whose text starts at `start` and reads as `runs`.
 */
function lineOf(
  kind: MarkdownLineKind,
  text: string,
  start: number,
  extra: Partial<Pick<MarkdownLine, "level" | "indent" | "number" | "checked">> = {},
): MarkdownLine {
  const runs = kind === "blank" || kind === "divider" ? [] : markdownRuns(text.slice(start));
  return Object.freeze({
    kind,
    level: extra.level ?? 0,
    indent: extra.indent ?? 0,
    number: extra.number ?? null,
    checked: extra.checked ?? null,
    start,
    runs: Object.freeze(runs),
    marked: hasMarks(runs),
  });
}

/**
 * Reads one line of a note, as `MarkdownLine` says. A line is read once; the next ask for the same
 * text answers from the cache.
 */
export function parseMarkdownLine(line: string): MarkdownLine {
  const known = READ.get(line);
  if (known !== undefined) return known;
  const read = readLine(line);
  if (READ.size >= CACHE_LIMIT) READ.clear();
  READ.set(line, read);
  return read;
}

/**
 * Reads a line without the cache.
 */
function readLine(line: string): MarkdownLine {
  // The kinds are tried from the most specific marker to the least: a blank line, a heading, a
  // divider, a quote, a task item, a list item, and prose when none of them starts the line.
  if (line.trim() === "") return lineOf("blank", line, line.length);
  const heading = HEADING.exec(line);
  if (heading !== null) {
    const hashes = (heading[1] ?? "#").length;
    const level = hashes >= 3 ? 3 : hashes === 2 ? 2 : 1;
    return lineOf("heading", line, heading[0].length, { level });
  }
  if (DIVIDER.test(line)) return lineOf("divider", line, line.length);
  const quote = QUOTE.exec(line);
  if (quote !== null) return lineOf("quote", line, quote[0].length);
  const check = CHECK.exec(line);
  if (check !== null) {
    const indent = Math.min(4, Math.floor((check[1]?.length ?? 0) / 2));
    return lineOf("check", line, check[0].length, { indent, checked: check[2] !== " " });
  }
  const item = markdownItem(line);
  if (item === null) return lineOf("prose", line, 0);
  return lineOf(item.list === "bullet" ? "bullet" : "ordered", line, item.text, {
    indent: item.indent,
    number: item.number,
  });
}

/**
 * The text of `line` the person reads: every run's text, with no marks.
 */
export function markdownPlainText(line: MarkdownLine): string {
  return line.runs.map((run) => run.text).join("");
}

/**
 * Where the box's mark is in a checklist line's source, the one character between `[` and `]`, or
 * -1 for a line that is not a checklist item.
 */
export function checkMarkAt(line: string): number {
  const found = CHECK.exec(line);
  return found === null ? -1 : (found[1]?.length ?? 0) + 3;
}
