/**
 * @module
 * What text pasted from another app becomes (#193, ADR-0095): one note, the same for a person's
 * Ctrl+V and an agent's `board.clipboard.paste`. Plain text is kept as typed, its leading Markdown
 * heading becoming the note's title; a lone http or https address becomes a note holding the
 * link, titled with its host in ASCII (punycode), so a look-alike name shows what it is; HTML is
 * read as text into Markdown (headings, lists, emphasis, links, code and quotes; everything else
 * dropped), never run, loaded or styled. Every result is normalized the same way.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["text"] --> URL{"One http(s) address?"}
 *   URL -->|"yes"| LINK["Note: host, address"]
 *   URL -->|"no"| TITLE["Leading heading as title"]
 *   HTML["html"] --> MARKDOWN["htmlToMarkdown"] --> NOTE["Note"]
 *   TITLE --> NOTE
 *   LINK & NOTE --> NORMAL["normalizePasted: LF, no control characters, trimmed end"]
 * ```
 */
import { CommandError } from "./registry.ts";

/**
 * The most characters a pasted note may hold: the model's text limit.
 */
export const MAX_PASTED_TEXT = 1_000_000;

/**
 * The most HTML a paste reads: ten times the text limit, since markup is mostly tags.
 */
export const MAX_PASTED_HTML = 10_000_000;

/**
 * What a paste refused for its size says.
 */
export const TOO_MUCH_TEXT = "Too much text to paste (limit 1,000,000 characters)";

/**
 * The most a title may hold; a longer leading heading stays in the text.
 */
const MAX_PASTED_TITLE = 500;

/**
 * What a paste from another app holds: text (pasted as it is with `asIs`, skipping the address
 * check), HTML, or an address.
 */
export type PastedContent =
  | { readonly text: string; readonly asIs?: boolean | undefined }
  | { readonly html: string }
  | { readonly url: string };

/**
 * The note a paste makes: its title (empty for none) and its text.
 */
export interface PastedNote {
  readonly title: string;
  readonly text: string;
}

/**
 * Whether a UTF-16 unit is a control character pasted text drops: every C0 control but tab and
 * line feed, delete, and the C1 controls. Zero-width and bidirectional marks are kept; the board
 * shows them.
 */
function dropped(unit: number): boolean {
  return (unit < 0x20 && unit !== 0x09 && unit !== 0x0A) || (unit >= 0x7F && unit <= 0x9F);
}

/**
 * `text` without the control characters pasted text drops, copied only when it holds one.
 */
function withoutControls(text: string): string {
  let kept = "";
  let from = 0;
  for (let index = 0; index < text.length; index++) {
    if (!dropped(text.charCodeAt(index))) continue;
    kept += text.slice(from, index);
    from = index + 1;
  }
  return from === 0 ? text : kept + text.slice(from);
}

/**
 * Pasted text as a note holds it: line breaks as line feeds, control characters other than tab
 * and line feed dropped, and the end trimmed (a trailing newline from Word included). A lone
 * surrogate is refused, never mended.
 */
export function normalizePasted(text: string): string {
  if (!text.isWellFormed()) {
    throw new CommandError("invalid", "The pasted text holds a broken character");
  }
  const kept = withoutControls(text.replace(/\r\n?/g, "\n"));
  // Spaces, tabs and line feeds off the end; a byte order mark or other mark there stays.
  let end = kept.length;
  while (end > 0 && " \t\n".includes(kept[end - 1] ?? "")) end--;
  return kept.slice(0, end);
}

/**
 * The address `text` is when the whole of it, trimmed, is one http or https URL; otherwise null.
 * Every other scheme (`javascript:`, `data:`, `file:`) is text.
 */
export function singleUrl(text: string): URL | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 8_192 || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  // Text that is not a URL parses as null.
  const url = URL.parse(trimmed);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== ""
    ? url
    : null;
}

/**
 * The title a first line holds when it is a Markdown heading, else an empty string: up to three
 * spaces, one to six hashes, a space or tab, the title, and optional closing hashes. Read with
 * loops from each end, so the time is linear in the line however many spaces or hashes it holds
 * (#804). A line separator in the line is no heading, as the pattern this replaced never crossed
 * one.
 */
