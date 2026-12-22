/**
 * @module
 * A dialog that opens on Home from somewhere else (the board's New project key, say) cannot give
 * the keyboard back to what opened it, because that screen is gone. The kit then leaves the
 * keyboard on the page body. This puts it on the screen's first control instead, so the next Tab
 * does not start from the top of the window.
 */
import { useEffect, useRef } from "react";
import { focusFirstControl } from "./onboardingEnd.ts";

/**
 * Whether the keyboard rests on nothing: no element holds it, or only the page body does.
 *
 * @param active The element that holds the keyboard, or null.
 * @param body The page body.
 */
export function keyboardIsLost(active: unknown, body: unknown): boolean {
  return active === null || active === undefined || active === body;
}

/**
 * After `open` turns from true to false, once the dialog has gone, gives the keyboard to the first
 * control of the screen if it was left on nothing.
 *
 * @param open Whether the dialog is showing.
 */
export function useFocusAfterClose(open: boolean): void {
  const wasOpen = useRef(false);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed) return;
    // The kit moves the keyboard as the dialog leaves; look after that.
    const frame = requestAnimationFrame(() => {
      if (keyboardIsLost(document.activeElement, document.body)) focusFirstControl(document);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
}
