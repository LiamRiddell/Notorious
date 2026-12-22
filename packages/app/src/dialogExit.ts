/**
 * @module
 * Every dialog and sheet leaves over one beat (design specification §4.9, #1713). A dialog's owner
 * closes it by drawing nothing, and the kit's Dialog and Sheet have no exit of their own, so the
 * page keeps a copy of an overlay that held one where it was for its exit (`holdMenuExit`,
 * menuExit.ts): inert and hidden from screen readers, its scrim fading and its dialog shrinking to
 * `scale-dialog` as it fades, over `duration-dialog` on `ease-dialog` as the reference whiteboard's
 * does, and a sheet sliding to its edge (`DIALOG_MOTION_CSS`). With reduced motion it goes at once.
 * The kit's Dialog and Sheet give the keyboard to the dialog as it opens but do not give it back,
 * so the same watcher remembers what had the keyboard as each dialog came and, as it goes, gives it
 * back to that when nothing else has taken it (design specification §4.9: focus kept). One watcher
 * for the page, started with it.
 *
 * ```mermaid
 * flowchart LR
 *   CLOSE["A dialog's owner draws nothing"] --> GONE["Its overlay leaves the page"]
 *   GONE --> WATCH["watchDialogExits sees it go"]
 *   WATCH --> COPY["A copy in its place, held one beat, leaving"]
 *   COPY --> END["The copy goes"]
 * ```
 */
import { DURATION } from "@notorious/ui/motion";
import { holdMenuExit, PAGE_MENU_CLOCK } from "./menuExit.ts";
import { prefersReducedMotion } from "./foldMotion.ts";

/**
 * How long a leaving dialog's copy is held: its exit, `duration-dialog`, which is longer than a
 * sheet's `duration-swap`.
 */
export const DIALOG_EXIT_MS: number = DURATION["duration-dialog"];

/**
 * The overlays whose leaving is drawn: the kit's, holding a dialog or a sheet. The palette and
 * the Go to panel keep their own exit (OVERLAY_CSS).
 */
const DIALOG_OVERLAY = ".nui-overlay:has(.nui-dialog, .nui-sheet)";

/**
 * The overlay inside `node` that held a dialog or a sheet, or null: the node itself, or the first
 * one within it.
 */
export function leavingOverlay(node: unknown): Element | null {
  if (typeof Element === "undefined" || !(node instanceof Element)) return null;
  if (node.matches(DIALOG_OVERLAY)) return node;
  return node.querySelector(DIALOG_OVERLAY);
}

/**
 * What the keyboard can be given back to: a control that can take it and may have left the page.
 */
export interface Focusable {
  readonly isConnected: boolean;
  focus(options?: { preventScroll?: boolean }): void;
}

/**
 * What an overlay knows of the page's keyboard: its document's focused element and body.
 */
export interface KeyboardPage {
  readonly ownerDocument: { readonly activeElement: unknown; readonly body: unknown };
}

/**
 * Whether `value` is a control that can take the keyboard back.
 */
function isFocusable(value: unknown): value is Focusable {
  return typeof value === "object" && value !== null && "focus" in value &&
    typeof value.focus === "function" && "isConnected" in value;
}

/**
 * What had the keyboard as each dialog or sheet overlay came, to give it back as that overlay goes.
 */
const OPENERS = new WeakMap<object, Focusable>();

/**
 * Remembers the control that opened `overlay` as it comes: the last control the person pressed or
 * keyed on outside any dialog (`activated`), since by the time the page sees the overlay come the
 * kit's autofocus, flushed with the click that opened it, has already moved the keyboard into it;
 * failing that, what has the keyboard now. Nothing is kept when there is neither, since there is
 * nothing to give back to.
 */
export function rememberOpener(overlay: KeyboardPage, activated?: unknown): void {
  const { activeElement, body } = overlay.ownerDocument;
  const opener = isFocusable(activated) && activated.isConnected ? activated : activeElement;
  if (opener === null || opener === body || !isFocusable(opener)) return;
  OPENERS.set(overlay, opener);
}

/**
 * Gives the keyboard back to the control that opened `overlay`, which has just left, when nothing
 * else has it: the body has it once what held it left, and anywhere else is the person's or the
 * page's own choice. An opener that left the page too is not given anything.
 */
export function returnKeyboard(overlay: KeyboardPage): void {
  const opener = OPENERS.get(overlay);
  OPENERS.delete(overlay);
  const { activeElement, body } = overlay.ownerDocument;
  if (opener === undefined || !opener.isConnected) return;
  if (activeElement !== null && activeElement !== body) return;
  opener.focus({ preventScroll: true });
}

/**
 * Whether `target` is inside a dialog's or any other overlay, whose own presses are not an opener.
 */
function insideOverlay(target: unknown): boolean {
  if (typeof target !== "object" || target === null || !("closest" in target)) return false;
  return typeof target.closest === "function" && target.closest(".nui-overlay") !== null;
}

/**
 * Puts a copy of `overlay`, which just left `parent`, back before `next` for one beat, leaving.
 */
function leaveInPlace(overlay: Element, parent: Node, next: Node | null): void {
  const copy = overlay.cloneNode(true);
  if (!(copy instanceof Element)) return;
  copy.setAttribute("aria-hidden", "true");
  copy.removeAttribute("role");
  copy.removeAttribute("aria-modal");
  for (const modal of copy.querySelectorAll("[aria-modal]")) modal.removeAttribute("aria-modal");
  parent.insertBefore(copy, next !== null && next.parentNode === parent ? next : null);
  holdMenuExit(copy, () => copy.remove(), PAGE_MENU_CLOCK, DIALOG_EXIT_MS);
}

/**
 * Watches `root` for overlays that held a dialog or a sheet leaving, and keeps each for its exit,
 * until the returned function stops it.
 */
export function watchDialogExits(root: Node): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  // The last control pressed or keyed on outside an overlay: what opened the dialog that comes.
  let activated: unknown = null;
  const note = (event: Event) => {
    if (isFocusable(event.target) && !insideOverlay(event.target)) activated = event.target;
  };
  document.addEventListener("click", note, true);
  document.addEventListener("keydown", note, true);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        const overlay = leavingOverlay(node);
        if (overlay === null || overlay.hasAttribute("data-menu-closing")) continue;
        rememberOpener(overlay, activated);
      }
      for (const node of record.removedNodes) {
        const overlay = leavingOverlay(node);
        if (overlay === null || overlay.hasAttribute("data-menu-closing")) continue;
        returnKeyboard(overlay);
        // The overlay alone is copied, in place of the node that left, before its sibling.
        if (!prefersReducedMotion()) leaveInPlace(overlay, record.target, record.nextSibling);
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    document.removeEventListener("click", note, true);
    document.removeEventListener("keydown", note, true);
  };
}
