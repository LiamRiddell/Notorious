/**
 * @module
 * Keeps a toast off the buttons of a screen that has no board (#3971). The toast stack rests at the
 * foot of the window (`toastRoom.ts` gives it a board's room only while a board publishes its
 * frame), and the welcome screen puts its only buttons in that same place, so a toast after a crash
 * covered them. The first setup needs no such rise: no toast shows over it (`setupShowing.ts`,
 * #4212). A screen that puts controls low in the window calls `useToastClearAbove` with its root:
 * the stack rises, through `--toast-clear` on the stack itself (never on the page's root, #3169),
 * only as far as the lowest control it would cover, `chrome-gap` clear of it, and not at all when
 * it covers none.
 *
 * ```mermaid
 * flowchart LR
 *   STACK["The toast stack: its toasts' sides and height"] --> CLEAR["toastClearAbove"]
 *   CONTROLS["The screen's buttons, in the window's pixels"] --> CLEAR
 *   CLEAR -->|"pixels from the window's foot, 0 for none"| WRITE["--toast-clear on the stack"]
 *   CHANGE["A toast arrives or leaves, the window or a step changes"] --> CLEAR
 * ```
 */
import { type RefObject, useEffect } from "react";
import type { Rect } from "@notorious/canvas";
import { SPACING } from "@notorious/ui";
import { usableRect } from "./canvasInsets.ts";

/**
 * The property that raises the toast stack, which only the stack reads (the chat writes it too).
 */
export const TOAST_CLEAR_PROPERTY = "--toast-clear";

/**
 * How far from the window's foot the stack must stand to clear the controls it would cover, in
 * pixels: 0 when it covers none. `toasts` is the room the toasts take (their sides, and the height
 * of the whole stack) in the window's pixels, whose foot the stack rests `inset` above before it
 * is raised; `controls` are the screen's buttons. A control is covered when it is beside a toast
 * (within `gap` of its sides) and reaches below the top of the stack's resting place less `gap`.
 * The stack rises over the highest control it would cover, `gap` clear of it, which keeps the
 * lower ones clear too. A rectangle that is not a size, a window that is not a size and an
 * obstacle that is not beside the toasts change nothing.
 */
export function toastClearAbove(
  toasts: Rect | null,
  controls: readonly Rect[],
  windowHeight: number,
  inset: number = SPACING["chrome-inset"],
  gap: number = SPACING["chrome-gap"],
): number {
  if (toasts === null || !usableRect(toasts) || toasts.h <= 0 || toasts.w <= 0) return 0;
  if (!Number.isFinite(windowHeight) || windowHeight <= 0) return 0;
  const restingTop = windowHeight - inset - toasts.h;
  let highest = Infinity;
  for (const control of controls) {
    if (!usableRect(control) || control.w <= 0 || control.h <= 0) continue;
    const beside = control.x < toasts.x + toasts.w + gap && control.x + control.w > toasts.x - gap;
    const reaches = control.y + control.h + gap > restingTop;
    if (beside && reaches) highest = Math.min(highest, control.y);
  }
  return highest === Infinity ? 0 : Math.max(0, Math.round(windowHeight - highest + gap));
}

/**
 * The window's rectangle of `element`.
 */
function rectOf(element: Element): Rect {
  const box = element.getBoundingClientRect();
  return { x: box.x, y: box.y, w: box.width, h: box.height };
}

/**
 * The room the toasts take: the union of the stack's slots, or null with none on show.
 */
function toastsOf(stack: Element): Rect | null {
  const slots = [...stack.querySelectorAll(".nui-toast-slot")].map(rectOf).filter(usableRect);
  if (slots.length === 0) return null;
  const left = Math.min(...slots.map((slot) => slot.x));
  const right = Math.max(...slots.map((slot) => slot.x + slot.w));
  // The stack is as tall as its toasts and the gaps between them.
  const box = rectOf(stack);
  return { x: left, y: box.y, w: right - left, h: box.h };
}

/**
 * Writes the clearance the stack needs over the controls of `root` on the stack, or takes it off
 * for none. Answers nothing when there is no stack yet.
 */
function place(root: Element, selector: string): void {
  const stack = document.querySelector<HTMLElement>("[data-toast-stack]");
  if (stack === null) return;
  const controls = [...root.querySelectorAll(selector)].map(rectOf);
  const clear = toastClearAbove(toastsOf(stack), controls, globalThis.innerHeight);
  if (clear > 0) stack.style.setProperty(TOAST_CLEAR_PROPERTY, `${clear}px`);
  else stack.style.removeProperty(TOAST_CLEAR_PROPERTY);
}

/**
 * Keeps the toast stack clear of the buttons inside `root` while the screen is on show: measured
 * again when a toast comes or goes, when the window changes size and when the screen's own parts
 * change (a step of onboarding). The stack is made with the first toast, so the page is watched for
 * it. Off the page it does nothing. The property is taken off when the screen goes.
 */
export function useToastClearAbove(
  root: RefObject<HTMLElement | null>,
  selector: string = "button",
): void {
  useEffect(() => {
    const screen = root.current;
    if (screen === null || typeof ResizeObserver === "undefined") return;
    const measure = () => place(screen, selector);
    const watched = new ResizeObserver(measure);
    const changes = new MutationObserver(() => {
      // The stack arrives with the first toast; its toasts coming and going resize it.
      const stack = document.querySelector("[data-toast-stack]");
      if (stack !== null) watched.observe(stack);
      measure();
    });
    changes.observe(document.body, { childList: true });
    changes.observe(screen, { childList: true, subtree: true });
    const stack = document.querySelector("[data-toast-stack]");
    if (stack !== null) watched.observe(stack);
    watched.observe(screen);
    globalThis.addEventListener("resize", measure);
    measure();
    return () => {
      changes.disconnect();
      watched.disconnect();
      globalThis.removeEventListener("resize", measure);
      document.querySelector<HTMLElement>("[data-toast-stack]")?.style.removeProperty(
        TOAST_CLEAR_PROPERTY,
      );
    };
  }, [root, selector]);
}
