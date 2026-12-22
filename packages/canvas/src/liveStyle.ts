/**
 * @module
 * Styles that change every frame (a layer's transform, the dot grid's size and place), written
 * into a rule of a stylesheet of their own instead of into an element's `style` attribute
 * (#159). The UI kit's stylesheet has rules that read the `style` attribute
 * (`[style*="display: contents"]`) inside `:not()` and `:is()`, and Chromium answers a change to
 * an element's `style` attribute under such a rule by working out the style of everything inside
 * that element again: on the board, every kit card on screen, every frame of a pan or a zoom.
 * A rule's declarations changed through the CSS object model touch no attribute, so only the
 * element the rule names is styled again. Where the page has no constructable stylesheets (a
 * test's stand-in element), the element's own style is written, as before.
 */

import { ignoreExpected } from "@notorious/validation/errors";

/**
 * The style declarations a live style writes: a rule's or, failing that, the element's own.
 */
export interface StyleWrites {
  setProperty(name: string, value: string, priority?: string): void;
}

/**
 * A live style: where to write, and how to let go of its stylesheet.
 */
export interface LiveStyle {
  readonly style: StyleWrites;
  release(): void;
}

/**
 * The element a live style styles: its own style, its attributes and its document.
 */
export interface LiveStyled {
  readonly style: StyleWrites;
  setAttribute(name: string, value: string): void;
  readonly ownerDocument: unknown;
}

/**
 * The attribute naming an element's live style rule.
 */
export const LIVE_STYLE_ATTRIBUTE = "data-live-style";

/**
 * How many live styles were made, so each rule names its own element.
 */
let made = 0;

/**
 * Writes into an element's own style: a custom property by name, any other property by its
 * camel-cased field, as `element.style.transform = ...` would.
 */
function ownStyle(style: StyleWrites): StyleWrites {
  return {
    setProperty(name: string, value: string): void {
      if (name.startsWith("--")) style.setProperty(name, value);
      else {Reflect.set(
          style,
          name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
          value,
        );}
    },
  };
}

/**
 * An element a group styles: a live styled element that may carry an id the group takes for its
 * rule, and give back.
 */
export interface LiveGrouped extends LiveStyled {
  readonly id?: string;
  removeAttribute?(name: string): void;
}

/**
 * Many live styles in one stylesheet, for elements that come and go in their hundreds (the kit
 * cards on a board, #1103). Each element takes a rule that names it by an id of the group's own,
 * so a rule is found by a hash lookup however many there are, and the rule's declarations win
 * over the element's inline ones (they are written `!important`), so an element can be drawn with
 * its place inline once and be moved by its rule after, with no write to its `style` attribute.
 */
export interface LiveStyleGroup {
  /**
   * The live style of `element`; the element's own style where the page has no stylesheet to
   * adopt, or the element already has an id. Release it when the element goes.
   */
  styleFor(element: LiveGrouped): LiveStyle;
}

/**
 * The prefix of the ids a group gives its elements.
 */
export const LIVE_GROUP_ID_PREFIX = "live-style-";

/**
 * One group's stylesheet and the rules in it that no element holds.
 */
class StyleGroup implements LiveStyleGroup {
  readonly #document: Document;
  #sheet: CSSStyleSheet | null = null;
  readonly #free: number[] = [];

  constructor(document: Document) {
    this.#document = document;
  }

  styleFor(element: LiveGrouped): LiveStyle {
    const own: LiveStyle = { style: ownStyle(element.style), release: () => {} };
    if (element.id !== undefined && element.id !== "") return own;
    try {
      const sheet = this.#sheetOf();
      const slot = this.#free.pop() ?? this.#insert(sheet);
      const rule = sheet.cssRules[slot];
      if (!(rule instanceof CSSStyleRule)) return own;
      element.setAttribute("id", `${LIVE_GROUP_ID_PREFIX}${slot}`);
      let held = true;
      return {
        style: {
          setProperty: (name, value) => rule.style.setProperty(name, value, "important"),
        },
        release: () => {
          if (!held) return;
          held = false;
          rule.style.cssText = "";
          element.removeAttribute?.("id");
          this.#free.push(slot);
        },
      };
    } catch (error) {
      // A page that cannot make the sheet (a strict content security policy refuses it with a
      // DOMException, an engine without constructable sheets with a TypeError) styles the element.
      ignoreExpected(error, DOMException, TypeError);
      return own;
    }
  }

  /**
   * The group's stylesheet, made and adopted on first use.
   */
  #sheetOf(): CSSStyleSheet {
    if (this.#sheet !== null) return this.#sheet;
    const sheet = new CSSStyleSheet();
    this.#document.adoptedStyleSheets = [...this.#document.adoptedStyleSheets, sheet];
    return this.#sheet = sheet;
  }

  /**
   * Adds an empty rule for a new slot and answers the slot's number.
   */
  #insert(sheet: CSSStyleSheet): number {
    const slot = sheet.cssRules.length;
    sheet.insertRule(`#${LIVE_GROUP_ID_PREFIX}${slot} {}`, slot);
    return slot;
  }
}

/**
 * The group of live styles for a document, or null where the page cannot adopt stylesheets (a
 * test's stand-in). The same group answers for a document every time.
 */
export function liveStyleGroup(document: unknown): LiveStyleGroup | null {
  if (typeof CSSStyleSheet === "undefined" || typeof Document === "undefined") return null;
  if (!(document instanceof Document)) return null;
  let group = GROUPS.get(document);
  if (group === undefined) GROUPS.set(document, group = new StyleGroup(document));
  return group;
}

/**
 * The group of each document.
 */
const GROUPS = new WeakMap<Document, LiveStyleGroup>();

/**
 * A live style for `element`: a stylesheet of its own, adopted by its document, with one rule
 * naming the element by LIVE_STYLE_ATTRIBUTE. Answers the element's own style where the page
 * cannot adopt stylesheets.
 */
export function liveStyle(element: LiveStyled): LiveStyle {
  const own: LiveStyle = { style: ownStyle(element.style), release: () => {} };
  if (typeof CSSStyleSheet === "undefined" || typeof Document === "undefined") return own;
  const document = element.ownerDocument;
  if (!(document instanceof Document)) return own;
  try {
    const sheet = new CSSStyleSheet();
    const name = `${++made}`;
    sheet.insertRule(`[${LIVE_STYLE_ATTRIBUTE}="${name}"] {}`);
    const rule = sheet.cssRules[0];
    if (!(rule instanceof CSSStyleRule)) return own;
    element.setAttribute(LIVE_STYLE_ATTRIBUTE, name);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return {
      style: rule.style,
      release: () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
      },
    };
  } catch (error) {
    // As above: a page that cannot make the sheet styles the element.
    ignoreExpected(error, DOMException, TypeError);
    return own;
  }
}
