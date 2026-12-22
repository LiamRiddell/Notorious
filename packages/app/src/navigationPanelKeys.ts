/**
 * @module
 * The keys of the navigation panel's list (ADR-0462, ADR-0565): the arrows, Home and End move
 * between rows, Right and Left open and close a project, and the menu key or Shift+F10 asks Home
 * for the project's menu under the row the keyboard is on, as a right press does at the pointer.
 */
import { entryForMenu, isMenuKey } from "./entryContextMenu.ts";
import { type PanelItem, stepActive } from "./navigationPanelModel.ts";

/**
 * What the keys act on.
 */
export interface PanelKeyContext {
  readonly items: readonly PanelItem[];
  /**
   * The index of the row the keyboard is on, or -1.
   */
  readonly active: number;
  readonly move: (to: number) => void;
  readonly toggle: (project: string) => void;
  /**
   * The menu key asked for a project's menu at a point.
   */
  readonly askProjectMenu: (
    project: string,
    at: { readonly x: number; readonly y: number },
  ) => void;
}

/**
 * The step each moving key takes; a map, so an inherited name such as "constructor" is no step.
 */
const STEPS: ReadonlyMap<string, "down" | "up" | "home" | "end"> = new Map([
  ["ArrowDown", "down"],
  ["ArrowUp", "up"],
  ["Home", "home"],
  ["End", "end"],
]);

/**
 * The part of a key event the list reads, which a React keyboard event has.
 */
export interface PanelKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
  readonly target: EventTarget | null;
  readonly preventDefault: () => void;
}

/**
 * The keyboard handler of the list for `context`.
 */
export function panelKeyHandler(context: PanelKeyContext): (event: PanelKeyEvent) => void {
  const { items } = context;
  return (event) => {
    // The row the keyboard is on is the one the key landed in: Tab puts it on the list's one stop
    // before any arrow has been pressed, when `active` is still -1, and an arrow there must move on.
    const active = rowOf(event.target) ?? context.active;
    const item = items[active];
    const step = STEPS.get(event.key);
    if (step !== undefined) {
      event.preventDefault();
      const to = stepActive(items, active, step);
      if (to >= 0) context.move(to);
    } else if (isMenuKey(event)) {
      const found = entryForMenu(event.target, null);
      const project = items.find((row) => row.kind === "project" && row.entry.id === found?.entry);
      if (found === null || project === undefined) return;
      event.preventDefault();
      // Holding the key repeats it; the menu is asked for once.
      if (!event.repeat) context.askProjectMenu(found.entry, found.at);
    } else if (item?.kind === "project" && wantsToggle(event.key, item.open)) {
      event.preventDefault();
      context.toggle(item.entry.id);
    }
  };
}

/**
 * The index of the list row that holds `target`, or null when it is in no row.
 */
export function rowOf(target: EventTarget | null): number | null {
  // Read by shape, so it holds for any element and for a test's stand-in alike.
  const closest: unknown = target === null ? null : Reflect.get(target, "closest");
  if (typeof closest !== "function") return null;
  const row: unknown = Reflect.apply(closest, target, ["[data-row]"]);
  if (typeof row !== "object" || row === null) return null;
  const attribute: unknown = Reflect.get(row, "getAttribute");
  if (typeof attribute !== "function") return null;
  const at = Number(Reflect.apply(attribute, row, ["data-row"]));
  return Number.isInteger(at) && at >= 0 ? at : null;
}

/**
 * Whether a key opens a closed project (Right) or closes an open one (Left).
 */
function wantsToggle(key: string, open: boolean): boolean {
  return (key === "ArrowRight" && !open) || (key === "ArrowLeft" && open);
}

/**
 * Where Tab goes in the overlay panel, which holds the keyboard while it is open (#3924): from the
 * last stop forward it goes to the first, and from the first stop (or the panel itself, which takes
 * the keyboard when the overlay opens) backward it goes to the last. Anywhere else it is left to the
 * browser, so the order inside the panel is the page's own. `at` is the index of the stop the
 * keyboard is on among `count` stops, or -1 when it is on none (the panel itself). Answers the index
 * to give the keyboard to, or null to leave the key alone; a panel with no stops, a count or place
 * that is not a whole number, and a key that is not Tab are left alone.
 */
export function overlayTabTarget(
  key: string,
  shiftKey: boolean,
  at: number,
  count: number,
): number | null {
  if (key !== "Tab" || !Number.isInteger(count) || count < 1 || !Number.isInteger(at)) return null;
  if (at < -1 || at >= count) return null;
  if (shiftKey) return at <= 0 ? count - 1 : null;
  return at === count - 1 ? 0 : null;
}
