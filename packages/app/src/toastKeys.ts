/**
 * @module
 * What the keyboard and the pointer leave behind on the toast stack (design specification 4.10.1):
 * Escape in a toast dismisses it and gives the keyboard back to where it came from, and a stack
 * that empties while the pointer is over it, or the keyboard in it, lets go of its hold, so the next
 * toast still goes by itself. Without that second rule the last toast's Dismiss button, pressed
 * under the pointer, took the stack away before any pointer-leave could be told, and every toast
 * after it stayed for good.
 *
 * ```mermaid
 * flowchart LR
 *   ESC["Escape in a toast"] --> CLICK["Its Dismiss is pressed"]
 *   CLICK --> BACK["The keyboard returns to where it came from"]
 *   EMPTY["The stack's last toast goes"] --> LET["The hold is let go"]
 * ```
 */
import { holdStack } from "./toastHold.ts";

/**
 * Whether a key press in a toast asks to dismiss it: Escape alone, not an input method's, and with
 * no modifier. Whether another handler already acted on the press is not asked: the window's own
 * key handling marks every Escape taken before the press reaches the stack, so asking would never
 * let a toast go (read from a real browser, storybook/scripts).
 */
export function dismissesToast(
  press: {
    readonly key: string;
    readonly isComposing?: boolean;
    readonly ctrlKey?: boolean;
    readonly altKey?: boolean;
    readonly metaKey?: boolean;
    readonly shiftKey?: boolean;
  },
): boolean {
  if (press.key !== "Escape" || press.isComposing === true) return false;
  return press.ctrlKey !== true && press.altKey !== true && press.metaKey !== true &&
    press.shiftKey !== true;
}

/**
 * Whether the stack stays held: only with a toast in it and the pointer over it or the keyboard
 * in it. An empty stack holds nothing, however it was left.
 */
export function stackStaysHeld(
  toasts: number,
  pointerOver: boolean,
  focusInside: boolean,
): boolean {
  return toasts > 0 && (pointerOver || focusInside);
}

/**
 * The toasts in `stack` that are not leaving.
 */
function liveToasts(stack: HTMLElement): number {
  let count = 0;
  for (const child of stack.children) {
    if (!child.hasAttribute("data-menu-closing")) count++;
  }
  return count;
}

/**
 * Whether a pointer at `point` is over the box `rect`, edges included. A pointer that has not been
 * seen (`null`) or that left the window is over nothing.
 */
export function pointerIsOver(
  rect: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  },
  point: { readonly x: number; readonly y: number } | null,
): boolean {
  if (point === null || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top &&
    point.y <= rect.bottom;
}

/**
 * Watches `stack` for a toast coming or going and settles the hold then. The last toast going lets
 * go of the hold, since no pointer-leave will be told. A toast that arrives where the pointer still
 * rests (the pointer has not moved since the stack emptied, so the browser tells no pointer-enter
 * and `:hover` is not yet updated) holds the stack at once, from the pointer's last place the
 * document reported. Stops when the returned function is called.
 */
export function watchStackEmptied(stack: HTMLElement): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  const page = stack.ownerDocument;
  let point: { x: number; y: number } | null = null;
  const moved = (event: PointerEvent) => {
    point = { x: event.clientX, y: event.clientY };
  };
  const left = () => {
    point = null;
  };
  page.addEventListener("pointermove", moved, { passive: true });
  page.documentElement.addEventListener("pointerleave", left);
  const observer = new MutationObserver(() => {
    const toasts = liveToasts(stack);
    const over = stack.matches(":hover") ||
      (toasts > 0 && pointerIsOver(stack.getBoundingClientRect(), point));
    holdStack(stackStaysHeld(toasts, over, stack.contains(page.activeElement)));
  });
  observer.observe(stack, { childList: true });
  return () => {
    observer.disconnect();
    page.removeEventListener("pointermove", moved);
    page.documentElement.removeEventListener("pointerleave", left);
  };
}

/**
 * Makes Escape in a toast press its Dismiss, and puts the keyboard back where it was before it
 * entered the stack (the board when that part is gone). A toast with no Dismiss ignores Escape, so
 * the key still reaches whatever is under it. Stops when the returned function is called.
 */
export function watchStackEscape(stack: HTMLElement): () => void {
  let before: Element | null = null;
  const entered = (event: FocusEvent) => {
    const from = event.relatedTarget;
    if (from instanceof Element && !stack.contains(from)) before = from;
  };
  const pressed = (event: KeyboardEvent) => {
    if (!dismissesToast(event) || !(event.target instanceof Element)) return;
    const dismiss = event.target.closest("[data-toast-slot]")?.querySelector<HTMLElement>(
      ".nui-toast__dismiss",
    );
    if (dismiss === null || dismiss === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss.click();
    const back = before;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
  };
  stack.addEventListener("focusin", entered);
  stack.addEventListener("keydown", pressed);
  return () => {
    stack.removeEventListener("focusin", entered);
    stack.removeEventListener("keydown", pressed);
  };
}
