/// <reference lib="dom" />
/**
 * @module
 * The chrome overlap check (#3135, pitfalls P5 and P10): registered chrome rectangles, banners,
 * toasts and dialogs never overlap unless the pair is on the short list of allowed stackings or
 * declares its own (#1185: a banner over the History panel; #483: a toast over a dialog's button;
 * #466: a toast hid the Undo toast; #1789: an invisible box took presses). The reader collects
 * every visible `[data-region]`, banner, toast, dialog and docked panel and their rectangles; an
 * item that holds another is not an overlap with it. The rule reads measured boxes, so it is tested
 * on data.
 */

/**
 * The kinds of chrome the check reads.
 */
export type ChromeKind = "board" | "region" | "panel" | "banner" | "toast" | "dialog";

/**
 * One piece of chrome as the rule reads it.
 */
export interface ChromeBox {
  readonly path: string;
  readonly kind: ChromeKind;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  /**
   * The indexes, in the list, of the other boxes that hold this one in the page.
   */
  readonly insideOf: readonly number[];
  /**
   * The reason this box may stack over another, from `data-stacking`, or null.
   */
  readonly declared: string | null;
}

/**
 * The stackings allowed without a declaration, as pairs of kinds in either order. The board is
 * the ground every region and panel sits over; a dialog draws over the scrim above the regions, the
 * panels and the banners. A toast over a dialog, a banner over a panel, and two toasts are defects.
 */
export const ALLOWED_STACKINGS: ReadonlyArray<readonly [ChromeKind, ChromeKind]> = Object.freeze([
  ["board", "region"],
  ["board", "panel"],
  ["board", "banner"],
  ["board", "toast"],
  ["board", "dialog"],
  ["dialog", "region"],
  ["dialog", "panel"],
  ["dialog", "banner"],
]);

/**
 * The most two boxes may share, in pixels on each side, before they count as overlapping.
 */
export const OVERLAP_TOLERANCE = 1;

/**
 * Whether the kinds of a pair are on the allowed list.
 */
function isAllowed(one: ChromeKind, other: ChromeKind): boolean {
  return ALLOWED_STACKINGS.some(([first, second]) =>
    (first === one && second === other) || (first === other && second === one)
  );
}

/**
 * Whether two boxes share more than the tolerance in both directions.
 */
function sharesArea(one: ChromeBox, other: ChromeBox): boolean {
  const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
  const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
  return across > OVERLAP_TOLERANCE && down > OVERLAP_TOLERANCE;
}

/**
 * How far two spans share, in pixels.
 */
function sharedSide(startOne: number, endOne: number, startOther: number, endOther: number) {
  return Math.min(endOne, endOther) - Math.max(startOne, startOther);
}

/**
 * A box as short text: its left and top corner, then its width and height, in rounded pixels.
 */
function boxWords(box: ChromeBox): string {
  const [left, top] = [box.left, box.top].map(Math.round);
  return `${left},${top} ${Math.round(box.right - box.left)}x${Math.round(box.bottom - box.top)}`;
}

/**
 * The sentences that name each pair of chrome boxes that overlap with no stacking allowed or
 * declared. A box with a side that is not a number is never part of a pair.
 */
export function chromeOverlapProblems(boxes: readonly ChromeBox[]): string[] {
  const problems: string[] = [];
  const finite = (box: ChromeBox) =>
    [box.left, box.right, box.top, box.bottom].every(Number.isFinite);
  boxes.forEach((one, index) => {
    boxes.slice(index + 1).forEach((other, offset) => {
      const otherIndex = index + 1 + offset;
      if (!finite(one) || !finite(other)) return;
      if (one.insideOf.includes(otherIndex) || other.insideOf.includes(index)) return;
      if (isAllowed(one.kind, other.kind) || one.declared !== null || other.declared !== null) {
        return;
      }
      if (!sharesArea(one, other)) return;
      problems.push(
        `${one.path} (${one.kind}) overlaps ${other.path} (${other.kind}) by ` +
          `${Math.round(sharedSide(one.left, one.right, other.left, other.right))} by ` +
          `${Math.round(sharedSide(one.top, one.bottom, other.top, other.bottom))} pixels ` +
          `(${boxWords(one)} and ${boxWords(other)}); keep a gap between ` +
          "them, or declare the stacking with data-stacking naming why",
      );
    });
  });
  return problems;
}

/**
 * What marks a banner on the page: the slot the app draws every banner in (`bannerSlot.tsx`: the
 * `data-banner-slot` attribute and the `nui-banner-slot` class), and the kit's own `banner` slot.
 * The lane the slots stand in (`data-banner-lane`) is a strip, not a banner, and is not read.
 */
export const BANNER_SELECTOR = "[data-banner-slot], .nui-banner-slot, [data-slot='banner']";

/**
 * What marks a toast on the page (`toastLayer.tsx`).
 */
export const TOAST_SELECTOR = "[data-toast-slot]";

/**
 * The selector of each kind of chrome and the kind it is.
 */
const SELECTORS: ReadonlyArray<readonly [string, ChromeKind]> = [
  ['[data-region="board"]', "board"],
  ['[data-region="panel"]', "panel"],
  ["[data-region]", "region"],
  [BANNER_SELECTOR, "banner"],
  [TOAST_SELECTOR, "toast"],
  ['[role="dialog"], [role="alertdialog"]', "dialog"],
];

/**
 * Where an element is, as short text.
 */
function pathOf(element: Element): string {
  const named = ["id", "data-region", "role", "aria-label", "data-slot"].flatMap((name) => {
    const value = element.getAttribute(name);
    return value === null ? [] : [`${name}="${value.slice(0, 40)}"`];
  });
  return `<${element.localName}${named.length === 0 ? "" : " "}${named.join(" ")}>`;
}

/**
 * Every visible piece of chrome under `root`, measured. An element is read once, as the first kind
 * that matches it.
 */
export function measureChrome(root: ParentNode = document): ChromeBox[] {
  // Keep what is drawn and takes presses; then give each box its measures and the boxes that hold it.
  const seen = new Map<Element, ChromeKind>();
  for (const [selector, kind] of SELECTORS) {
    for (const element of root.querySelectorAll(selector)) {
      if (!seen.has(element)) seen.set(element, kind);
    }
  }
  const items = [...seen].filter(([element]) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" &&
      style.display !== "none" && style.pointerEvents !== "none";
  });
  return items.map(([element, kind]) => {
    const box = element.getBoundingClientRect();
    return {
      path: pathOf(element),
      kind,
      left: box.left,
      right: box.right,
      top: box.top,
      bottom: box.bottom,
      insideOf: items.flatMap(([other], index) =>
        other !== element && other.contains(element) ? [index] : []
      ),
      declared: element.getAttribute("data-stacking"),
    };
  });
}