function headingTitle(line: string): string {
  if (line.includes("\u2028") || line.includes("\u2029")) return "";
  let start = 0;
  while (start < 3 && line[start] === " ") start++;
  const hashesFrom = start;
  while (line[start] === "#") start++;
  const hashes = start - hashesFrom;
  if (hashes < 1 || hashes > 6 || (line[start] !== " " && line[start] !== "\t")) return "";
  let end = line.length;
  // Spaces and tabs, then the closing hashes, then spaces and tabs again, off the end.
  for (const closing of [false, true, false]) {
    while (end > start && (closing ? line[end - 1] === "#" : " \t".includes(line[end - 1] ?? ""))) {
      end--;
    }
  }
  return line.slice(start, end).trim();
}

/**
 * A note's title and text from plain text: a first line that is a Markdown heading becomes the
 * title, and the lines after it the text.
 */
function titled(text: string): PastedNote {
  const end = text.indexOf("\n");
  const first = end === -1 ? text : text.slice(0, end);
  const title = headingTitle(first);
  if (title === "" || title.length > MAX_PASTED_TITLE) return { title: "", text };
  return { title, text: end === -1 ? "" : text.slice(end + 1).replace(/^\n+/, "") };
}

/**
 * The note a paste makes, or null when it holds nothing but space. Refused when it holds more
 * than MAX_PASTED_TEXT characters or a broken character.
 */
export function pastedNote(content: PastedContent): PastedNote | null {
  const note = "html" in content
    ? { title: "", text: normalizePasted(htmlToMarkdown(content.html)) }
    : "url" in content
    ? urlNote(content.url)
    : textNote(content.text, content.asIs === true);
  if (note.title === "" && note.text.trim() === "") return null;
  if (note.text.length > MAX_PASTED_TEXT) throw new CommandError("too_large", TOO_MUCH_TEXT);
  return note;
}

/**
 * The note for plain text: an address alone is a link, unless pasted as it is.
 */
function textNote(text: string, asIs: boolean): PastedNote {
  const normal = normalizePasted(text);
  if (asIs) return { title: "", text: normal };
  return singleUrl(normal) === null ? titled(normal) : urlNote(normal);
}

/**
 * The note for an address: titled with its host in ASCII, holding the address; any other scheme
 * is kept as plain text.
 */
function urlNote(address: string): PastedNote {
  const normal = normalizePasted(address);
  const url = singleUrl(normal);
  return url === null ? { title: "", text: normal } : { title: url.hostname, text: url.href };
}

/**
 * Elements whose content is dropped whole: nothing in them is text a person copied to read.
 */
const DROPPED = new Set([
  "script",
  "style",
  "iframe",
  "noscript",
  "template",
  "head",
  "title",
  "object",
  "embed",
  "svg",
  "math",
  "textarea",
  "select",
  "button",
  "canvas",
  "video",
  "audio",
]);

/**
 * Elements that start and end a paragraph of their own.
 */
const BLOCK_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "nav",
  "aside",
  "figure",
  "figcaption",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "dl",
  "dt",
  "dd",
  "address",
  "details",
  "summary",
  "form",
  "fieldset",
]);

/**
 * The entities pasted HTML uses most; numbered ones are read by number.
 */
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
  ["ndash", String.fromCodePoint(0x2013)],
  ["mdash", String.fromCodePoint(0x2014)],
  ["hellip", "…"],
  ["lsquo", "‘"],
  ["rsquo", "’"],
  ["ldquo", "“"],
  ["rdquo", "”"],
  ["copy", "©"],
]);

/**
 * Text with its entities read: the named ones above and any number that is a character; anything
 * else is left as written.
 */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1] === "x" || name[1] === "X"
        ? Number.parseInt(name.slice(2), 16)
        : Number.parseInt(name.slice(1), 10);
      const character = code > 0 && code <= 0x10FFFF && (code < 0xD800 || code > 0xDFFF);
      return character ? String.fromCodePoint(code) : String.fromCodePoint(0xFFFD);
    }
    return ENTITIES.get(name.toLowerCase()) ?? whole;
  });
}

/**
 * One attribute's value from a tag's text, entities read; empty when it has none.
 */
function attribute(tag: string, name: string): string {
  const found = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return decodeEntities(found?.[2] ?? found?.[3] ?? found?.[4] ?? "");
}

