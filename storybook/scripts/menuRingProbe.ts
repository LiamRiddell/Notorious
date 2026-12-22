/**
 * @module
 * A menu opened by a real mouse press shows no ring and no tooltip (#3528, design specification
 * 4.2.4 acceptance 3). A story cannot send a real press, so `:focus-visible` after a scripted click
 * cannot be told from the keyboard's; this check presses with the browser's own mouse and reads the
 * state the page is in.
 */

/**
 * The story whose first board card the check presses.
 */
export const MENU_RING_STORY = "app-homestates--grid-card-rest";

/**
 * The card's More button, as the page reads it.
 */
export const MENU_BUTTON = "[data-entry] .nui-board-card__menu";

/**
 * A script that answers where the center of the More button is, or null when there is none.
 */
export const BUTTON_CENTER = `(() => {
  const button = document.querySelector(${JSON.stringify(MENU_BUTTON)});
  if (button === null) return null;
  const box = button.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
})()`;

/**
 * A script that answers the state of the open menu: how many menus and rows are drawn, how many rows
 * show the keyboard's ring, whether a row has focus, and how many tooltips show.
 */
export const MENU_STATE = `(() => {
  const rows = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
  return {
    menus: document.querySelectorAll('[role="menu"]').length,
    rows: rows.length,
    ringed: rows.filter((row) => row.matches(':focus-visible')).length,
    focusedRow: rows.some((row) => row === document.activeElement),
    tooltips: document.querySelectorAll('[role="tooltip"]').length,
  };
})()`;

/**
 * What the page said about the open menu, read back.
 */
export interface MenuState {
  readonly menus: number;
  readonly rows: number;
  readonly ringed: number;
  readonly focusedRow: boolean;
  readonly tooltips: number;
}

/**
 * The state from what the page answered, or null for anything else.
 */
export function menuState(answer: unknown): MenuState | null {
  if (typeof answer !== "object" || answer === null) return null;
  const count = (name: string): number => {
    const field: unknown = Object.hasOwn(answer, name) ? Reflect.get(answer, name) : undefined;
    return typeof field === "number" && Number.isInteger(field) && field >= 0 ? field : Number.NaN;
  };
  const focused: unknown = Object.hasOwn(answer, "focusedRow")
    ? Reflect.get(answer, "focusedRow")
    : undefined;
  const state = {
    menus: count("menus"),
    rows: count("rows"),
    ringed: count("ringed"),
    tooltips: count("tooltips"),
  };
  if (Object.values(state).some(Number.isNaN) || typeof focused !== "boolean") return null;
  return { ...state, focusedRow: focused };
}

/**
 * The reasons a mouse opened menu is wrong: none when it is open with its rows, none of them
 * ringed, and no tooltip over it. An empty list is a pass.
 */
export function menuFaults(state: MenuState): string[] {
  const faults: string[] = [];
  if (state.menus !== 1) faults.push(`${state.menus} menus are open, not one`);
  if (state.rows === 0) faults.push("the menu has no rows");
  if (state.ringed > 0) {
    faults.push(`${state.ringed} row shows the keyboard's ring after a mouse press`);
  }
  if (state.tooltips > 0) faults.push(`${state.tooltips} tooltip shows over the open menu`);
  return faults;
}
