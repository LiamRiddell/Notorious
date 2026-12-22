/**
 * Events that start inside the overlay and are kept from the app.
 */
export const ISOLATED_EVENTS: readonly string[] = [
  "pointerdown",
  "pointerup",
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
  "wheel",
  "focusin",
  "focusout",
  "pointercancel",
  "paste",
  "copy",
  "cut",
];

/**
 * Events outside the overlay that pick mode takes over, so a click picks and does not act.
 */
export const PICKED_EVENTS: readonly string[] = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "dblclick",
  "contextmenu",
];
