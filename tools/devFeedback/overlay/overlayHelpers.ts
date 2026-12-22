/// <reference lib="dom" />
/**
 * @module
 * Small pure helpers the overlay shares: the comment box size, status tones, failure words and the
 * shape check for a stored capture.
 */
import type { FeedbackCapture, FeedbackView } from "../schema.ts";

/**
 * The comment box's width in pixels, for placing it: 1.5 times the flyout width.
 */
export const BOX_WIDTH = 396;

/**
 * The comment box's height in pixels, for placing it.
 */
export const BOX_HEIGHT = 230;

/**
 * The tone name of a status.
 */
export function tone(status: FeedbackView["status"]): string {
  return status === "open"
    ? "blue"
    : status === "claimed"
    ? "amber"
    : status === "fixed"
    ? "green"
    : status === "reopened"
    ? "violet"
    : "neutral";
}

/**
 * Words for a failure the overlay caught, with nothing but its message.
 */
export function describeFailure(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 160) : "something unexpected";
}

/**
 * True when `value` has the shape of a stored capture's top level; the server reads it fully again.
 */
export function isCapture(value: unknown): value is FeedbackCapture {
  return typeof value === "object" && value !== null &&
    typeof Reflect.get(value, "capturedAt") === "string" &&
    typeof Reflect.get(value, "element") === "object";
}

/**
 * The JSON in `text`, or undefined when it is not JSON.
 */
export function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    // Words that are not JSON are the answer: nothing was kept.
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
}

/**
 * Draws the pick outline over an element once its scroll has settled, then hides it after 1.6
 * seconds unless picking has started again. `where` is read when the outline is drawn.
 */
export function flashOutline(
  outline: HTMLElement,
  where: () => { x: number; y: number; width: number; height: number } | undefined,
  reduced: boolean,
  picking: () => boolean,
): void {
  setTimeout(() => {
    const rect = where();
    if (rect === undefined) return;
    setRect(outline, rect);
    outline.hidden = false;
    setTimeout(() => {
      if (!picking()) outline.hidden = true;
    }, 1_600);
  }, reduced ? 0 : 350);
}

/**
 * Where the comment box goes for an element's box in a window: below the element, flipped above it
 * where that runs off the bottom, and always kept inside the window.
 */
export function boxPosition(
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
): { left: number; top: number } {
  const room = BOX_HEIGHT + 16;
  const below = box.y + box.height + 8;
  const top = below + BOX_HEIGHT <= height - 8 ? below : Math.max(8, box.y - room + 8);
  return {
    left: Math.min(Math.max(8, box.x), Math.max(8, width - BOX_WIDTH - 8)),
    top: Math.min(Math.max(8, top), Math.max(8, height - BOX_HEIGHT - 8)),
  };
}

/**
 * Puts an element at a rectangle in window pixels.
 */
export function setRect(
  element: HTMLElement,
  rect: { x?: number; y?: number; left?: number; top?: number; width: number; height: number },
): void {
  Object.assign(element.style, {
    left: `${rect.left ?? rect.x ?? 0}px`,
    top: `${rect.top ?? rect.y ?? 0}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
}

/**
 * True when `active` is a field the person types in: an input, a text area, a select or an
 * editable block.
 */
export function isTypingIn(active: Element | null): boolean {
  return active instanceof HTMLElement &&
    (active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName));
}

/**
 * A value kept in storage under `key`, or undefined when none is kept. Words that are not JSON are
 * dropped, so a broken value cannot keep a field empty or a box from opening.
 */
export function readStored(
  storage: Pick<Storage, "getItem" | "removeItem">,
  key: string,
): unknown {
  const saved = storage.getItem(key);
  if (saved === null) return undefined;
  const value = readJson(saved);
  if (value === undefined) storage.removeItem(key);
  return value;
}

/**
 * Whether the person asked for reduced motion: the app's Reduce motion setting marks the root, and
 * the system's query covers a page without it. Surfaces then change at once and leave at once.
 */
export function isReducedMotion(document: Document): boolean {
  return document.documentElement.hasAttribute("data-reduced-motion") ||
    document.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
}
