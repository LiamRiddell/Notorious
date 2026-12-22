/**
 * @module
 * A strict reader for the XML a storage server answers with (#1447): an S3 listing or error, a
 * WebDAV multistatus. It reads elements, their namespaces and their text into a small tree that
 * an adapter then reads through a schema, and it refuses everything XML can do beyond that. A
 * document type declaration is refused outright, so no entity is ever declared, let alone
 * expanded (no "billion laughs", no external entity reaching a file or a host); only the five
 * predefined entities and character references are read. Depth, element count and length are
 * capped, and text that is not well formed (a tag left open by a listing cut short, a closing tag
 * that does not match) is refused rather than guessed at.
 */
import { FormatError } from "@notorious/validation/errors";

/**
 * One element: its namespace and local name, the elements inside it and its own text.
 */
export interface XmlElement {
  /**
   * The namespace its prefix (or the default namespace) is bound to, or `""` for none.
   */
  readonly namespace: string;
  /**
   * Its name without the prefix.
   */
  readonly name: string;
  readonly children: readonly XmlElement[];
  /**
   * The text directly inside it, entities and CDATA read, comments left out.
   */
  readonly text: string;
}

/**
 * The limits a document is read within.
 */
export interface XmlLimits {
  /**
   * The deepest an element may sit, counting the root as 1.
   */
  readonly maxDepth: number;
  /**
   * The most elements a document may hold.
   */
  readonly maxElements: number;
}

/**
 * The limits used when none are given: deep enough for any listing, small enough that a hostile
 * document cannot exhaust the stack.
 */
export const XML_LIMITS: XmlLimits = { maxDepth: 32, maxElements: 4_000_000 };

/**
 * The namespace the `xml` prefix is always bound to.
 */
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

const NAME = /[A-Za-z_][A-Za-z0-9._-]*(?::[A-Za-z_][A-Za-z0-9._-]*)?/y;
const SPACE = /[ \t\r\n]*/y;
const PREDEFINED: ReadonlyMap<string, string> = new Map([
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["quot", '"'],
  ["apos", "'"],
]);

/**
 * Where the reader is in the text, and how many elements it has read.
 */
interface Cursor {
  readonly text: string;
  readonly limits: XmlLimits;
  at: number;
  elements: number;
}

/**
 * An element as it is read: its tag's names and the bindings in scope inside it.
 */
interface OpenTag {
  readonly qualified: string;
  readonly scope: ReadonlyMap<string, string>;
  readonly empty: boolean;
}

/**
 * Refuses the document, saying where and why.
 */
function malformed(cursor: Cursor, why: string): FormatError {
  return new FormatError({
    message: `the server's XML could not be read at character ${cursor.at}: ${why}`,
    context: { at: cursor.at },
  });
}

function startsWith(cursor: Cursor, prefix: string): boolean {
  return cursor.text.startsWith(prefix, cursor.at);
}

function skipSpace(cursor: Cursor): void {
  SPACE.lastIndex = cursor.at;
  SPACE.exec(cursor.text);
  cursor.at = SPACE.lastIndex;
}

/**
 * Moves past `end`, or refuses a document that stops before it.
 */
function skipPast(cursor: Cursor, end: string, what: string): string {
  const found = cursor.text.indexOf(end, cursor.at);
  if (found === -1) throw malformed(cursor, `${what} never ends`);
  const skipped = cursor.text.slice(cursor.at, found);
  cursor.at = found + end.length;
  return skipped;
}

function readName(cursor: Cursor): string {
  NAME.lastIndex = cursor.at;
  const match = NAME.exec(cursor.text);
  if (match === null) throw malformed(cursor, "a name was expected");
  cursor.at = NAME.lastIndex;
  return match[0];
}

/**
 * The character a reference such as `#x41` or `#65` names, refusing NUL, surrogates and code
 * points past Unicode.
 */
