/// <reference lib="dom" />
/**
 * @module
 * Where every pin goes, all of them together. A pin sits above its element's start corner, and when
 * that place would cover the words or controls of its neighbor (the board's breadcrumb, the tool
 * rail, a menu button) or another pin, it goes inside the element's box at the top end corner, then
 * the top start corner, and a pin that would overlap another is nudged along the top edge one step at
 * a time. A pin of an item the canvas draws sits above the item's end corner first, because the
 * canvas draws the item's own title above its start corner and the page cannot read it. The pin keeps
 * its 24 pixel size at every zoom: only its place is chosen. The rules are pure and tested without a
 * page; `ChromeBoxes` reads the page's words and controls once and keeps them until the page changes.
 */
import type { Rectangle } from "./placement.ts";

/**
 * The pin's size and steps, as `pins.ts` states them.
 */
export interface PinMetrics {
  readonly size: number;
  readonly above: number;
  readonly before: number;
  readonly edge: number;
  readonly step: number;
}

/**
 * What a pin is placed for: the element's box on the window, the page element it is drawn on (null
 * for an item the canvas draws), and whether the pin is the pin of a canvas item.
 */
export interface PinRequest {
  readonly id: string;
  readonly element: Rectangle;
  readonly own: Element | null;
  readonly onCanvas: boolean;
}

/**
 * Whether a pin placed at the rectangle would cover another part of the page's words or controls.
 */
export type CoversChrome = (
  pin: Rectangle,
  own: Element | null,
  ownContentCounts: boolean,
) => boolean;

/**
 * How many steps along the top edge a pin is nudged before the next kind of place is tried.
 */
const SLOTS = 5;

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), Math.max(low, high));

/**
 * Whether two boxes share any area (a one pixel touch is not overlap).
 */
export function overlaps(first: Rectangle, second: Rectangle): boolean {
  return first.x < second.x + second.width && second.x < first.x + first.width &&
    first.y < second.y + second.height && second.y < first.y + first.height;
}

/**
 * An element under this size on either side (a tool button, a handle) is too small to hold a pin
 * without hiding its icon or label, so its pin never goes inside it.
 */
export const SMALL = 48;

/**
 * Whether the element is small enough that its pin never goes inside it.
 */
export const isSmall = (element: Rectangle): boolean =>
  element.width < SMALL || element.height < SMALL;

/**
 * The places for the pin of a small element, none of them inside it: a badge centered on the top end
 * corner (so at most a quarter of the pin is over the element), then beside its end, beside its start
 * and below it, each nudged outward along its side for a few steps.
 */
function smallPlaces(
  element: Rectangle,
  window: { readonly width: number; readonly height: number },
  metrics: PinMetrics,
): Rectangle[] {
  const { size, edge, step } = metrics;
  const half = size / 2;
  const at = (x: number, y: number): Rectangle => ({
    x: clamp(x, edge, window.width - size - edge),
    y: clamp(y, edge, window.height - size - edge),
    width: size,
    height: size,
  });
  const right = element.x + element.width;
  const bottom = element.y + element.height;
  const sides: ((slot: number) => Rectangle)[] = [
    (slot) => at(right - half + slot * step, element.y - half),
    (slot) => at(right + edge, element.y - half + slot * step),
    (slot) => at(element.x - size - edge, element.y - half + slot * step),
    (slot) => at(right - half - slot * step, bottom + edge),
  ];
  return sides.flatMap((side) => Array.from({ length: SLOTS }, (_, slot) => side(slot)));
}

/**
 * The places a pin may take, in the order they are tried: above the element (at its start corner, or
 * its end corner for an item the canvas draws), then inside it at the top end, then at the top
 * start, then below it and beside it; each nudged along the edge for a few steps. Every place is kept whole inside the window.
 */
export function pinPlaces(
  request: PinRequest,
  window: { readonly width: number; readonly height: number },
  metrics: PinMetrics,
): Rectangle[] {
  const { size, above, edge, step } = metrics;
  const { element } = request;
  if (isSmall(element)) {
    return smallPlaces(element, window, metrics);
  }
  const lowX = edge;
  const highX = window.width - size - edge;
  const aboveY = clamp(element.y, above + edge, window.height - edge) - above;
  const insideY = clamp(element.y + edge, edge, window.height - size - edge);
  const end = element.x + element.width - size - edge;
  const start = element.x + edge;
  const startAbove = element.x - metrics.before;
  const kinds: { readonly y: number; readonly from: number; readonly toward: 1 | -1 }[] = [
    request.onCanvas
      ? { y: aboveY, from: end, toward: -1 }
      : { y: aboveY, from: startAbove, toward: 1 },
    { y: insideY, from: end, toward: -1 },
    { y: insideY, from: start, toward: 1 },
    // Last, outside the element again: below its end corner, and beside it past its end.
    {
      y: clamp(element.y + element.height + edge, edge, window.height - size - edge),
      from: end,
      toward: -1,
    },
    { y: insideY, from: element.x + element.width + edge, toward: 1 },
  ];
  return kinds.flatMap((kind) =>
    Array.from({ length: SLOTS }, (_, slot) => ({
      x: clamp(kind.from + kind.toward * slot * step, lowX, highX),
      y: kind.y,
      width: size,
      height: size,
    }))
  );
}

