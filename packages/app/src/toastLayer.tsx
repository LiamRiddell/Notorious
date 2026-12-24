/**
 * @module
 * Where toasts float, and how they step aside for a dialog. A toast sits above the page, so an
 * open dialog or sheet (the kit marks both `aria-modal`) would have a toast over its buttons,
 * taking their clicks (#483). While one is open, toasts are shelved: not drawn, and whatever
 * timer would take them away waits, so they come back as they were when the dialog closes. The
 * first setup shelves them the same way until it is done (#4212).
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSetupShowing } from "./setupShowing.ts";
import { holdStack } from "./toastHold.ts";
import { watchStackEmptied, watchStackEscape } from "./toastKeys.ts";
import { leaveInPlace, watchStackGlide } from "./toastMotion.ts";
import { watchToastRoom } from "./toastRoom.ts";

/**
 * The selector for an open modal: the kit's Dialog and Sheet both carry `aria-modal="true"`.
 */
export const MODAL_SELECTOR = '[aria-modal="true"]';

/**
 * What `anyModalOpen` searches: the page, or anything that finds a part by selector.
 */
export interface PartFinder {
  querySelector(selector: string): unknown;
}

/**
 * Whether a modal dialog or sheet is open under `root`.
 */
export function anyModalOpen(root: PartFinder): boolean {
  return root.querySelector(MODAL_SELECTOR) !== null;
}

/**
 * Whether a modal dialog or sheet is open anywhere on the page, kept current as dialogs open and
 * close. Off the page (rendering to markup, tests) it is false.
 */
export function useModalOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const check = () => setOpen(anyModalOpen(document));
    // Only parts arriving or leaving, and the one attribute that marks a modal: the canvas
    // restyling blocks as it pans never wakes this.
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal"],
    });
    check();
    return () => observer.disconnect();
  }, []);
  return open;
}

/**
 * The one stack every toast joins (§4.10.1): bottom center of the board, `chrome-inset` above its
 * bottom (the window's when no board is on show), newest at the bottom, `chrome-gap` apart, three at most (a fourth hides the oldest).
 * The pointer over it or the keyboard in it holds every toast's timer (toastHold.ts). Made once,
 * on the page's body; null off the page.
 */
export function toastStack(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const known = document.querySelector<HTMLElement>("[data-toast-stack]");
  if (known !== null) return known;
  const stack = document.createElement("div");
  stack.dataset["toastStack"] = "";
  // The toasts are a region F6 reaches (design specification 4.19).
  stack.dataset["region"] = "toasts";
  stack.className = "nui-toast-stack";
  stack.addEventListener("pointerenter", () => holdStack(true));
  stack.addEventListener("pointerleave", () => holdStack(stack.contains(document.activeElement)));
  stack.addEventListener("focusin", () => holdStack(true));
  stack.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    holdStack(next instanceof Node && stack.contains(next) || stack.matches(":hover"));
  });
  document.body.append(stack);
  // The toasts glide to their places as one comes or goes (toastMotion.ts), the stack stands over
  // the board (toastRoom.ts), Escape dismisses a toast and an emptied stack lets go of its hold
  // (toastKeys.ts).
  watchStackGlide(stack);
  watchToastRoom(stack);
  watchStackEscape(stack);
  watchStackEmptied(stack);
  return stack;
}

/**
 * Toasts in the one stack at the bottom of the window, shelved while a modal is open or the
 * first setup shows. Only the toasts take the pointer, never the band around them.
 */
export function ToastLayer(
  props: { readonly children: ReactNode; readonly role?: "status" },
): ReactNode {
  const modal = useModalOpen();
  const setup = useSetupShowing();
  return <ToastBand shelved={modal || setup} {...props} />;
}

/**
 * The band itself, given whether a modal or the first setup has shelved it.
 */
export function ToastBand(
  props: { readonly shelved: boolean; readonly children: ReactNode; readonly role?: "status" },
): ReactNode {
  const slot = useRef<HTMLDivElement>(null);
  // A toast that goes leaves over one beat, as a copy in its place (toastMotion.ts).
  useLayoutEffect(() => {
    const element = slot.current;
    const stack = element?.parentElement ?? null;
    return () => {
      if (element !== null && stack !== null && stack.hasAttribute("data-toast-stack")) {
        leaveInPlace(element);
      }
    };
  }, [props.shelved]);
  if (props.shelved) return null;
  const toast = (
    <div
      ref={slot}
      className="nui-toast-slot"
      data-toast-slot=""
      {...(props.role === undefined ? {} : { role: "status" })}
    >
      {props.children}
    </div>
  );
  const stack = toastStack();
  // Off the page (markup, tests) the toast is drawn where it stands.
  return stack === null ? toast : createPortal(toast, stack);
}