function characterOf(cursor: Cursor, reference: string): string {
  const hex = reference.startsWith("#x");
  const digits = reference.slice(hex ? 2 : 1);
  const valid = hex ? /^[0-9A-Fa-f]{1,6}$/.test(digits) : /^[0-9]{1,7}$/.test(digits);
  const code = valid ? Number.parseInt(digits, hex ? 16 : 10) : -1;
  if (code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    throw malformed(cursor, "a character reference names no character");
  }
  return String.fromCodePoint(code);
}

/**
 * Text with its references read: the five predefined entities and character references. Any
 * other entity is refused, since no document here may declare one.
 */
function decodeText(cursor: Cursor, raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replaceAll(/&([^;&]{0,10});?/g, (whole, reference: string) => {
    if (!whole.endsWith(";")) throw malformed(cursor, "an ampersand starts no reference");
    if (reference.startsWith("#")) return characterOf(cursor, reference);
    const predefined = PREDEFINED.get(reference);
    if (predefined === undefined) {
      throw malformed(cursor, "an entity other than the five predefined ones is refused");
    }
    return predefined;
  });
}

/**
 * Skips what may stand between elements outside the root: space, comments and processing
 * instructions. A document type declaration is refused here, before any entity it declares.
 */
function skipMiscellany(cursor: Cursor): void {
  for (;;) {
    skipSpace(cursor);
    if (startsWith(cursor, "<!--")) {
      skipPast(cursor, "-->", "a comment");
    } else if (startsWith(cursor, "<?")) {
      skipPast(cursor, "?>", "a processing instruction");
    } else if (startsWith(cursor, "<!")) {
      throw malformed(cursor, "a document type declaration is refused, and with it any entity");
    } else {
      return;
    }
  }
}

/**
 * Reads one attribute's value, quoted with `"` or `'`.
 */
function readAttributeValue(cursor: Cursor): string {
  const quote = cursor.text[cursor.at];
  if (quote !== '"' && quote !== "'") throw malformed(cursor, "an attribute value is unquoted");
  cursor.at += 1;
  const raw = skipPast(cursor, quote, "an attribute value");
  if (raw.includes("<")) throw malformed(cursor, "an attribute value holds <");
  return decodeText(cursor, raw);
}

/**
 * Reads a tag's attributes up to its `>` or `/>`, and the namespace bindings they make.
 */
function readAttributes(cursor: Cursor, outer: ReadonlyMap<string, string>): OpenTag["scope"] {
  const seen = new Set<string>();
  const scope = new Map(outer);
  for (;;) {
    skipSpace(cursor);
    if (startsWith(cursor, "/>") || startsWith(cursor, ">")) return scope;
    const name = readName(cursor);
    if (seen.has(name)) throw malformed(cursor, "an attribute is given twice");
    seen.add(name);
    skipSpace(cursor);
    if (cursor.text[cursor.at] !== "=") throw malformed(cursor, "an attribute has no value");
    cursor.at += 1;
    skipSpace(cursor);
    const value = readAttributeValue(cursor);
    if (name === "xmlns") scope.set("", value);
    else if (name.startsWith("xmlns:")) scope.set(name.slice(6), value);
  }
}

/**
 * Reads an opening tag, from its `<`.
 */
function readOpenTag(cursor: Cursor, outer: ReadonlyMap<string, string>): OpenTag {
  cursor.at += 1;
  const qualified = readName(cursor);
  const scope = readAttributes(cursor, outer);
  const empty = startsWith(cursor, "/>");
  cursor.at += empty ? 2 : 1;
  return { qualified, scope, empty };
}

/**
 * The namespace and local name of a qualified name, refusing a prefix bound to nothing.
 */
function resolveName(
  cursor: Cursor,
  tag: OpenTag,
): Pick<XmlElement, "namespace" | "name"> {
  const colon = tag.qualified.indexOf(":");
  const prefix = colon === -1 ? "" : tag.qualified.slice(0, colon);
  const name = colon === -1 ? tag.qualified : tag.qualified.slice(colon + 1);
  const namespace = prefix === "xml" ? XML_NAMESPACE : tag.scope.get(prefix);
  if (namespace === undefined) {
    if (prefix === "") return { namespace: "", name };
    throw malformed(cursor, "an element's prefix is bound to no namespace");
  }
  return { namespace, name };
}

