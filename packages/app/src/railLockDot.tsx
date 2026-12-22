/**
 * @module
 * The dot on a locked tool's slot (#175): a `space-1-5` dot in the selection blue just inside the
 * bottom right corner of the slot's button, measured after each draw that can move the button and
 * whenever the rail scrolls or the window is resized.
 */
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useState } from "react";

/**
 * The size of the lock dot and how far in from its slot's bottom right corner it sits, in pixels.
 */
const LOCK_DOT = 6;
const LOCK_INSET = 4;

/**
 * Where the lock dot goes for `slot`, from the top left of the rail's wrapper: just inside the
 * bottom right corner of the slot's button. Null when no slot is locked or its button is not
 * drawn.
 */
function lockCorner(
  wrapper: HTMLElement | null,
  slot: string | null,
): { readonly left: number; readonly top: number } | null {
  const button = slot === null ? undefined : [
    ...(wrapper?.querySelectorAll<HTMLButtonElement>("button[data-tool]") ?? []),
  ].find((each) => each.dataset["tool"] === slot);
  if (wrapper === null || button === undefined) return null;
  const box = button.getBoundingClientRect();
  const outer = wrapper.getBoundingClientRect();
  return {
    left: box.right - outer.left - LOCK_DOT - LOCK_INSET,
    top: box.bottom - outer.top - LOCK_DOT - LOCK_INSET,
  };
}

/**
 * The dot on a locked tool's slot (#175), in the selection blue.
 */
export function LockDot(props: { readonly left: number; readonly top: number }): ReactNode {
  return (
    <span
      data-rail-lock=""
      aria-hidden="true"
      className="pointer-events-none absolute z-[var(--z-panel)] rounded-full bg-selection"
      style={{ left: props.left, top: props.top, width: LOCK_DOT, height: LOCK_DOT }}
    />
  );
}

/**
 * Where the lock dot goes for the locked slot, measured after each draw that can move its button
 * and again whenever the rail scrolls on a short window.
 */
export function useLockCorner(
  wrapper: RefObject<HTMLDivElement | null>,
  slot: string | null,
  flyout: unknown,
): { readonly left: number; readonly top: number } | null {
  const [corner, setCorner] = useState<{ readonly left: number; readonly top: number } | null>(
    null,
  );
  useLayoutEffect(() => setCorner(lockCorner(wrapper.current, slot)), [wrapper, slot, flyout]);
  useEffect(() => {
    const element = wrapper.current;
    if (element === null || slot === null) return;
    const measure = () => setCorner(lockCorner(element, slot));
    element.addEventListener("scroll", measure, { capture: true, passive: true });
    globalThis.addEventListener("resize", measure);
    return () => {
      element.removeEventListener("scroll", measure, { capture: true });
      globalThis.removeEventListener("resize", measure);
    };
  }, [wrapper, slot]);
  return corner;
}
