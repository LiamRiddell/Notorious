/**
 * @module
 * What one element of pasted HTML means for the text inside it (#204, ADR-0121): whether its text
 * is skipped (a script, a style, a hidden element), whether it starts and ends a line (a
 * paragraph, a heading, a list item), and the marks its text takes. Bold comes from `b`, `strong`
 * and a `font-weight` of 600 or more, and goes with a lighter weight, so Google Docs' wrapper
 * `<b style="font-weight:normal">` bolds nothing; italic from `i`, `em` and `font-style`;
 * underline from `u` and `text-decoration`; strikethrough from `s`, `del`, `strike` and
 * `text-decoration`; a link from `a` with an http, https or mailto address the protocol's link
 * rule accepts. Every name is looked up in a set or a map, so `__proto__` finds nothing.
 */
import { readLink } from "@notorious/protocol";

/**
 * One node of parsed HTML as the walk reads it: an element (`nodeType` 1) with its tag and its
 * attributes, or text (`nodeType` 3). A DOM node is one; a test hands plain objects.
 */
export interface PastedNode {
  readonly nodeType: number;
  /**
   * The tag of an element, in any case; `#text` for text.
   */
  readonly nodeName: string;
  /**
   * The characters of a text node; null for an element.
   */
  readonly nodeValue: string | null;
  /**
   * The node's first child and the child after it, read in turn, which costs a DOM less than
   * indexing its list of children.
   */
  readonly firstChild: PastedNode | null;
  readonly nextSibling: PastedNode | null;
  /**
   * An element's attribute, or null when it has none of that name.
   */
  getAttribute?(name: string): string | null;
}

/**
 * The marks the text inside an element takes, and whether its white space is kept as written.
 */
export interface PastedLook {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  /**
   * The address of the link the text is in, as the link rule writes it, or null.
   */
  readonly link: string | null;
  /**
   * Whether spaces and line breaks are kept as written (`pre`, `white-space: pre`).
   */
  readonly keepsSpaces: boolean;
}

/**
 * The look of text outside every element.
 */
export const PLAIN_LOOK: PastedLook = Object.freeze({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  link: null,
  keepsSpaces: false,
});

/**
 * Elements whose content is never pasted text: code, styles, embedded documents, media, form
 * controls and the document's head.
 */
const SKIPPED: ReadonlySet<string> = new Set([
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
  "NOSCRIPT",
  "IFRAME",
  "FRAME",
  "FRAMESET",
  "OBJECT",
  "EMBED",
  "HEAD",
  "TITLE",
  "META",
  "LINK",
  "BASE",
  "SVG",
  "MATH",
  "CANVAS",
  "AUDIO",
  "VIDEO",
  "PICTURE",
  "SOURCE",
  "TRACK",
  "IMG",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "DATALIST",
]);

/**
 * Elements that start and end a line of their own.
 */
const BLOCKS: ReadonlySet<string> = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BODY",
  "CAPTION",
  "CENTER",
  "DD",
  "DETAILS",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "HTML",
  "LEGEND",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TFOOT",
  "THEAD",
  "TR",
  "UL",
]);

/**
 * The marks a tag sets on, by its name.
 */
const TAG_MARKS: ReadonlyMap<string, "bold" | "italic" | "underline" | "strike"> = new Map([
  ["B", "bold"],
  ["STRONG", "bold"],
  ["I", "italic"],
  ["EM", "italic"],
  ["U", "underline"],
  ["S", "strike"],
  ["DEL", "strike"],
  ["STRIKE", "strike"],
]);

/**
 * Whether an element's content is never pasted text.
 */
export function skipsContent(name: string): boolean {
  return SKIPPED.has(name);
}

/**
 * Whether an element starts and ends a line of its own.
 */
export function startsLine(name: string): boolean {
  return BLOCKS.has(name);
}

/**
 * An element's attribute, or null; a text node or a stand-in with no attributes has none.
 */
export function attributeOf(node: PastedNode, name: string): string | null {
  return node.getAttribute?.(name) ?? null;
}

/**
 * The declarations of an element with no style, shared, since most have none.
 */
const NO_DECLARATIONS: ReadonlyMap<string, string> = new Map();

/**
 * Part of every property name the walk reads: weight, font style, decoration, white space,
 * display and visibility. A style holding none of them is not read at all.
 */
const READ_PROPERTIES = /weight|font-style|decoration|white-space|display|visibility/i;

