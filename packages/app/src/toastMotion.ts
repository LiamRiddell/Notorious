/**
 * @module
 * A toast's exit and the stack's glide (design specification §4.10.1, #1714). A toast's owner
 * takes it away by drawing nothing, so the stack keeps a copy of the toast that left for one beat
 * (`holdMenuExit`, menuExit.ts): the copy is inert and hidden from screen readers, and slides down
 * `space-2` as it fades over `duration-swap` on `ease-exit`. Every other toast glides from where it
 * was to its new place over `duration-base` on `ease-out-soft`, by transform alone. With reduced
 * motion the toast goes at once and nothing glides.
 *
 * ```mermaid
 * flowchart LR
 *   LEAVE["A toast's slot leaves the stack"] --> COPY["Its copy stays one beat, leaving"]
 *   COPY --> GONE["The copy goes"]
 *   CHANGE["Any toast comes or goes"] --> GLIDE["The others glide by their deltas"]
 * ```
 */
import { DURATION, EASING } from "@notorious/ui/motion";
import { holdMenuExit, MENU_CLOSING_ATTRIBUTE } from "./menuExit.ts";
import { prefersReducedMotion } from "./foldMotion.ts";

/**
 * How far each toast moved, in pixels, from its top before to its top now: only the toasts that
 * were there before and moved by more than half a pixel.
 */
export function glideDeltas<Key>(
  before: ReadonlyMap<Key, number>,
  after: ReadonlyMap<Key, number>,
): Map<Key, number> {
  const moved = new Map<Key, number>();
  for (const [key, top] of after) {
    const was = before.get(key);
    if (was === undefined || !Number.isFinite(was) || !Number.isFinite(top)) continue;
    const delta = was - top;
    if (Math.abs(delta) > 0.5) moved.set(key, delta);
  }
  return moved;
}

/**
 * The tops of the stack's toasts that are not leaving, by element.
 */
function topsOf(stack: HTMLElement): Map<HTMLElement, number> {
  const tops = new Map<HTMLElement, number>();
  for (const child of stack.children) {
    if (child instanceof HTMLElement && !child.hasAttribute(MENU_CLOSING_ATTRIBUTE)) {
      tops.set(child, child.getBoundingClientRect().top);
    }
  }
  return tops;
}

/**
 * Keeps a copy of `slot`, which is leaving the stack, in its place for one beat, then takes it away.
 * Called just before React removes the slot.
 */
export function leaveInPlace(slot: HTMLElement): void {
  if (prefersReducedMotion() || !slot.isConnected) return;
  const copy = slot.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return;
  copy.setAttribute("aria-hidden", "true");
  copy.removeAttribute("role");
  slot.after(copy);
  holdMenuExit(copy, () => copy.remove());
}

/**
 * Glides the stack's toasts to their new places whenever one comes or goes, until the returned
 * function stops it.
 */
export function watchStackGlide(stack: HTMLElement): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  let tops = topsOf(stack);
  const observer = new MutationObserver(() => {
    const now = topsOf(stack);
    if (!prefersReducedMotion()) {
      for (const [toast, delta] of glideDeltas(tops, now)) {
        toast.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], {
          duration: DURATION["duration-base"],
          easing: EASING["ease-out-soft"],
        });
      }
    }
    tops = now;
  });
  observer.observe(stack, { childList: true });
  return () => observer.disconnect();
}
