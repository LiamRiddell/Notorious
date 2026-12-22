/**
 * @module
 * Pasted HTML as text with safe formatting (#204, ADR-0121). The HTML is parsed by the page into
 * an inert document, where nothing runs or loads, and this walks it: paragraphs and line breaks,
 * bold, italic, underline, strikethrough and web or mail links, and, in a field whose lines can be
 * list items, `ul`, `ol` and `li` nested up to four levels in. Every other element gives only its
 * text, and a script, a style or a hidden element gives none. The walk keeps its own stack rather
 * than calling itself, so ten thousand nested elements cost what ten thousand siblings do, and it
 * stops as soon as the text passes the field's limit. It reads a small node interface, which a
 * DOM node is, so tests hand it plain objects.
 *
 * ```mermaid
 * flowchart LR
 *   HTML["text/html"] -->|"DOMParser, inert"| TREE["Nodes"]
 *   TREE -->|"walk, own stack"| LOOK["pastedLook: skip, line, marks"]
 *   LOOK --> WRITER["PastedWriter: spaces, lines, runs"]
 *   WRITER --> TEXT["text, marks, lines"]
 * ```
 */
import type { InlineMark } from "@notorious/model/blocks";
import {
  attributeOf,
  declarationsOf,
  hiddenElement,
  type LinkCache,
  lookOf,
  type PastedLook,
  type PastedNode,
  PLAIN_LOOK,
  skipsContent,
  startsLine,
} from "./pastedLook.ts";
import { type PastedText, PastedWriter } from "./pastedWriter.ts";

/**
 * A DOM element node's type.
 */
const ELEMENT = 1;

/**
 * A DOM text node's type.
 */
const TEXT = 3;

/**
 * What the field pasted into takes: its marks, whether its lines can be list items, and the most
 * characters the paste may hold.
 */
export interface PasteRule {
  readonly marks: readonly InlineMark[];
  readonly lists: boolean;
  readonly maxLength: number;
}

/**
 * One element open in the walk: its next child to read, null once all are read, and the look of
 * its text.
 */
interface OpenElement {
  readonly name: string;
  readonly look: PastedLook;
  next: PastedNode | null;
}

/**
 * Opens an element: answers it to walk into, or null when its content is skipped or it has none
 * (a `br`). A block starts a line, a cell a space, and in a field with lists a list or an item
 * opens.
 */
function open(
  node: PastedNode,
  parent: PastedLook,
  writer: PastedWriter,
  rule: PasteRule,
  links: LinkCache,
): OpenElement | null {
  const name = node.nodeName.toUpperCase();
  if (name === "BR") {
    writer.lineBreak();
    return null;
  }
  if (skipsContent(name)) return null;
  const declarations = declarationsOf(attributeOf(node, "style"));
  if (hiddenElement(node, declarations)) return null;
  if (startsLine(name)) writer.boundary();
  if (name === "TD" || name === "TH") writer.cell();
  if (rule.lists && (name === "UL" || name === "OL")) {
    writer.openList(name === "OL" ? "ordered" : "bullet");
  }
  if (rule.lists && name === "LI") writer.openItem();
  return {
    name,
    look: lookOf(parent, name, node, declarations, links),
    next: node.firstChild,
  };
}

/**
 * Closes an element the walk has read: a block ends its line, and a list or an item closes.
 */
function close(element: OpenElement, writer: PastedWriter, rule: PasteRule): void {
  if (startsLine(element.name)) writer.boundary();
  if (rule.lists && (element.name === "UL" || element.name === "OL")) writer.closeList();
  if (rule.lists && element.name === "LI") writer.closeItem();
}

/**
 * The text, marks and list lines of a parsed HTML tree as a field that takes `rule` holds them,
 * or null when the text would pass `rule.maxLength`. `root` is the document's body; it is walked
 * as a block of its own.
 */
export function htmlToPasted(root: PastedNode, rule: PasteRule): PastedText | null {
  const writer = new PastedWriter(rule.marks, rule.maxLength);
  const links: LinkCache = new Map();
  const stack: OpenElement[] = [{
    name: root.nodeName.toUpperCase(),
    look: PLAIN_LOOK,
    next: root.firstChild,
  }];
  // Depth first, in document order, with the stack in place of the call stack.
  while (stack.length > 0 && !writer.full) {
    const top = stack[stack.length - 1];
    if (top === undefined) break;
    const child = top.next;
    if (child === null) {
      stack.pop();
      close(top, writer, rule);
      continue;
    }
    top.next = child.nextSibling;
    if (child.nodeType === TEXT) writer.text(child.nodeValue ?? "", top.look);
    if (child.nodeType !== ELEMENT) continue;
    const opened = open(child, top.look, writer, rule, links);
    if (opened !== null) stack.push(opened);
  }
  return writer.full ? null : writer.finish();
}
