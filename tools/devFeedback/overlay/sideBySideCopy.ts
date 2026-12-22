/// <reference lib="dom" />
/**
 * @module
 * The copy of an element that side by side draws (ADR-0639): what may be copied, how the copy is
 * made so that nothing in it can run, and how much of the page's style rules it takes.
 *
 * A copy is made in an inert document (`createHTMLDocument` has no browsing context and no custom
 * element registry), so importing the element runs no constructor of the page's custom elements, loads
 * nothing and starts no script. It is cleaned there, then moved into the panel: scripts, frames,
 * objects, embeds, links, styles and bases are left out, every event handler attribute in any
 * namespace and every script URL are removed, and each custom element becomes a plain `div`.
 * The walk is iterative and counts nodes, so a deep or wide element cannot overflow the stack or
 * freeze the page.
 */

/**
 * How many nodes a copy may hold, so a huge element is refused instead of freezing the page.
 */
export const COPY_NODE_LIMIT = 1500;

/**
 * How many ancestors are copied as empty shells around the element, so rules that read a parent's
 * class (`.toolbar button`) still apply to the copy.
 */
export const SHELL_DEPTH = 8;

/**
 * How much of the page's style rules a copy takes, in characters; the rest is left out and the
 * caveat says so.
 */
export const RULE_TEXT_LIMIT = 600_000;

/**
 * How long reading the page's rules may take, in milliseconds, before the rest is left out.
 */
export const RULE_READ_MILLISECONDS = 25;

/**
 * Tags a copy replaces with an empty `div`: they run script, load another page or hold state a copy
 * cannot keep.
 */
export const LEFT_OUT = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "frame",
  "frameset",
  "link",
  "portal",
]);

/**
 * Tags a copy drops outright: they change the rest of the page (rules, the base of every URL).
 */
const DROPPED = new Set(["style", "base", "meta", "noscript", "title"]);

/**
 * Tags whose drawing a copy cannot reproduce, named in the caveat when they are inside.
 */
const BLANK_WHEN_COPIED = ["canvas", "video", "audio", "iframe", "object", "embed"];

/**
 * Attributes that hold a URL, which a copy drops when the URL would run script or load a page.
 */
const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "data",
  "poster",
  "background",
  "xlink:href",
]);

/**
 * Says whether an element named `localName` that holds `nodeCount` nodes can be copied, with the
 * reason when it cannot. A script, a frame and the like are refused as the root too, since the copy
 * would otherwise carry the live thing.
 */
export function copyRefusal(localName: string, nodeCount: number): string | null {
  if (localName === "html" || localName === "body" || localName === "head") {
    return "it is the whole page, which a copy cannot hold";
  }
  if (LEFT_OUT.has(localName) || DROPPED.has(localName) || BLANK_WHEN_COPIED.includes(localName)) {
    return `a ${localName} cannot be copied`;
  }
  if (nodeCount > COPY_NODE_LIMIT) {
    return `it holds ${nodeCount} nodes, more than the ${COPY_NODE_LIMIT} a copy takes`;
  }
  return null;
}

/**
 * The tags among `tags` that a copy draws empty.
 */
export function blankTags(tags: readonly string[]): string[] {
  return BLANK_WHEN_COPIED.filter((tag) => tags.includes(tag));
}

/**
 * How many elements `target` and everything in it holds, counting no further than `limit + 1`, so
 * the count of a huge element costs no more than the cap.
 */
export function countNodes(target: Element, limit: number): number {
  const walker = target.ownerDocument.createTreeWalker(target, 1);
  let count = 1;
  while (walker.nextNode() !== null) {
    count += 1;
    if (count > limit) break;
  }
  return count;
}

/**
 * The tags the element and everything in it is made of.
 */
export function tagsIn(target: Element): string[] {
  return [target.localName, ...[...target.querySelectorAll("*")].map((each) => each.localName)];
}

/**
 * The page's rules as one text, in order, with how many sheets the browser withheld and whether the
 * text was cut short by the size or time limit.
 */
export interface PageRules {
  readonly css: string;
  readonly blocked: number;
  readonly truncated: boolean;
}

/**
 * Reads the style rules the page holds into one text, up to `RULE_TEXT_LIMIT` characters and
 * `RULE_READ_MILLISECONDS`, counting the sheets it may not read.
 */
export function pageRules(document: Document, exclude: CSSStyleSheet | null): PageRules {
  const started = performance.now();
  const texts: string[] = [];
  let blocked = 0;
  let size = 0;
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    const owner = sheet.ownerNode;
    if (sheet === exclude || (owner instanceof Element && owner.hasAttribute("data-nv-sheet"))) {
      continue;
    }
    const rules = rulesOf(sheet);
    if (rules === null) {
      // A sheet from another origin throws a security error when read; it is counted, not copied.
      blocked += 1;
      continue;
    }
    // Each rule is read as it is counted, so a huge sheet stops at the limit and not after it.
    for (const rule of rules) {
      const text = rule.cssText;
      size += text.length;
      if (size > RULE_TEXT_LIMIT || performance.now() - started > RULE_READ_MILLISECONDS) {
        return { css: texts.join("\n"), blocked, truncated: true };
      }
      texts.push(text);
    }
  }
  return { css: texts.join("\n"), blocked, truncated: false };
}

/**
 * The rules of `sheet`, or null when the browser will not let the page read it.
 */
function rulesOf(sheet: CSSStyleSheet): CSSRuleList | null {
  try {
    return sheet.cssRules;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return null;
  }
}

/**
 * The attributes a shell keeps, so selectors that read them still match; the rest are left out.
 */
const SHELL_ATTRIBUTES = ["class", "id", "role", "dir", "lang", "style"];

