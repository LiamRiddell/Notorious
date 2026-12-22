/**
 * @module
 * Rich text as it travels (#170, ADR-0121): the marks over a block's text and the list format of
 * its lines. A sticky's, a text block's and a shape's body is plain text with marks laid over it,
 * never Markdown or HTML inside the text, so Solve, search and every plain-text reader see the
 * text as typed. A mark is a run of characters, `from` up to `to` in UTF-16 code units, that is
 * bold, italic, underlined, struck through, linked, colored or highlighted; a line format makes a
 * line a bulleted or numbered list item, indented up to four levels. Which marks and whether lists
 * a kind takes its block definition says (`@notorious/model`). A note takes none: its text is a
 * Solve document, and its emphasis and lists are Markdown it holds as text.
 *
 * Every value here is checked again where it is applied, against the block's own text: a range
 * past the end, a mark the kind does not take or a link outside the web and mail is refused by
 * name, never cut or stored.
 */
import {
  type InferReadonly,
  list,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
} from "@notorious/validation";
import { isHiddenCharacter } from "./hiddenCharacters.ts";

/**
 * The marks a run of text may carry, by the name they are stored and travel under. Bold, italic,
 * underline, color and highlight grow over text typed right after them, as in every editor;
 * strikethrough and a link do not (`EXPANDING_MARKS`).
 */
export const INLINE_MARKS = Object.freeze(
  ["bold", "italic", "underline", "strike", "link", "color", "highlight"] as const,
);

/**
 * One mark's name.
 */
export type InlineMark = (typeof INLINE_MARKS)[number];

/**
 * The marks that hold a value: a link's address, and a color's or a highlight's color. Every
 * other mark is on or off.
 */
export const VALUED_MARKS: readonly InlineMark[] = Object.freeze(["link", "color", "highlight"]);

/**
 * The marks that grow over text typed at their end, as Loro's `expand: "after"` does.
 */
export const EXPANDING_MARKS: readonly InlineMark[] = Object.freeze([
  "bold",
  "italic",
  "underline",
  "color",
  "highlight",
]);

/**
 * Whether a mark holds a value (a link, a color or a highlight) rather than being on or off.
 */
export function takesValue(mark: InlineMark): boolean {
  return VALUED_MARKS.includes(mark);
}

/**
 * The kinds of list a line may be an item of: a bulleted or a numbered item, or a checklist item,
 * `check` while open and `checked` once done (#1740, ADR-0453, board schema 5).
 */
export const LIST_STYLES = Object.freeze(["bullet", "ordered", "check", "checked"] as const);

/**
 * One kind of list.
 */
export type ListStyle = (typeof LIST_STYLES)[number];

/**
 * The deepest a list item is indented: four levels below the first, as Tab takes it.
 */
export const MAX_INDENT = 4;

/**
 * The longest link address, in characters.
 */
export const MAX_LINK = 2_048;

/**
 * The most marks and line formats one block's read carries. A block holding more (only a board
 * written by hand reaches it) reads with the first of them.
 */
export const MAX_TEXT_MARKS = 100_000;

/**
 * A position in a block's text, in UTF-16 code units.
 */
const POSITION = number({
  min: 0,
  max: Number.MAX_SAFE_INTEGER,
  whole: true,
  description: "A position in the text, in UTF-16 code units",
});

/**
 * One run of marked text: from `from` up to `to`, the mark, and its value for a link (the
 * address) or a color (a palette color's name or `#rrggbb`).
 */
export const TEXT_MARK = refine(
  object({
    from: POSITION,
    to: POSITION,
    mark: oneOf(INLINE_MARKS, "bold, italic, underline, strike, link, color or highlight"),
    value: optional(
      text({ max: MAX_LINK, description: "A link's address, or a color's name or #rrggbb" }),
    ),
  }),
  (mark) => mark.from < mark.to,
  "must run from a position to a later one",
);

/**
 * One run of marked text.
 */
export type TextMark = InferReadonly<typeof TEXT_MARK>;

/**
 * One line's list format: the line, counted from 0, whether it is a bulleted or a numbered item,
 * and how far it is indented, 0 (left out) to 4.
 */
export const LINE_FORMAT = object({
  line: number({
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    whole: true,
    description: "The line, counted from 0",
  }),
  list: oneOf(LIST_STYLES, "bullet, ordered, check or checked"),
  indent: optional(
    number({ min: 0, max: MAX_INDENT, whole: true, description: "Levels of indent, 0 to 4" }),
  ),
});

/**
 * One line's list format.
 */
export type LineFormat = InferReadonly<typeof LINE_FORMAT>;

/**
 * The marks over a block's text, in order of where they start.
 */