/**
 * A link's address when it is one a note may hold (http, https or mailto), else null.
 */
function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return null;
  // Text that is not a URL parses as null.
  return URL.parse(trimmed)?.href ?? null;
}

/**
 * The deepest a quote or a list nests in the Markdown written: deeper ones read as this deep, so a
 * line's prefix has a fixed size however many tags open (#805).
 */
const MAX_NESTING = 32;

/**
 * Whether `unit` is a space the way `String.prototype.trim` counts one.
 */
function isSpace(unit: string): boolean {
  return /\s/.test(unit);
}

/**
 * `text` with ASCII letters lowercased and every other character kept, so a position found in
 * the result is the same position in `text`. A full lowercase does not keep them: `İ` becomes two
 * characters (#805).
 */
export function asciiLowerCase(text: string): string {
  return text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/**
 * `text` without the line feeds at its end, found by a loop (a pattern anchored at the end
 * backtracks over every run of line feeds) (#805).
 */
export function withoutTrailingLineFeeds(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0x0A) end--;
  return end === text.length ? text : text.slice(0, end);
}

/**
 * The text of preformatted HTML: `<br>` as a line feed, every other tag dropped, entities read.
 * Tags are found with `indexOf`, so a run of `<` with no `>` costs one scan (#805).
 */
function preformattedText(raw: string): string {
  let text = "";
  let at = 0;
  while (at < raw.length) {
    const open = raw.indexOf("<", at);
    if (open === -1) break;
    const close = raw.indexOf(">", open);
    // No `>` anywhere after: nothing further is a tag, and the rest stays as text.
    if (close === -1) break;
    text += raw.slice(at, open);
    if (/^<br\s*\/?>$/i.test(raw.slice(open, close + 1))) text += "\n";
    at = close + 1;
  }
  return decodeEntities(text + raw.slice(at));
}

/**
 * The Markdown being written: finished blocks, and the inline text of the one being read.
 * Inline text is kept as pieces with its length and last character tracked, so adding to a long
 * line never copies it; quotes and lists count past MAX_NESTING without growing; and the output
 * is refused with `too_large` the moment it passes MAX_PASTED_TEXT (#805).
 */
class MarkdownWriter {
  readonly #blocks: { text: string; item: boolean }[] = [];
  #size = 0;
  #pieces: string[] = [];
  #length = 0;
  #prefix = "";
  #item = false;
  #quoteDepth = 0;
  readonly #lists: { ordered: boolean; count: number }[] = [];
  #listDepth = 0;
  readonly #links: { start: number; href: string | null }[] = [];
  #linkDepth = 0;