/**
 * Chooses every pin's place, in order, so that none covers the page's words or controls or an earlier
 * pin. A pin with no clear place keeps the first place that overlaps no pin, else its first place.
 */
export function planPins(
  requests: readonly PinRequest[],
  window: { readonly width: number; readonly height: number },
  metrics: PinMetrics,
  covers: CoversChrome,
): Map<string, Rectangle> {
  const placed = new Map<string, Rectangle>();
  const taken: Rectangle[] = [];
  const shown = { x: 0, y: 0, width: window.width, height: window.height };
  for (const request of requests) {
    // An element wholly off the window has no pin (a clamped pin would stack on the others at the edge).
    if (!overlaps(request.element, shown)) continue;
    const places = pinPlaces(request, window, metrics);
    const free = (place: Rectangle): boolean => !taken.some((other) => overlaps(place, other));
    const chosen = places.find((place) =>
      free(place) && !covers(place, request.own, isSmall(request.element))
    ) ??
      places.find(free) ?? places[0];
    if (chosen === undefined) {
      continue;
    }
    placed.set(request.id, chosen);
    taken.push(chosen);
  }
  return placed;
}

/**
 * One word run or control of the page, with the element that holds it and where it is on the window.
 */
interface ChromeBox {
  readonly owner: Element;
  readonly rect: Rectangle;
  /**
   * True for a run of words, false for a control or an icon: the words an element holds directly
   * belong to that element, so a small element's own label counts as covered.
   */
  readonly words: boolean;
}

/**
 * The controls whose boxes a pin must not cover, as well as the words.
 */
const CONTROLS =
  "button, a[href], input, select, textarea, [role='button'], [role='tab'], svg, img, video";

/**
 * The most boxes read in one pass, so a page of endless text never makes a slow pass.
 */
const BOX_LIMIT = 4000;

/**
 * The page's words and controls as boxes on the window, read once and kept until the page changes
 * (`invalidate`, on a change of the page, a scroll or a resize), so a pass that moves pins while the
 * board is panned reads no layout at all. The overlay's own layer lives in a shadow root and is never
 * read; the board's canvas holds no text and is not a control, so it is never a neighbor.
 */
export class ChromeBoxes {
  readonly #document: Document;
  #boxes: readonly ChromeBox[] | null = null;

  constructor(document: Document) {
    this.#document = document;
  }

  /**
   * Forgets the boxes; the next question reads the page again.
   */
  invalidate(): void {
    this.#boxes = null;
  }

  /**
   * Whether `pin` overlaps a word or control that is not part of `own` (or of the element that holds
   * `own`, when the pin belongs to a piece of text inside it). When `ownContentCounts` is true (a
   * small element, whose pin must not hide its icon or label) the words and icons inside `own` count
   * too; only `own` itself and what holds it are left out.
   */
  covers(pin: Rectangle, own: Element | null, ownContentCounts = false): boolean {
    this.#boxes ??= this.#read();
    return this.#boxes.some((box) =>
      overlaps(pin, box.rect) && !this.#leftOut(box, own, ownContentCounts)
    );
  }

  /**
   * Whether a box is part of the element the pin belongs to, or of what holds it, and so not a
   * neighbor. A control that is `own` or holds it is left out; so are the words of what holds it (but
   * not the words `own` holds directly, which a small element's pin must not cover).
   */
  #leftOut(box: ChromeBox, own: Element | null, ownContentCounts: boolean): boolean {
    if (own === null) return false;
    if (!ownContentCounts && own.contains(box.owner)) return true;
    return box.owner.contains(own) && !(box.words && ownContentCounts && box.owner === own);
  }

  #read(): readonly ChromeBox[] {
    // Reads every text run through a range (a text node has no box of its own), then every control,
    // and keeps only what is on the window, so the list stays short on a long page.
    const page = this.#document;
    const view = page.defaultView;
    const body = page.body;
    if (view === null || body === null) return [];
    const boxes: ChromeBox[] = [];
    const keep = (owner: Element, rect: DOMRect, words: boolean): void => {
      if (rect.width <= 0 || rect.height <= 0 || boxes.length >= BOX_LIMIT) return;
      if (rect.right < 0 || rect.bottom < 0 || rect.left > view.innerWidth) return;
      if (rect.top > view.innerHeight) return;
      boxes.push({
        owner,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        words,
      });
    };
    const walker = page.createTreeWalker(body, 4);
    const range = page.createRange();
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent === null || (node.textContent ?? "").trim() === "") continue;
      if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(parent.tagName)) continue;
      range.selectNodeContents(node);
      keep(parent, range.getBoundingClientRect(), true);
    }
    for (const control of page.querySelectorAll(CONTROLS)) {
      keep(control, control.getBoundingClientRect(), false);
    }
    return boxes;
  }
}
