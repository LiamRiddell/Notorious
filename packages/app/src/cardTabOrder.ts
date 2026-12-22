/**
 * @module
 * Keeps a card's own controls out of the window's Tab order (#186, #1244). The board is one Tab
 * stop, from which Tab steps between blocks (ADR-0111), so the buttons the kit draws inside a card
 * (a note's Collapse and More) are reached through the context toolbar and the menus, which
 * offer each, never by Tab; a pointer still presses them where they are. Without this, every card
 * on screen added two stops between the title bar and the tool rail, and a board of 150 notes
 * held the rest of the window 300 presses away.
 */

/**
 * The elements a browser puts in the Tab order by themselves, and any given a Tab index.
 */
export const TABBABLE = [
  "a[href]",
  "area[href]",
  "button",
  "input",
  "select",
  "textarea",
  "iframe",
  "summary",
  "[tabindex]",
  '[contenteditable=""]',
  '[contenteditable="true"]',
].join(", ");

/**
 * The Tab index a card's control is given: focusable by a script or a press, never by Tab.
 */
export const OUT_OF_TAB_ORDER = "-1";

/**
 * The part of an element the card's controls are read from.
 */
export interface ControlHolder {
  querySelectorAll(selectors: string): Iterable<ControlElement>;
}

/**
 * The part of a control the Tab index is set through.
 */
export interface ControlElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

/**
 * Takes every control inside `card` out of the Tab order, leaving one already out alone; answers
 * how many it changed.
 */
export function keepOutOfTabOrder(card: ControlHolder): number {
  let changed = 0;
  for (const control of card.querySelectorAll(TABBABLE)) {
    if (control.getAttribute("tabindex") === OUT_OF_TAB_ORDER) continue;
    control.setAttribute("tabindex", OUT_OF_TAB_ORDER);
    changed += 1;
  }
  return changed;
}