/**
 * Reads a closing tag, which must close `tag`.
 */
function readCloseTag(cursor: Cursor, tag: OpenTag): void {
  cursor.at += 2;
  if (readName(cursor) !== tag.qualified) throw malformed(cursor, "a closing tag does not match");
  skipSpace(cursor);
  if (cursor.text[cursor.at] !== ">") throw malformed(cursor, "a closing tag is not closed");
  cursor.at += 1;
}

/**
 * Reads what is inside an element up to its closing tag: text, CDATA, comments, processing
 * instructions and child elements, each child one level deeper.
 */
function readContent(
  cursor: Cursor,
  tag: OpenTag,
  depth: number,
): Omit<XmlElement, "namespace" | "name"> {
  // Text runs up to the next `<`, which opens the closing tag, a section, a comment or a child.
  const children: XmlElement[] = [];
  const text: string[] = [];
  for (;;) {
    const next = cursor.text.indexOf("<", cursor.at);
    if (next === -1) throw malformed(cursor, "an element is never closed");
    text.push(decodeText(cursor, cursor.text.slice(cursor.at, next)));
    cursor.at = next;
    if (startsWith(cursor, "</")) {
      readCloseTag(cursor, tag);
      return { children, text: text.join("") };
    }
    if (startsWith(cursor, "<![CDATA[")) {
      cursor.at += 9;
      text.push(skipPast(cursor, "]]>", "a CDATA section"));
    } else if (startsWith(cursor, "<!--")) {
      skipPast(cursor, "-->", "a comment");
    } else if (startsWith(cursor, "<?")) {
      skipPast(cursor, "?>", "a processing instruction");
    } else if (startsWith(cursor, "<!")) {
      throw malformed(cursor, "a declaration inside an element is refused");
    } else {
      children.push(readElement(cursor, tag.scope, depth + 1));
    }
  }
}

/**
 * Reads one element, from its `<`, at `depth`.
 */
function readElement(
  cursor: Cursor,
  outer: ReadonlyMap<string, string>,
  depth: number,
): XmlElement {
  if (depth > cursor.limits.maxDepth) {
    throw malformed(cursor, `elements nest past ${cursor.limits.maxDepth} levels`);
  }
  cursor.elements += 1;
  if (cursor.elements > cursor.limits.maxElements) {
    throw malformed(cursor, `the document holds more than ${cursor.limits.maxElements} elements`);
  }
  const tag = readOpenTag(cursor, outer);
  const names = resolveName(cursor, tag);
  if (tag.empty) return { ...names, children: [], text: "" };
  return { ...names, ...readContent(cursor, tag, depth) };
}

/**
 * Reads a document and answers its root element. Throws a `FormatError` naming where and why
 * for anything that is not well formed or goes past `limits`, and for any document type
 * declaration.
 */
export function readXml(text: string, limits: XmlLimits = XML_LIMITS): XmlElement {
  const cursor: Cursor = { text, limits, at: text.startsWith("\ufeff") ? 1 : 0, elements: 0 };
  skipMiscellany(cursor);
  if (cursor.text[cursor.at] !== "<") throw malformed(cursor, "no root element");
  const root = readElement(cursor, new Map(), 1);
  skipMiscellany(cursor);
  if (cursor.at !== text.length) throw malformed(cursor, "something follows the root element");
  return root;
}

/**
 * The elements directly inside `element` with this namespace and name.
 */
export function childrenNamed(
  element: XmlElement,
  namespace: string,
  name: string,
): readonly XmlElement[] {
  return element.children.filter((child) => child.namespace === namespace && child.name === name);
}

/**
 * The first element directly inside `element` with this namespace and name, if any.
 */
export function childNamed(
  element: XmlElement,
  namespace: string,
  name: string,
): XmlElement | undefined {
  return element.children.find((child) => child.namespace === namespace && child.name === name);
}
