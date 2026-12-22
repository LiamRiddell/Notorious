/// <reference lib="dom" />
/**
 * @module
 * The page side of the interaction probes. Like the collector, these functions are sent to the
 * page as source text, so they reference only each other, `pathOfElement` and the page's
 * globals. `stateSignatureAt` reads the look of one control (what hover, press and focus are
 * expected to change), and `focusReading` reads the focused element: its look, how far its focus
 * ring reaches and how much of that ring a parent or the window cuts.
 */
import { pathOfElement, settleAnimations } from "./collector.ts";

/**
 * The properties whose computed values make up a control's look in one state.
 */
export const SIGNATURE_PROPERTIES: readonly string[] = Object.freeze([
  "background-color",
  "color",
  "border-top-color",
  "box-shadow",
  "outline-style",
  "outline-width",
  "outline-color",
  "text-decoration-line",
  "opacity",
  "transform",
  // The individual transform properties: a press that scales with `scale` leaves `transform` none.
  "scale",
  "translate",
  "rotate",
  "filter",
]);

/**
 * The element a collector path names, or null.
 */
export function elementAtPath(path: string): Element | null {
  const tryFind = (selector: string): Element | null => {
    try {
      return document.querySelector(selector);
    } catch (error) {
      // A path with a character the selector syntax refuses finds nothing.
      if (error instanceof DOMException) return null;
      throw error;
    }
  };
  return tryFind(`body > ${path}`) ?? tryFind(path);
}

/**
 * A control's look: its signature properties joined, the control and its descendants' own
 * background and color included, so a hover drawn on an inner layer counts.
 */
export function signatureOfElement(element: Element, properties: readonly string[]): string {
  const parts: string[] = [];
  // The parent too: a field often draws its ring on the box around it (`:focus-within`).
  const parent = element.parentElement;
  const holders = [element, ...(parent === null ? [] : [parent]), ...element.querySelectorAll("*")]
    .slice(0, 7);
  for (const holder of holders) {
    const computed = getComputedStyle(holder);
    parts.push(properties.map((property) => computed.getPropertyValue(property)).join("|"));
    const before = getComputedStyle(holder, "::before");
    parts.push(
      `${before.getPropertyValue("background-color")}|${before.getPropertyValue("opacity")}`,
    );
  }
  return parts.join(";");
}

/**
 * The signature of the element at `path`, with its box, or null when it is gone.
 */
export function stateSignatureAt(
  path: string,
  properties: readonly string[],
): { signature: string; x: number; y: number; w: number; h: number } | null {
  settleAnimations();
  const element = elementAtPath(path);
  if (element === null) return null;
  const box = element.getBoundingClientRect();
  return {
    signature: signatureOfElement(element, properties),
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
  };
}

/**
 * How far an element's focus ring reaches past its box: the outline's width and offset, or the
 * largest outer shadow's spread and blur.
 */
export function ringReachOfElement(element: Element): number {
  const computed = getComputedStyle(element);
  let reach = 0;
  if (computed.outlineStyle !== "none") {
    reach = parseFloat(computed.outlineWidth) + Math.max(0, parseFloat(computed.outlineOffset));
  }
  for (const layer of computed.boxShadow.split(/,(?![^(]*\))/)) {
    if (layer.includes("inset") || layer.trim() === "none") continue;
    const lengths = (layer.match(/-?[\d.]+px/g) ?? []).map(parseFloat);
    const blur = lengths[2] ?? 0, spread = lengths[3] ?? 0;
    reach = Math.max(reach, spread + blur / 2);
  }
  return Number.isFinite(reach) ? reach : 0;
}

/**
 * How `clipperCuts` reads a tree of boxes: each one's parent, its `position`, the box that places it
 * when it is absolute (null for the viewport) and whether one box holds another.
 */
export interface ClipView<T> {
  parent(box: T): T | null;
  position(box: T): string;
  placedBy(box: T): T | null;
  holds(outer: T, inner: T): boolean;
}