export const TEXT_MARKS = list(TEXT_MARK, {
  max: MAX_TEXT_MARKS,
  description: "Runs of marked text: bold, italic, underline, strike, a link, a color or highlight",
});

/**
 * The list format of a block's lines, one entry for each line that is a list item.
 */
export const TEXT_LINES = list(LINE_FORMAT, {
  max: MAX_TEXT_MARKS,
  description: "The lines that are list items, each once",
});

/**
 * The addresses a link may go to: the web and mail. Anything else, `javascript:`, `data:`,
 * `file:` and the rest, is refused.
 */
export const LINK_SCHEMES = Object.freeze(["http:", "https:", "mailto:"] as const);

/**
 * What a link outside the web and mail is refused with.
 */
export const LINK_REFUSAL = "Only web and mail links are allowed";

/**
 * A link read: its address as stored, or why it is refused.
 */
export type LinkReading =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly message: string };

/**
 * A scheme at the start of an address: letters, digits, `+`, `-` and `.`, then a colon. A part
 * before the colon that holds a dot is a domain with a port (`example.com:8080`), not a scheme.
 */
const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/**
 * Whether an address holds a character none may: a hidden character (a control, a zero-width or
 * other invisible character, a direction character, which hide what an address really says), or
 * a line or paragraph separator.
 */
function hasUnsafeCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    // The shared hidden set holds the C1 controls too; line separators are not hidden but end
    // an address all the same.
    if (isHiddenCharacter(code)) return true;
    if (code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

/**
 * Reads a link as typed or sent into the address it is stored as: trimmed, `https://` put in front
 * of a bare domain (`example.com`), and written as the URL standard writes it, a host in other
 * scripts as punycode, so a look-alike letter shows. Refused with `LINK_REFUSAL` for any scheme
 * but `http:`, `https:` and `mailto:` and for a path or share with no scheme (`\\server\share`,
 * `//server`, `/folder`), which would otherwise be read as a web address; and by name for an
 * address that is empty, too long, holds a control or direction character, or does not parse.
 */
export function readLink(value: string): LinkReading {
  const typed = value.trim();
  // What the text is refused for before it is read as an address at all.
  if (typed === "") return { ok: false, message: "A link needs an address" };
  if (typed.length > MAX_LINK) return TOO_LONG;
  if (hasUnsafeCharacter(typed)) {
    return { ok: false, message: "A link cannot hold control or direction characters" };
  }
  const scheme = SCHEME.exec(typed)?.[1];
  const hasScheme = scheme !== undefined && !scheme.includes(".");
  if (hasScheme && !LINK_SCHEMES.some((allowed) => allowed === `${scheme.toLowerCase()}:`)) {
    return { ok: false, message: LINK_REFUSAL };
  }
  // A bare domain is a web address; the URL standard then reads it and writes it its own way.
  if (!hasScheme && PATH_START.test(typed)) return { ok: false, message: LINK_REFUSAL };
  const full = hasScheme ? typed : `https://${typed}`;
  const url = parsedUrl(full);
  if (url === null) return NO_ADDRESS;
  if (!LINK_SCHEMES.some((allowed) => allowed === url.protocol)) {
    return { ok: false, message: LINK_REFUSAL };
  }
  const reaches = url.protocol === "mailto:" ? url.pathname !== "" : url.hostname !== "";
  if (!reaches) return NO_ADDRESS;
  const href = withoutAddedSlash(url, full);
  return href.length > MAX_LINK ? TOO_LONG : { ok: true, url: href };
}

/**
 * How a path or a file share starts: a slash or a backslash.
 */
const PATH_START = /^[\\/]/;

/**
 * The refusal of an address longer than a link holds.
 */
const TOO_LONG: LinkReading = Object.freeze({
  ok: false,
  message: `A link is at most ${MAX_LINK.toLocaleString("en-US")} characters`,
});

/**
 * The refusal of text that is no web or mail address.
 */
const NO_ADDRESS: LinkReading = Object.freeze({
  ok: false,
  message: "That is not a web or mail address",
});

/**
 * An address as the URL standard reads it, or null when it reads none.
 */
function parsedUrl(address: string): URL | null {
  // The URL standard refuses the text, which is the answer: no address.
  return URL.parse(address);
}

/**
 * A web address as the URL standard writes it, less the `/` it adds after a bare host that was
 * typed without one: `example.com` is stored as `https://example.com`, as typed.
 */
function withoutAddedSlash(url: URL, typed: string): string {
  const bare = url.pathname === "/" && url.search === "" && url.hash === "" &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*\//.test(typed);
  return bare && url.href.endsWith("/") ? url.href.slice(0, -1) : url.href;
}