  /**
   * Refuses the paste when `size` characters of Markdown pass the limit.
   */
  #check(size: number): void {
    if (size > MAX_PASTED_TEXT) throw new CommandError("too_large", TOO_MUCH_TEXT);
  }

  /**
   * Adds a piece to the line being read.
   */
  #append(piece: string): void {
    if (piece === "") return;
    this.#pieces.push(piece);
    this.#length += piece.length;
    // A line ends with at most one space or line feed that flushing trims, so allow two.
    this.#check(this.#size + this.#length - 2);
  }

  /**
   * The last character of the line being read, or an empty string.
   */
  #last(): string {
    return this.#pieces.at(-1)?.at(-1) ?? "";
  }

  /**
   * The line being read, joined; the pieces are left as they were.
   */
  #inline(): string {
    return this.#pieces.join("");
  }

  /**
   * Inline text, its space collapsed.
   */
  text(text: string): void {
    const collapsed = text.replace(/[ \t\n\r\f]+/g, " ");
    const last = this.#last();
    if (collapsed === " " && (this.#length === 0 || last === " ")) return;
    this.#append(this.#length === 0 || last === "\n" ? collapsed.trimStart() : collapsed);
  }

  /**
   * Inline markup written as it is (`**`, `*`, a backtick).
   */
  mark(mark: string): void {
    this.#append(mark);
  }

  /**
   * A line break inside the block.
   */
  lineBreak(): void {
    while (this.#pieces.length > 0) {
      const piece = this.#pieces[this.#pieces.length - 1] ?? "";
      let end = piece.length;
      while (end > 0 && isSpace(piece[end - 1] ?? "")) end--;
      this.#length -= piece.length - end;
      if (end === 0) {
        this.#pieces.pop();
        continue;
      }
      if (end < piece.length) this.#pieces[this.#pieces.length - 1] = piece.slice(0, end);
      break;
    }
    this.#append("\n");
  }

  /**
   * Ends the block being read, and starts the next with `prefix` (a heading's hashes, a list
   * item's marker).
   */
  flush(prefix = "", item = false): void {
    const body = this.#inline().trim();
    if (body !== "") this.#add(this.#prefix + body, this.#item);
    this.#pieces = [];
    this.#length = 0;
    this.#prefix = prefix;
    this.#item = item;
  }

  /**
   * Adds a finished block, each of its lines behind the quote marks.
   */
  #add(text: string, item: boolean): void {
    const quote = "> ".repeat(Math.min(this.#quoteDepth, MAX_NESTING));
    let lines = 1;
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) lines++;
    // The size is checked before the lines are built, so a deep quote cannot make a huge string.
    const size = this.#size + (this.#blocks.length > 0 ? 2 : 0) + text.length +
      lines * quote.length;
    this.#check(size);
    const quoted = quote === "" ? text : text.split("\n").map((line) => quote + line).join("\n");
    this.#blocks.push({ text: quoted, item });
    this.#size = size;
  }

  /**
   * A block written whole, such as a fenced code block.
   */
  block(text: string): void {
    this.flush();
    this.#add(text, false);
  }

  openList(ordered: boolean): void {
    this.flush();
    if (this.#lists.length < MAX_NESTING) this.#lists.push({ ordered, count: 0 });
    else this.#listDepth++;
  }

  closeList(): void {
    this.flush();
    if (this.#listDepth > 0) this.#listDepth--;
    else this.#lists.pop();
  }

  openItem(): void {
    const list = this.#lists.at(-1);
    const depth = Math.max(0, this.#lists.length - 1);
    if (list !== undefined) list.count++;
    const marker = list?.ordered === true ? `${list.count}. ` : "- ";
    this.flush("  ".repeat(depth) + marker, true);
  }

  openQuote(): void {
    this.flush();
    this.#quoteDepth++;
  }

  closeQuote(): void {
    this.flush();
    if (this.#quoteDepth > 0) this.#quoteDepth--;
  }

  openLink(href: string): void {
    if (this.#links.length < MAX_NESTING) {
      this.#links.push({ start: this.#length, href: safeHref(href) });
    } else this.#linkDepth++;
  }

  closeLink(): void {
    if (this.#linkDepth > 0) {
      this.#linkDepth--;
      return;
    }
    const link = this.#links.pop();
    if (link === undefined || link.href === null || link.start >= this.#length) return;
    const tail = this.#takeFrom(link.start);
    const label = tail.trim();
    if (label === "") {
      this.#append(tail);
      return;
    }
    this.#append(`[${label}](${link.href})`);
  }

  /**
   * Removes the line being read from character `start` on, and returns it.
   */
  #takeFrom(start: number): string {
    let need = this.#length - start;
    const taken: string[] = [];
    while (need > 0) {
      const piece = this.#pieces.pop() ?? "";
      this.#length -= Math.min(piece.length, need);
      if (piece.length <= need) {
        taken.push(piece);
        need -= piece.length;
        continue;
      }
      this.#pieces.push(piece.slice(0, piece.length - need));
      taken.push(piece.slice(piece.length - need));
      need = 0;
    }
    return taken.reverse().join("");
  }

  /**
   * The Markdown: blocks a blank line apart, list items one line apart.
   */
  finish(): string {
    this.flush();
    const parts: string[] = [];
    let previous: { item: boolean } | null = null;
    for (const block of this.#blocks) {
      if (previous !== null) parts.push(previous.item && block.item ? "\n" : "\n\n");
      parts.push(block.text);
      previous = block;
    }
    return parts.join("");
  }
}

/**
 * HTML read as text into Markdown: headings, paragraphs, lists, emphasis, links (http, https and
 * mailto only), code, preformatted text and quotes. Scripts, styles, frames, images and every
 * other element are dropped; nothing is run, loaded or styled, since this only reads the text.
 */
export function htmlToMarkdown(html: string): string {
  const writer = new MarkdownWriter();
  const lower = asciiLowerCase(html);
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) {
      writer.text(decodeEntities(html.slice(at)));
      break;
    }
    if (open > at) writer.text(decodeEntities(html.slice(at, open)));
    // A comment or a declaration goes whole.
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end === -1 ? html.length : end + 3;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close === -1) {
      writer.text(decodeEntities(html.slice(open)));
      break;
    }
    const tag = html.slice(open, close + 1);
    at = close + 1;
    const name = /^<\/?([a-z][a-z0-9-]*)/i.exec(tag)?.[1]?.toLowerCase();
    if (name === undefined) {
      // `<!doctype>`, `<?xml?>` and a lone `<` that opens no tag.
      if (!/^<[!?]/.test(tag)) writer.text(decodeEntities(tag));
      continue;
    }
    const ending = tag.startsWith("</");
    if (!ending && DROPPED.has(name) && !tag.endsWith("/>")) {
      const end = lower.indexOf(`</${name}`, at);
      const after = end === -1 ? -1 : html.indexOf(">", end);
      at = after === -1 ? html.length : after + 1;
      continue;
    }
    if (!ending && name === "pre") {
      const end = lower.indexOf("</pre", at);
      const raw = end === -1 ? html.slice(at) : html.slice(at, end);
      const code = preformattedText(raw);
      const body = withoutTrailingLineFeeds(code.startsWith("\n") ? code.slice(1) : code);
      writer.block("```\n" + body + "\n```");
      const after = end === -1 ? -1 : html.indexOf(">", end);
      at = after === -1 ? html.length : after + 1;
      continue;
    }
    element(writer, name, ending, tag);
  }
  return writer.finish();
}

/**
 * What one tag does to the Markdown being written.
 */
function element(writer: MarkdownWriter, name: string, ending: boolean, tag: string): void {
  // A heading opens its block with its hashes and closes it.
  const heading = /^h([1-6])$/.exec(name);
  if (heading !== null) {
    writer.flush(ending ? "" : "#".repeat(Number(heading[1])) + " ");
    return;
  }
  switch (name) {
    // Breaks and rules.
    case "br":
      writer.lineBreak();
      return;
    case "hr":
      writer.block("---");
      return;
    // Lists, their items and quotes nest.
    case "ul":
    case "ol":
      if (ending) writer.closeList();
      else writer.openList(name === "ol");
      return;
    case "li":
      if (ending) writer.flush();
      else writer.openItem();
      return;
    case "blockquote":
      if (ending) writer.closeQuote();
      else writer.openQuote();
      return;
    // Emphasis, code and links stay inline.
    case "strong":
    case "b":
      writer.mark("**");
      return;
    case "em":
    case "i":
      writer.mark("*");
      return;
    case "code":
      writer.mark("`");
      return;
    case "a":
      if (ending) writer.closeLink();
      else writer.openLink(attribute(tag, "href"));
      return;
    // A table's cells are words a space apart; #194 reads tables as tables.
    case "td":
    case "th":
      if (!ending) writer.text(" ");
      return;
    default:
      if (BLOCK_TAGS.has(name)) writer.flush();
  }
}

/**
 * The most a pasted paragraph holds and still becomes a text block; a longer one is a note, which
 * wraps it in a card rather than one line across the board.
 */
export const MOST_PASTED_PARAGRAPH = 1_000;

/**
 * Markdown a line starts with: a heading, a list item, a quote, a fence or a table row.
 */
const MARKDOWN_START = /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|\|)/;

/**
 * The text of a paste of one plain paragraph (rule C4 of ADR-0417), which becomes a text block as
 * the reference whiteboard's does: one line of plain text, no Markdown, no lone address, at most
 * MOST_PASTED_PARAGRAPH characters. Null for anything else, which is a note, a link card or
 * stickies as before.
 */
export function pastedParagraph(text: string): string | null {
  const normal = normalizePasted(text).trim();
  if (normal === "" || normal.includes("\n") || normal.length > MOST_PASTED_PARAGRAPH) return null;
  if (MARKDOWN_START.test(normal) || singleUrl(normal) !== null) return null;
  return normal;
}
