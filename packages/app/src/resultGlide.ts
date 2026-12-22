/**
 * @module
 * The palette's and the Go to panel's results as the person types (design specification §4.8,
 * #1712): a row that stays glides from where it was to its new place, and a row that is new fades
 * in, both over `duration-swap` on `ease-standard`, by transform and opacity alone so nothing
 * around the list moves. A row's place is read inside its scroller, so a scroll is never taken for
 * a move. With reduced motion every row is where it is, with no glide and no fade.
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["The person types"] --> DRAW["React draws the rows that answer"]
 *   DRAW --> READ["The watcher reads each row's place"]
 *   READ --> STAY["A row that was there glides by its delta"]
 *   READ --> NEW["A new row fades in"]
 * ```
 */
import { type RefObject, useEffect } from "react";
import { DURATION, EASING } from "@notorious/ui/motion";
import { prefersReducedMotion } from "./foldMotion.ts";
import { glideDeltas } from "./toastMotion.ts";

/**
 * What a row's place is read from: its box on screen.
 */
export interface PlacedRow {
  getBoundingClientRect(): { readonly top: number };
}

/**
 * What the rows are read inside: its box on screen, how far it is scrolled, and its rows.
 */
export interface RowScroller<Row extends PlacedRow> {
  readonly scrollTop: number;
  getBoundingClientRect(): { readonly top: number };
  querySelectorAll(selector: string): Iterable<Row>;
}

/**
 * The rows matching `selector` inside `scroller`, each with its top within the scroller's content,
 * so the same row scrolled reads the same top.
 */
export function rowTops<Row extends PlacedRow>(
  scroller: RowScroller<Row>,
  selector: string,
): Map<Row, number> {
  const tops = new Map<Row, number>();
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  for (const row of scroller.querySelectorAll(selector)) {
    tops.set(row, row.getBoundingClientRect().top - origin);
  }
  return tops;
}

/**
 * The rows of `after` that were not in `before`: the ones that fade in.
 */
export function newRows<Key>(
  before: ReadonlyMap<Key, number>,
  after: ReadonlyMap<Key, number>,
): Key[] {
  return [...after.keys()].filter((key) => !before.has(key));
}

/**
 * Glides the rows that stay and fades in the new ones each time the rows inside `scroller`
 * change, until the returned function stops it.
 */
export function watchResultGlide(scroller: HTMLElement, selector: string): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  let tops = rowTops<Element>(scroller, selector);
  const timing = { duration: DURATION["duration-swap"], easing: EASING["ease-standard"] };
  const observer = new MutationObserver(() => {
    const now = rowTops<Element>(scroller, selector);
    if (!prefersReducedMotion()) {
      for (const [row, delta] of glideDeltas(tops, now)) {
        row.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], timing);
      }
      // A first draw of the list is the overlay's own enter; only rows that join one fade.
      if (tops.size > 0) {
        for (const row of newRows(tops, now)) row.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      }
    }
    tops = now;
  });
  observer.observe(scroller, { childList: true, subtree: true });
  return () => observer.disconnect();
}

/**
 * Runs `watchResultGlide` on the element `scroller` holds while it is on the page.
 */
export function useResultGlide(scroller: RefObject<HTMLElement | null>, selector: string): void {
  useEffect(() => {
    const element = scroller.current;
    return element === null ? undefined : watchResultGlide(element, selector);
  }, [scroller, selector]);
}