/**
 * Whether a URL attribute value would run script or load markup, however it is spelled (case,
 * whitespace and control characters between the letters are ignored).
 */
function runsScript(value: string): boolean {
  // Control characters and spaces are exactly what a hostile value hides behind, so they are dropped.
  const plain = [...value].filter((letter) => {
    const code = letter.charCodeAt(0);
    return code > 0x20 && (code < 0x7f || code > 0x9f);
  }).join("").toLowerCase();
  return /^(?:javascript|vbscript|data):/.test(plain);
}

/**
 * Removes from `node` every event handler attribute (a name starting with `on`, in any namespace),
 * `srcdoc`, and every URL attribute that runs script.
 */
function stripAttributes(node: Element): void {
  for (const attribute of [...node.attributes]) {
    const name = attribute.name.toLowerCase();
    const local = attribute.localName.toLowerCase();
    const handler = name.startsWith("on") || local.startsWith("on");
    const script = (URL_ATTRIBUTES.has(name) || URL_ATTRIBUTES.has(local)) &&
      runsScript(attribute.value);
    if (handler || script || name === "srcdoc") node.removeAttributeNode(attribute);
  }
}

/**
 * Makes a custom element a plain `div` with the same attributes and children, in place.
 */
function plainIfCustom(node: Element, document: Document): Element {
  if (!node.localName.includes("-")) return node;
  const plain = document.createElement("div");
  for (const attribute of [...node.attributes]) {
    try {
      plain.setAttribute(attribute.name, attribute.value);
    } catch (error) {
      // An attribute name the page's parser allowed but `setAttribute` does not is not copied.
      if (!(error instanceof DOMException)) throw error;
    }
  }
  plain.append(...node.childNodes);
  node.replaceWith(plain);
  return plain;
}

/**
 * Takes out of a copy what must not run or load, walking it without recursion: the tags in
 * `LEFT_OUT` become empty `div`s, those in `DROPPED` go, every event handler attribute and script
 * URL is removed, and every custom element becomes a plain `div`. Answers the cleaned root, which
 * is `node` itself unless `node` was a custom element.
 */
export function neutralized(node: Element, document: Document): Element {
  const root = plainIfCustom(node, document);
  const pending: Element[] = [root];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    stripAttributes(current);
    for (const child of [...current.children]) {
      if (DROPPED.has(child.localName)) child.remove();
      else if (LEFT_OUT.has(child.localName)) child.replaceWith(document.createElement("div"));
      else pending.push(plainIfCustom(child, document));
    }
  }
  return root;
}

/**
 * The properties text inherits from the page, which the frame of a copy takes from the element's
 * parent so the copy sets its words as the page does.
 */
const INHERITED_LOOK: readonly string[] = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-stretch",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-transform",
  "text-align",
  "color",
  "white-space",
];

/**
 * What the copy resets so the page's placement of the element does not move it out of its frame.
 */
const PLACEMENT_RESET: readonly (readonly [string, string])[] = [
  ["inset", "auto"],
  ["margin", "0"],
  ["transform", "none"],
  ["translate", "none"],
  ["float", "none"],
];

/**
 * Makes the copy of `target` that one side shows: the element, imported into an inert document and
 * neutralized there, wrapped in empty shells of its ancestors. Nothing in the copy has run.
 */
export function copyOf(target: Element, document: Document): { root: Element; copy: Element } {
  const inert = document.implementation.createHTMLDocument("");
  const copy = neutralized(inert.importNode(target, true), inert);
  copy.removeAttribute("data-nv");
  // The page may place the element (fixed to a corner, offset, floated): the copy sits in its frame.
  const reset = [...PLACEMENT_RESET, ["position", "static"]].map(([name, value]) =>
    `${name}:${value} !important`
  );
  copy.setAttribute("style", `${copy.getAttribute("style") ?? ""};${reset.join(";")}`);
  let root: Element = copy;
  let parent = target.parentElement;
  for (let depth = 0; depth < SHELL_DEPTH && parent !== null; depth++) {
    if (parent.localName === "body" || parent.localName === "html") break;
    const shell = inert.createElement(parent.localName.includes("-") ? "div" : parent.localName);
    for (const name of SHELL_ATTRIBUTES) {
      const value = parent.getAttribute(name);
      if (value !== null) shell.setAttribute(name, value);
    }
    // A shell only carries its classes so rules that read them still match: it draws no box, so its
    // background, padding, radius and layout are not copied around the element.
    shell.style.setProperty("display", "contents", "important");
    shell.append(root);
    root = shell;
    parent = parent.parentElement;
  }
  // The frame holds the element at the width it has on the page (a block element fills its parent
  // there, and would shrink to its words here); the stage centers the frame. While a variation is
  // previewed the live width is the variation's, so no width is held then.
  const frame = inert.createElement("div");
  frame.setAttribute("data-nv-frame", "");
  frame.style.setProperty("box-sizing", "border-box");
  frame.style.setProperty("width", "max-content");
  // The text inherits what the page gives it: the page's body font, color and spacing, read from the
  // element's own parent, so the words are set as they are on the page and not in the overlay's.
  const around = document.defaultView?.getComputedStyle(target.parentElement ?? target);
  for (const name of INHERITED_LOOK) {
    const value = around?.getPropertyValue(name) ?? "";
    if (value !== "") frame.style.setProperty(name, value);
  }
  const live = target.getBoundingClientRect().width;
  if (!target.hasAttribute("data-nv") && Number.isFinite(live) && live > 0) {
    frame.style.setProperty("min-width", `${live}px`);
  }
  frame.append(root);
  return { root: frame, copy };
}
