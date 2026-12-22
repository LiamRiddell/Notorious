/**
 * @module
 * Parsed HTML for tests, as plain objects: the walk reads the same small node interface a DOM node
 * offers, so its tests run where there is no DOMParser. `element("b", {}, "bold")` is `<b>bold</b>`.
 */
import type { PastedNode } from "../src/editing/pastedLook.ts";

/**
 * A node as a test builds it, its next sibling set when it is put in a parent.
 */
interface BuiltNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly firstChild: PastedNode | null;
  nextSibling: PastedNode | null;
  getAttribute?(name: string): string | null;
}

/**
 * A text node holding `value`.
 */
export function text(value: string): PastedNode {
  return { nodeType: 3, nodeName: "#text", nodeValue: value, firstChild: null, nextSibling: null };
}

/**
 * `children` put in order, each a copy that points at the one after it; answers the first. A
 * string child is a text node.
 */
function linked(children: readonly (PastedNode | string)[]): PastedNode | null {
  let next: PastedNode | null = null;
  // From the last child to the first, so each copy can point at the one after it.
  for (let index = children.length - 1; index >= 0; index--) {
    const child = children[index] ?? "";
    const node: BuiltNode = typeof child === "string" ? { ...text(child) } : { ...child };
    node.nextSibling = next;
    next = node;
  }
  return next;
}

/**
 * An element named `name` with `attributes`, holding `children`; a string child is a text node.
 * Attributes are read from a map, so a name like `__proto__` is only ever a key.
 */
export function element(
  name: string,
  attributes: Readonly<Record<string, string>> = {},
  ...children: readonly (PastedNode | string)[]
): PastedNode {
  return elementOf(name, attributes, children);
}

/**
 * An element as `element` makes it, its children given as a list, so a hundred thousand of them
 * are never spread into a call.
 */
export function elementOf(
  name: string,
  attributes: Readonly<Record<string, string>>,
  children: readonly (PastedNode | string)[],
): PastedNode {
  const read = new Map(Object.entries(attributes));
  return {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    nodeValue: null,
    firstChild: linked(children),
    nextSibling: null,
    getAttribute: (attribute) => read.get(attribute) ?? null,
  };
}

/**
 * A document's body holding `children`.
 */
export function body(...children: readonly (PastedNode | string)[]): PastedNode {
  return elementOf("body", {}, children);
}

/**
 * A document's body holding the list `children`.
 */
export function bodyOf(children: readonly (PastedNode | string)[]): PastedNode {
  return elementOf("body", {}, children);
}

/**
 * `depth` elements named `name`, each inside the one before, the innermost holding `inner`; built
 * without calling itself, so ten thousand levels build as quickly as they walk.
 */
export function nested(name: string, depth: number, inner: PastedNode | string): PastedNode {
  let node = typeof inner === "string" ? text(inner) : inner;
  for (let level = 0; level < depth; level++) node = element(name, {}, node);
  return node;
}
