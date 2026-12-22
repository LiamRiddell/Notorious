/**
 * @module
 * The board's place in the keyboard's order (#186), as the reference whiteboard's: the window is a
 * few regions (the title bar, the tool rail, who is here, the board, the context toolbar, the
 * docked panel, the chat, the canvas controls and the toasts), each one Tab stop or a few, in that
 * order, and each giving the keyboard back to the part it last held (#1731). The board itself is a
 * stop of its own, drawn as a ring round the canvas when the keyboard is on it; "Skip to the board"
 * before the title bar reaches it in one press, B from a toolbar comes back to it, and F6 and
 * Shift+F6 go from region to region. Board keys work while it has the keyboard, since a key aimed
 * at it is the board's (keyboard/shortcutDispatcher.ts).
 */

import {
  REGION_ORDER,
  RegionEntry,
  RegionMemory,
  type RegionStop,
  stepRegion,
} from "./regionRing.ts";

/**
 * What marks the board's own stop.
 */
export const BOARD_STOP = "data-board-focus";

/**
 * What marks a region of the window, named by what it holds.
 */
export const REGION = "data-region";

export { REGION_ORDER, type RegionName } from "./regionRing.ts";

/**
 * What can take the keyboard by Tab: a control, a link or an element that says so.
 */
const TABBABLE = "button:not([disabled]), a[href], input:not([disabled]), [tabindex]";

/**
 * Gives the keyboard to the board: its own stop when it is drawn, else `fallback` (the canvas's
 * region). False when there is neither.
 */
export function focusBoard(
  root: ParentNode = document,
  fallback: HTMLElement | null = null,
): boolean {
  const stop = root.querySelector<HTMLElement>(`[${BOARD_STOP}]`) ?? fallback;
  if (stop === null) return false;
  stop.focus({ preventScroll: true });
  return true;
}

/**
 * The element of `region` the keyboard goes to: the region itself when it takes the keyboard,
 * else its first control that Tab reaches (a toolbar's one Tab stop among them). Null when it
 * holds none.
 */
export function regionEntry(region: HTMLElement): HTMLElement | null {
  if (region.tabIndex >= 0 && region.hasAttribute("tabindex")) return region;
  for (const candidate of region.querySelectorAll<HTMLElement>(TABBABLE)) {
    const reachable = candidate.getAttribute("aria-hidden") !== "true" &&
      candidate.closest("[inert]") === null;
    if (candidate.tabIndex >= 0 && reachable) {
      return candidate;
    }
  }
  return null;
}

/**
 * What each region remembers: the part that last held the keyboard in it.
 */
const memory = new RegionMemory<HTMLElement>(REGION_ORDER);

/**
 * Whether a remembered part can take the keyboard again: still in the page, shown and reachable.
 */
function takesKeyboard(part: HTMLElement): boolean {
  return part.isConnected && part.tabIndex >= 0 && part.getAttribute("aria-hidden") !== "true";
}

/**
 * Remembers the part of each region that holds the keyboard, until the returned function is
 * called, so F6 gives a region back the part it was in (design specification 4.19). A part that
 * is in no region is not kept. `onEnter` hears the name of each region the keyboard comes into, by
 * F6, Tab or a skip link, once per move between regions, for the words said as it does (#1731).
 */
export function watchRegions(
  root: Pick<EventTarget, "addEventListener" | "removeEventListener"> = document,
  onEnter?: (region: string) => void,
): () => void {
  const entry = new RegionEntry(REGION_ORDER);
  const onFocus = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const region = target.closest(`[${REGION}]`)?.getAttribute(REGION) ?? null;
    if (region !== null) memory.remember(region, target);
    // Only the keyboard's moves are named: a press of the pointer on a part says nothing.
    const entered = entry.enter(region);
    if (entered !== null && target.matches(":focus-visible")) onEnter?.(entered);
  };
  root.addEventListener("focusin", onFocus);
  return () => root.removeEventListener("focusin", onFocus);
}

/**
 * The element that stands for the region `name`: the board's own stop when the board is drawn, since
 * the board's island (its name and menu) carries the same region name and comes first on the page,
 * else the first element with the name. Null when none has it.
 */
export function regionElement<
  Part extends { hasAttribute(name: string): boolean; getAttribute(name: string): string | null },
>(
  root: { querySelectorAll(selector: string): Iterable<Part> },
  name: string,
): Part | null {
  const named = [...root.querySelectorAll(`[${REGION}="${name}"]`)];
  // Two parts may carry one name (the cursor chat and the agent chat): one that is not drawn is not
  // the one the ring means.
  const shown = named.find((element) => element.getAttribute("data-visible") !== "false");
  return named.find((element) => element.hasAttribute(BOARD_STOP)) ?? shown ?? named[0] ?? null;
}

/**
 * The window's regions on screen in F6's order, each with where the keyboard goes in it: the part
 * it remembers when that can still take the keyboard, else its first control; a region with
 * nothing to take the keyboard is passed over.
 */
export function regionsOf(root: ParentNode): readonly RegionStop<HTMLElement>[] {
  const found: RegionStop<HTMLElement>[] = [];
  for (const name of REGION_ORDER) {
    const region = regionElement(
      { querySelectorAll: (selector) => root.querySelectorAll<HTMLElement>(selector) },
      name,
    );
    // A region drawn but not shown (the context toolbar between selections) is passed over.
    if (region === null || region.getAttribute("data-visible") === "false") continue;
    const kept = memory.recall(name, (part) => takesKeyboard(part) && region.contains(part));
    const entry = kept ?? regionEntry(region);
    if (entry !== null) found.push({ name, entry });
  }
  return found;
}

/**
 * Gives the keyboard to the first region on screen that takes it, in F6's order (the title bar
 * first), for a window with no board drawn, as the home screen is: a region whose entry does not
 * take the keyboard (hidden or inert) is passed over. False when none does.
 */
export function focusFirstRegion(root: ParentNode = document): boolean {
  for (const region of regionsOf(root)) {
    region.entry.focus({ preventScroll: true });
    if (region.entry.ownerDocument.activeElement === region.entry) return true;
  }
  return false;
}

/**
 * Moves the keyboard to the next region after the one holding `from` (or before it, with
 * `direction` -1), wrapping at the ends; from outside every region, to the one after the board
 * (or before it). False when the window shows no region.
 */
export function cycleRegion(
  direction: 1 | -1,
  from: Element | null,
  root: ParentNode = document,
): boolean {
  const current = from?.closest(`[${REGION}]`)?.getAttribute(REGION) ?? null;
  const next = stepRegion(regionsOf(root), current, direction);
  if (next === null) return false;
  next.entry.focus({ preventScroll: true });
  return true;
}