/**
 * Whether `clipper`, an ancestor that hides overflow, cuts `element`. It does not when the element
 * or one of its ancestors below the clipper is positioned absolutely or fixed and takes its
 * containing block from outside the clipper: such a box is not part of the clipper's scrolling or
 * clipped content (a dialog's Close button, placed by the dialog itself, #3227).
 */
export function clipperCuts<T>(element: T, clipper: T, view: ClipView<T>): boolean {
  for (let step: T | null = element; step !== null && step !== clipper; step = view.parent(step)) {
    const position = view.position(step);
    if (position !== "absolute" && position !== "fixed") continue;
    // The containing block of an absolute box is its nearest positioned ancestor; a fixed one has
    // the viewport. Either one above the clipper leaves the box out of what the clipper cuts.
    const block = position === "absolute" ? view.placedBy(step) : null;
    if (block === null || (block !== clipper && view.holds(block, clipper))) return false;
  }
  return true;
}

/**
 * Whether `clipper` cuts the focused `element` of the page, read from the page's own boxes.
 */
export function pageClipperCuts(element: Element, clipper: Element): boolean {
  return clipperCuts<Element>(element, clipper, {
    parent: (box) => box.parentElement,
    position: (box) => getComputedStyle(box).position,
    placedBy: (box) => box instanceof HTMLElement ? box.offsetParent : null,
    holds: (outer, inner) => outer.contains(inner),
  });
}

/**
 * The focused element: its path, box, look, ring reach and how far the ring is cut by the nearest
 * parent that hides overflow or by the window; null when focus is on the page itself.
 */
export function focusReading(properties: readonly string[]): Record<string, unknown> | null {
  settleAnimations();
  const focused = document.activeElement;
  if (focused === null || focused === document.body || focused === document.documentElement) {
    return null;
  }
  const box = focused.getBoundingClientRect();
  const reach = ringReachOfElement(focused);
  const ring = new DOMRect(
    box.x - reach,
    box.y - reach,
    box.width + reach * 2,
    box.height + reach * 2,
  );
  // The nearest parent that hides overflow on either axis decides how much of the ring shows.
  let clipped = 0, clipper = "";
  for (let up = focused.parentElement; up !== null; up = up.parentElement) {
    const style = getComputedStyle(up);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    if (!pageClipperCuts(focused, up)) continue;
    const holder = up.getBoundingClientRect();
    clipped = Math.max(
      holder.left - ring.left,
      ring.right - holder.right,
      holder.top - ring.top,
      ring.bottom - holder.bottom,
      0,
    );
    clipper = pathOfElement(up);
    break;
  }
  // The window cuts the ring too, where no parent hides overflow.
  const windowCut = Math.max(
    -ring.left,
    ring.right - innerWidth,
    -ring.top,
    ring.bottom - innerHeight,
    0,
  );
  return {
    path: pathOfElement(focused),
    box: { x: box.x, y: box.y, w: box.width, h: box.height },
    signature: signatureOfElement(focused, properties),
    reach,
    clipped,
    clipper,
    windowCut,
  };
}

/**
 * The script that runs one probe function in the page with its arguments, carrying the functions
 * it needs.
 */
export function probeScript(call: string): string {
  const functions = [
    settleAnimations,
    pathOfElement,
    elementAtPath,
    signatureOfElement,
    stateSignatureAt,
    ringReachOfElement,
    clipperCuts,
    pageClipperCuts,
    focusReading,
  ];
  return [
    "(() => {",
    ...functions.map((declared) => declared.toString()),
    `return ${call};`,
    "})()",
  ]
    .join("\n");
}

/**
 * The script that makes every transition and animation end at once, so each state is read at its
 * end and a picture never catches a part mid motion.
 */
export const FREEZE_MOTION = `(() => {
  const style = document.createElement("style");
  style.setAttribute("data-ui-check", "freeze-motion");
  style.textContent = "*, *::before, *::after { transition-duration: 0s !important; " +
    "transition-delay: 0s !important; animation-duration: 0s !important; " +
    "animation-delay: 0s !important; caret-color: transparent !important; }";
  document.head.append(style);
  return true;
})()`;
