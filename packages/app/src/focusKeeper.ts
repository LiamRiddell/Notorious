/**
 * @module
 * Keeps the keyboard in the window when a part a plugin draws goes away while it holds focus (a
 * layer swapped for its error card, a plugin turned off, a layer removing itself): the browser
 * would drop focus to the page's body, where the next key reaches nothing. The part's host gives
 * focus to the board's region, or the title bar's when there is no board, before it leaves (a title
 * bar button goes to the title bar first). If that heir is itself removed in the same commit (the
 * board going with the layer), the title bar takes the keyboard instead.
 */
import { type RefObject, useLayoutEffect, useRef } from "react";
import { regionElement, regionEntry } from "./boardFocus.ts";

/**
 * The element that takes focus when a part that held it goes away: the entry of the first of
 * `order` that has one (the board region then the title region by default), else null. `root` is
 * the document.
 */
export function focusHeirOf(
  root: { querySelectorAll(selector: string): Iterable<HTMLElement> },
  order: readonly string[] = ["board", "title"],
): HTMLElement | null {
  for (const name of order) {
    const region = regionElement(root, name);
    const entry = region === null ? null : regionEntry(region);
    if (entry !== null) return entry;
  }
  return null;
}

/**
 * Whether `active` is inside `host`, so the host going away takes the keyboard with it.
 */
export function holdsFocus<Part>(
  host: { contains(part: Part): boolean },
  active: Part | null,
): boolean {
  return active !== null && host.contains(active);
}

/**
 * The regions tried when none is named: the board's, then the title bar's.
 */
export const DEFAULT_HEIR_ORDER: readonly string[] = Object.freeze(["board", "title"]);

/**
 * What an order is, as one text, so two lists of the same regions in the same order are the same
 * key (a literal written in a component is a new array on every draw).
 */
export function heirOrderKey(order: readonly string[]): string {
  return order.join(",");
}

/**
 * Gives focus to the heir when the element in `host` unmounts while it holds focus; `order` names
 * the regions to try, in order. The effect depends on the host and the order's key, never on the
 * list's identity: a cleanup that ran at each draw of the part would take the keyboard off a
 * field in it in the middle of an ordinary commit, and React would give it back at the end of
 * that commit, a fight in which a click that moved the keyboard elsewhere could lose it (#3101).
 */
export function useKeepFocus(
  host: RefObject<HTMLElement | null>,
  order: readonly string[] = DEFAULT_HEIR_ORDER,
): void {
  const key = heirOrderKey(order);
  const current = useRef(order);
  current.current = order;
  useLayoutEffect(() => {
    const element = host.current;
    if (element === null) return;
    return () => {
      const page = element.ownerDocument;
      if (!holdsFocus(element, page.activeElement)) return;
      focusHeirOf(page, current.current)?.focus({ preventScroll: true });
      // The heir may be removed by the same commit; then the title bar takes the keyboard.
      queueMicrotask(() => {
        if (page.activeElement === null || page.activeElement === page.body) {
          focusHeirOf(page, ["title"])?.focus({ preventScroll: true });
        }
      });
    };
  }, [host, key]);
}
