/**
 * @module
 * A press by the keyboard looks like a press by the pointer. A browser draws `:active` for a
 * pointer held down and for Space held on a button, but never for Enter, so the page marks the
 * control under a held Enter or Space with `data-key-press="true"` until the key comes up or focus
 * leaves, and the kit's pressed rules read `:is(:active, [data-key-press="true"])` (design
 * philosophy, principle 4: pressed is never skipped).
 */

/**
 * The attribute a control carries while a key presses it.
 */
export const KEY_PRESS_ATTRIBUTE = "data-key-press";

/**
 * The controls a key can press: buttons and the rows and options a menu or a grid holds.
 */
export const PRESSABLE_SELECTOR =
  "button, [role='button'], [role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox'], [role='option'], [role='gridcell']";

/**
 * The part of an element the marker uses: finding the control around an event's target, and
 * setting and clearing the attribute on it.
 */
export interface PressableElement {
  closest(selector: string): PressableElement | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * Whether a value is an element the marker can use.
 */
function isPressable(value: unknown): value is PressableElement {
  return typeof value === "object" && value !== null && "closest" in value &&
    typeof value.closest === "function" && "setAttribute" in value &&
    typeof value.setAttribute === "function" && "removeAttribute" in value &&
    typeof value.removeAttribute === "function";
}

/**
 * The key an event names, or nothing for an event that is not a key's.
 */
function keyOf(event: Event): { readonly key: string; readonly repeat: boolean } | null {
  if (!("key" in event) || typeof event.key !== "string") return null;
  const repeat = "repeat" in event && event.repeat === true;
  return { key: event.key, repeat };
}

/**
 * Marks the control a held Enter or Space presses, on `page` (the document), and returns the
 * function that stops it and clears any mark left. A key repeat keeps the one mark; a key
 * other than Enter or Space marks nothing; a target that is not a control is ignored.
 */
export function markKeyPresses(page: EventTarget): () => void {
  let pressed: PressableElement | null = null;
  const release = (): void => {
    pressed?.removeAttribute(KEY_PRESS_ATTRIBUTE);
    pressed = null;
  };
  const down = (event: Event): void => {
    const key = keyOf(event);
    if (key === null || key.repeat || (key.key !== "Enter" && key.key !== " ")) return;
    const target = event.target;
    if (!isPressable(target)) return;
    const control = target.closest(PRESSABLE_SELECTOR);
    if (control === null) return;
    release();
    control.setAttribute(KEY_PRESS_ATTRIBUTE, "true");
    pressed = control;
  };
  const up = (event: Event): void => {
    const key = keyOf(event);
    if (key !== null && (key.key === "Enter" || key.key === " ")) release();
  };
  page.addEventListener("keydown", down, true);
  page.addEventListener("keyup", up, true);
  page.addEventListener("focusout", release, true);
  return () => {
    page.removeEventListener("keydown", down, true);
    page.removeEventListener("keyup", up, true);
    page.removeEventListener("focusout", release, true);
    release();
  };
}