/**
 * The declarations of a `style` attribute by property, lowercased, `!important` left off. Each
 * is read by its exact name, so `mso-bidi-font-weight` is not `font-weight`, and a property named
 * like an inherited one (`__proto__`) is only ever a key in the map.
 */
export function declarationsOf(style: string | null): ReadonlyMap<string, string> {
  // Most styles a page writes (margins, fonts, colors) say nothing the walk reads.
  if (style === null || !READ_PROPERTIES.test(style)) return NO_DECLARATIONS;
  const declarations = new Map<string, string>();
  // A style longer than any real one is read no further than this.
  for (const part of style.slice(0, 10_000).split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const written = part.slice(colon + 1);
    const value = written.includes("!") ? written.replace(/!\s*important/i, "") : written;
    declarations.set(property, value.trim().toLowerCase());
  }
  return declarations;
}

/**
 * Whether a `font-weight` value is bold (true), not bold (false), or says nothing (null).
 */
export function boldWeight(value: string | undefined): boolean | null {
  if (value === undefined || value === "") return null;
  if (value === "bold" || value === "bolder") return true;
  if (value === "normal" || value === "lighter") return false;
  const weight = Number(value);
  return Number.isFinite(weight) ? weight >= 600 : null;
}

/**
 * Whether an element is hidden: the `hidden` attribute, `display: none` or `visibility: hidden`.
 */
export function hiddenElement(
  node: PastedNode,
  declarations: ReadonlyMap<string, string>,
): boolean {
  return attributeOf(node, "hidden") !== null || declarations.get("display") === "none" ||
    declarations.get("visibility") === "hidden";
}

/**
 * The addresses already read in this paste, so a page linking one address many times reads it
 * once. Kept for one paste only, and bounded.
 */
export type LinkCache = Map<string, string | null>;

/**
 * The address an `a` element links to: an http, https or mailto address the link rule accepts,
 * as it writes it, or null. A relative address, a path and every other scheme are no link.
 */
export function linkOf(node: PastedNode, cache: LinkCache = new Map()): string | null {
  const href = attributeOf(node, "href");
  if (href === null || !/^\s*(?:https?:|mailto:)/i.test(href)) return null;
  const known = cache.get(href);
  if (known !== undefined) return known;
  const read = readLink(href.trim());
  const url = read.ok ? read.url : null;
  if (cache.size < 10_000) cache.set(href, url);
  return url;
}

/**
 * A look being made.
 */
type LookDraft = { -readonly [Key in keyof PastedLook]: PastedLook[Key] };

/**
 * Sets on `look` what an element's style says: its weight, its font style, its decorations and
 * how it keeps white space.
 */
function styled(look: LookDraft, declarations: ReadonlyMap<string, string>): void {
  const weight = boldWeight(declarations.get("font-weight"));
  if (weight !== null) look.bold = weight;
  const fontStyle = declarations.get("font-style");
  if (fontStyle === "italic" || fontStyle === "oblique") look.italic = true;
  else if (fontStyle === "normal") look.italic = false;
  const decoration = `${declarations.get("text-decoration") ?? ""} ${
    declarations.get("text-decoration-line") ?? ""
  }`;
  if (decoration.includes("underline")) look.underline = true;
  if (decoration.includes("line-through")) look.strike = true;
  const spaces = declarations.get("white-space");
  if (spaces !== undefined && spaces !== "") {
    look.keepsSpaces = spaces.startsWith("pre") || spaces === "break-spaces";
  }
}

/**
 * The look of the text inside an element named `name` (in capitals), inside text that looks like
 * `parent`: the tag's mark, then its style, which wins. An element that changes nothing shares
 * its parent's look.
 */
export function lookOf(
  parent: PastedLook,
  name: string,
  node: PastedNode,
  declarations: ReadonlyMap<string, string>,
  links: LinkCache = new Map(),
): PastedLook {
  const mark = TAG_MARKS.get(name);
  if (mark === undefined && name !== "A" && name !== "PRE" && declarations.size === 0) {
    return parent;
  }
  const look: LookDraft = { ...parent };
  if (mark !== undefined) look[mark] = true;
  if (name === "A") look.link = linkOf(node, links) ?? parent.link;
  if (name === "PRE") look.keepsSpaces = true;
  if (declarations.size > 0) styled(look, declarations);
  return look;
}
