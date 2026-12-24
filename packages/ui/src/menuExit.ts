/**
 * @module
 * Every menu leaves toward its anchor (design philosophy, "Menus"): the kit's Menu goes from the
 * page the moment its host stops drawing it, so a host that closes a menu holds it for one beat
 * first. The menu (or the panel that holds it) is marked `data-menu-closing`, which runs the exit
 * of `MENU_MOTION_CSS` over `duration-swap` on `ease-exit` and makes it inert, and the host's own
 * close runs when the beat is over. With reduced motion, or with no element to hold, the close
 * runs at once. The hold lives here, beside the motion it runs, so a part made in this package
 * (`src/parts/`, ADR-0686) closes through the same beat as the app's menus.
 */
import { motionPolicy } from "./motion.ts";
import { DURATION } from "./motionTokens.ts";

/**
 * The attribute that runs a menu's exit.
 */
export const MENU_CLOSING_ATTRIBUTE = "data-menu-closing";

/**
 * How long a closing menu is held: its exit, `duration-swap`.
 */
export const MENU_EXIT_MS: number = DURATION["duration-swap"];

/**
 * The part of an element a hold uses: marking it closing and inert, and seeing it is already.
 */
export interface MenuExitElement {
  setAttribute(name: string, value: string): void;
  hasAttribute(name: string): boolean;
}

/**
 * What a hold reads from the page: whether the reader asks for less motion, and a timer that can
 * be called off.
 */
export interface MenuExitClock {
  readonly reduced: () => boolean;
  readonly later: (run: () => void, milliseconds: number) => () => void;
}

/**
 * The page's own clock: the shared motion policy and `setTimeout`.
 */
export const PAGE_MENU_CLOCK: MenuExitClock = {
  reduced: () => motionPolicy.reduced(),
  later: (run, milliseconds) => {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
};

/**
 * Holds `element` closing for one beat, `milliseconds` long (a menu's `duration-swap` unless its
 * exit is longer), then runs `finish`; returns the function that calls the beat off without
 * finishing. With reduced motion, or with no element, `finish` runs at once.
 */
export function holdMenuExit(
  element: MenuExitElement | null,
  finish: () => void,
  clock: MenuExitClock = PAGE_MENU_CLOCK,
  milliseconds: number = MENU_EXIT_MS,
): () => void {
  if (element === null || clock.reduced()) {
    finish();
    return () => {};
  }
  // A menu already leaving is closing once: a second close (a press outside on top of Escape)
  // adds nothing.
  if (element.hasAttribute(MENU_CLOSING_ATTRIBUTE)) return () => {};
  element.setAttribute(MENU_CLOSING_ATTRIBUTE, "");
  // Inert, so the menu takes no key or press while it leaves and gives up the keyboard.
  element.setAttribute("inert", "");
  return clock.later(finish, milliseconds);
}
