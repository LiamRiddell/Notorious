/**
 * @module
 * Every menu leaves toward its anchor (design philosophy, "Menus"): the kit's Menu goes from the
 * page the moment its host stops drawing it, so a host that closes a menu holds it for one beat
 * first. The menu (or the panel that holds it) is marked `data-menu-closing`, which runs the exit
 * of `MENU_MOTION_CSS` over `duration-swap` on `ease-exit` and makes it inert, and the host's own
 * close runs when the beat is over. With reduced motion, or with no element to hold, the close
 * runs at once. PopupMenu, the zoom menu and the title bar's board menu all close through here.
 *
 * The hold itself (`holdMenuExit`, its clock and its attribute) lives in `@notorious/ui/motion`
 * (ADR-0686) and is handed on from here; this file keeps the React hooks over it. A caller that
 * is next changed takes the hold from `@notorious/ui/motion`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  holdMenuExit,
  MENU_EXIT_MS,
  type MenuExitClock,
  type MenuExitElement,
  PAGE_MENU_CLOCK,
} from "@notorious/ui/motion";

export {
  holdMenuExit,
  MENU_CLOSING_ATTRIBUTE,
  MENU_EXIT_MS,
  type MenuExitClock,
  type MenuExitElement,
  PAGE_MENU_CLOCK,
} from "@notorious/ui/motion";

/**
 * A host's hold: one close at a time (a second close while the first is held is dropped), and a
 * held close called off when the host goes from the page.
 */
export function useMenuExit(
  clock: MenuExitClock = PAGE_MENU_CLOCK,
): (element: MenuExitElement | null, finish: () => void) => void {
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => () => pending.current?.(), []);
  return useCallback((element, finish) => {
    if (pending.current !== null) return;
    let done = false;
    const cancel = holdMenuExit(element, () => {
      done = true;
      pending.current = null;
      finish();
    }, clock);
    // A close that ran at once (reduced motion, nothing to hold) leaves nothing pending.
    if (!done) pending.current = cancel;
  }, [clock]);
}

/**
 * A menu a host draws from a value that closes outside it (the slash menu, closed by its store):
 * the last value is kept for one beat after it goes, with `leaving` true, so the menu is drawn
 * leaving rather than taken away. With reduced motion it goes at once.
 */
export function useLeaving<T>(
  value: T | null,
  clock: MenuExitClock = PAGE_MENU_CLOCK,
): { readonly shown: T | null; readonly leaving: boolean } {
  const [kept, setKept] = useState<T | null>(null);
  useEffect(() => {
    if (value !== null) {
      setKept(value);
      return;
    }
    if (clock.reduced()) {
      setKept(null);
      return;
    }
    return clock.later(() => setKept(null), MENU_EXIT_MS);
  }, [value, clock]);
  return { shown: value ?? kept, leaving: value === null && kept !== null };
}
