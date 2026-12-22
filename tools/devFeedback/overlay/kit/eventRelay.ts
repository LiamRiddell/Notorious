/// <reference lib="dom" />
/**
 * @module
 * Lets React hear the events the overlay keeps from the app (ADR-0618). The overlay stops every
 * key, press and input that starts inside it at the window, in the capture phase, so no listener of
 * the app hears it (ADR-0566); that also stops the event before it reaches React's own listener on
 * the overlay's root. This module hands React a copy: an event of the same kind and values, aimed at
 * the same element, that cannot leave the shadow tree (`composed: false`), so the app still hears
 * nothing and the kit's components still get their presses, keys and typing. When a handler cancels
 * the copy, the original is canceled too, so Enter in the reply field sends and adds no line.
 */

/**
 * The events a copy is made of. A wheel event is not among them: scrolling is the browser's own
 * and no part of the overlay reads it.
 */
export const RELAYED_EVENTS: readonly string[] = [
  "pointerdown",
  "pointerup",
  "pointercancel",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "contextmenu",
  "keydown",
  "keyup",
  "keypress",
  "beforeinput",
  "input",
  "focusin",
  "focusout",
  "paste",
  "copy",
  "cut",
];

/**
 * The modifier state every key and pointer event carries.
 */
function modifiers(event: KeyboardEvent | MouseEvent): {
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
} {
  return {
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
  };
}

/**
 * A copy of `event` that stays inside the shadow tree, or null for a kind nobody copies.
 */
export function copyOfEvent(event: Event): Event | null {
  const shared = { bubbles: true, cancelable: event.cancelable, composed: false };
  if (event instanceof KeyboardEvent) {
    return new KeyboardEvent(event.type, {
      ...shared,
      ...modifiers(event),
      key: event.key,
      code: event.code,
      location: event.location,
      repeat: event.repeat,
      isComposing: event.isComposing,
    });
  }
  if (event instanceof PointerEvent) {
    return new PointerEvent(event.type, {
      ...shared,
      ...modifiers(event),
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      isPrimary: event.isPrimary,
      clientX: event.clientX,
      clientY: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      button: event.button,
      buttons: event.buttons,
      detail: event.detail,
    });
  }
  if (event instanceof MouseEvent) {
    return new MouseEvent(event.type, {
      ...shared,
      ...modifiers(event),
      clientX: event.clientX,
      clientY: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      button: event.button,
      buttons: event.buttons,
      detail: event.detail,
    });
  }
  if (event instanceof InputEvent) {
    return new InputEvent(event.type, {
      ...shared,
      data: event.data,
      inputType: event.inputType,
      isComposing: event.isComposing,
    });
  }
  if (event instanceof FocusEvent) {
    return new FocusEvent(event.type, { ...shared, relatedTarget: event.relatedTarget });
  }
  if (event instanceof ClipboardEvent) {
    return new ClipboardEvent(event.type, { ...shared, clipboardData: event.clipboardData });
  }
  return null;
}

/**
 * Hands a copy of `event` to the element it was aimed at, inside the overlay's shadow tree, and
 * cancels the original when a handler canceled the copy. Answers whether a copy was delivered.
 */
export function relayEvent(event: Event): boolean {
  if (!RELAYED_EVENTS.includes(event.type)) return false;
  const target = event.composedPath()[0];
  if (!(target instanceof Element)) return false;
  const copy = copyOfEvent(event);
  if (copy === null) return false;
  target.dispatchEvent(copy);
  if (copy.defaultPrevented && event.cancelable) event.preventDefault();
  return true;
}
