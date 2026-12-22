/// <reference lib="dom" />
/**
 * @module
 * The preview of a kit prop change in design mode (ADR-0639). The kit draws its look props as data
 * attributes on the element (`data-variant`, `data-size`), and its rules key off them, so a
 * variation that sets `variant: outline` is shown by wearing `data-variant="outline"` on the picked
 * element while the variation is shown. Nothing else is touched: an attribute the element does not
 * already carry, a prop name or value that is not a plain word, and a prop of another component are
 * listed on the card as not previewed, and the card says so in plain words.
 *
 * The original values are kept the first time an attribute is changed and put back exactly: on
 * Original, on another variation, on close and on discard. A value the page itself rewrote while the
 * preview was worn is the page's, so it is left alone.
 */

/**
 * What the preview needs of an element: its attributes, so a test can stand one in.
 */
export type PreviewElement = Pick<Element, "getAttribute" | "setAttribute" | "hasAttribute">;

/**
 * One kit prop change a variation proposes.
 */
export interface PreviewProp {
  readonly component: string;
  readonly prop: string;
  readonly value: string;
}

/**
 * A prop name the preview may turn into an attribute: lower camel case, as the server already
 * checks it.
 */
export const PREVIEW_PROP_PATTERN = /^[a-z][A-Za-z0-9]{0,30}$/;

/**
 * A value the preview may write: one short plain word, never quotes, brackets or spaces.
 */
export const PREVIEW_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,23}$/;

/**
 * Why a prop is not previewed.
 */
export type UnshownReason = "attribute" | "name" | "value" | "component";

/**
 * A prop the preview cannot show, in the words the card uses.
 */
export interface UnshownProp {
  readonly label: string;
  readonly reason: UnshownReason;
}

/**
 * What a variation's props do to one element: the attributes to wear and the props left out.
 */
export interface PropPlan {
  /**
   * Attribute name to the value it takes while the variation is worn.
   */
  readonly shown: ReadonlyMap<string, string>;
  readonly unshown: readonly UnshownProp[];
}

/**
 * What the two sides of side by side wear: the element's own values and the variation's.
 */
export interface PropLook {
  readonly original: ReadonlyMap<string, string>;
  readonly worn: ReadonlyMap<string, string>;
}

/**
 * A look with nothing changed, which a side by side starts from.
 */
export const NO_LOOK: PropLook = { original: new Map(), worn: new Map() };

/**
 * `iconSize` as `icon-size`, the form a kit data attribute takes.
 */
function dashed(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/^-/, "");
}

/**
 * Plans what the props do to `element`: each prop whose attribute the element already carries, with a
 * plain value and the element's own component, is worn; every other is named as not shown.
 */
export function planPropPreview(element: PreviewElement, props: readonly PreviewProp[]): PropPlan {
  const shown = new Map<string, string>();
  const unshown: UnshownProp[] = [];
  const slot = element.getAttribute("data-slot");
  for (const prop of props) {
    const label = `${prop.component} ${prop.prop}: ${prop.value}`;
    const reason = refusalOf(element, prop, slot);
    if (reason !== null) unshown.push({ label, reason });
    else shown.set(`data-${dashed(prop.prop)}`, prop.value);
  }
  return { shown, unshown };
}

/**
 * Why `prop` cannot be shown on `element`, or null when it can.
 */
function refusalOf(
  element: PreviewElement,
  prop: PreviewProp,
  slot: string | null,
): UnshownReason | null {
  if (!PREVIEW_PROP_PATTERN.test(prop.prop)) return "name";
  if (!PREVIEW_VALUE_PATTERN.test(prop.value)) return "value";
  // A kit element names its component in `data-slot` (`button`, `dropdown-menu`).
  if (slot !== null && slot !== dashed(prop.component)) return "component";
  if (!element.hasAttribute(`data-${dashed(prop.prop)}`)) return "attribute";
  return null;
}

const REASON_WORDS: Readonly<Record<UnshownReason, string>> = {
  attribute: "this element has no matching look to change",
  name: "its name is not one the preview can use",
  value: "its value is not a short plain word",
  component: "it belongs to another component",
};

/**
 * The card's plain sentence for the props the preview cannot show; empty when it shows them all.
 */
export function previewNote(unshown: readonly UnshownProp[]): string {
  if (unshown.length === 0) return "";
  const parts = unshown.map((one) => `${one.label} (${REASON_WORDS[one.reason]})`);
  return `The preview cannot show ${parts.join("; ")}. It shows the style rules only.`;
}

/**
 * The attributes one element wears for the variation shown, with the means to put them back.
 */
export class PropPreview {
  readonly #element: PreviewElement;
  readonly #original = new Map<string, string>();
  readonly #written = new Map<string, string>();

  constructor(element: PreviewElement) {
    this.#element = element;
  }

  /**
   * The element this preview changes.
   */
  get element(): PreviewElement {
    return this.#element;
  }

  /**
   * The original values and the ones worn now, for the copies in side by side.
   */
  get look(): PropLook {
    return { original: new Map(this.#original), worn: new Map(this.#written) };
  }

  /**
   * Wears `plan`: its attributes take the variation's values, and every attribute worn before and
   * not in the plan goes back to the original.
   */
  wear(plan: PropPlan): void {
    for (const attribute of [...this.#written.keys()]) {
      if (!plan.shown.has(attribute)) this.#put(attribute);
    }
    for (const [attribute, value] of plan.shown) {
      const current = this.#element.getAttribute(attribute);
      if (current === null) continue;
      if (!this.#original.has(attribute)) this.#original.set(attribute, current);
      this.#element.setAttribute(attribute, value);
      this.#written.set(attribute, value);
    }
  }

  /**
   * Puts every original back and forgets them.
   */
  restore(): void {
    for (const attribute of [...this.#written.keys()]) this.#put(attribute);
    this.#original.clear();
  }

  /**
   * Puts one attribute back, unless the page changed it since it was written.
   */
  #put(attribute: string): void {
    const original = this.#original.get(attribute);
    const written = this.#written.get(attribute);
    this.#written.delete(attribute);
    this.#original.delete(attribute);
    if (original === undefined || this.#element.getAttribute(attribute) !== written) return;
    this.#element.setAttribute(attribute, original);
  }
}
