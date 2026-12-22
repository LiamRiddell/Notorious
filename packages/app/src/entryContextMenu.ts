/**
 * @module
 * Right-click on Home and on the navigation panel (#484, ADR-0565; app-flows.md: a project row's and
 * a board card's "right-click gives" the same menu as their More button). The kit's SidebarItem
 * and BoardCard take no context menu handler, so each carries its tree entry's id in
 * `data-entry`, and the screen listens once: a right-click, Shift+F10 or the menu key inside a
 * marked part opens that entry's menu at the pointer, or under the part from the keyboard, in
 * place of the browser's own menu. The panel's project rows hand Home the project and the point,
 * since the project's menu belongs to Home.
 */

/**
 * The attribute a part that stands for a tree entry carries, holding the entry's id.
 */
export const ENTRY_ATTRIBUTE = "data-entry";

/**
 * The longest entry id read from the page.
 */
const MAX_ENTRY_ID = 64;

/**
 * The entry a context menu event belongs to, and where its menu opens: the pointer for a
 * right-click, the part's lower start corner from the keyboard. Null when the event is not
 * inside a part that stands for an entry.
 */
export function entryForMenu(
  target: unknown,
  pointer: { readonly x: number; readonly y: number } | null,
): { readonly entry: string; readonly at: { readonly x: number; readonly y: number } } | null {
  // Outside a page (a test, a worker) there are no elements to read.
  if (typeof Element !== "function" || !(target instanceof Element)) return null;
  const part = target.closest(`[${ENTRY_ATTRIBUTE}]`);
  const entry = part?.getAttribute(ENTRY_ATTRIBUTE) ?? "";
  if (part === null || part === undefined || entry === "" || entry.length > MAX_ENTRY_ID) {
    return null;
  }
  if (pointer !== null) return { entry, at: pointer };
  const box = part.getBoundingClientRect();
  return { entry, at: { x: box.left, y: box.bottom } };
}

/**
 * Whether a key press asks for a context menu: the menu key, or Shift+F10.
 */
export function isMenuKey(
  event: {
    readonly key: string;
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
  },
): boolean {
  if (event.ctrlKey || event.altKey) return false;
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}

/**
 * The key of an entry's menu row that a bare key press stands for: S for Star, F2 for Rename and
 * Delete for Delete, each shown on its row as that row's `kbd`. Enter is not here: a card or a row
 * is a button, and the button opens it. Ctrl+Enter is handled apart, for Open in a new window.
 */
export const ENTRY_KEYS: readonly string[] = ["S", "F2", "Delete"];

/**
 * What a key pressed on an entry does: the run of the menu row whose `kbd` is the key, when the
 * key is one of ENTRY_KEYS, pressed with no modifier, and the row can run. Null for any other key,
 * a modified key, a held-down repeat, or a menu with no such row, so the key keeps its usual use.
 */
export function entryKeyRun(
  rows: readonly {
    readonly kbd?: string;
    readonly disabled?: boolean;
    readonly run?: (() => void) | ((checked?: boolean) => void);
  }[],
  event: {
    readonly key: string;
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
    readonly repeat?: boolean;
  },
): (() => void) | null {
  if (event.altKey || event.metaKey || event.shiftKey || event.repeat === true) return null;
  // Ctrl+Enter is the one chord: it runs the row that shows it, Open in a new window (#3035).
  if (event.ctrlKey) {
    const open = event.key === "Enter" ? rows.find((one) => one.kbd === "Ctrl+Enter") : undefined;
    const openRun = open?.disabled === true ? undefined : open?.run;
    return openRun === undefined ? null : () => openRun();
  }
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (!ENTRY_KEYS.includes(key)) return null;
  const row = rows.find((one) => one.kbd === key);
  const run = row?.disabled === true ? undefined : row?.run;
  return run === undefined ? null : () => run();
}

/**
 * What a key pressed inside a part that stands for an entry does: the run of the entry's menu row
 * for the key (`entryKeyRun`), read from `rowsOf`, which answers the rows of the entry with that
 * id. Null where the key is pressed outside an entry, or while text is being written, so typing
 * never stars or deletes.
 */
export function entryKeyOn(
  event: Parameters<typeof entryKeyRun>[1] & { readonly target: unknown },
  rowsOf: (entry: string) => Parameters<typeof entryKeyRun>[0],
): (() => void) | null {
  const found = entryForMenu(event.target, null);
  const target = event.target;
  const writing = target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select") !== null);
  return found === null || writing ? null : entryKeyRun(rowsOf(found.entry), event);
}

/**
 * The control to give the keyboard to before the board it is on is removed: the next board's
 * card in the same list or grid, else the one before, never one that is leaving. A removed board
 * is held inert while it fades out, so the keyboard would otherwise fall to the page and the
 * arrows would do nothing until Tab. Null outside a list of boards (the sidebar's rows) or when it
 * is the only one.
 */
export function neighborControl(target: unknown): HTMLElement | null {
  if (typeof Element !== "function" || !(target instanceof Element)) return null;
  const card = target.closest(`[${ENTRY_ATTRIBUTE}]`);
  const list = card?.closest("[data-virtual-rows]");
  if (card === null || card === undefined || list === null || list === undefined) return null;
  const cards = [...list.querySelectorAll(`[${ENTRY_ATTRIBUTE}]:not([inert])`)];
  const at = cards.indexOf(card);
  const next = at < 0 ? undefined : cards[at + 1] ?? cards[at - 1];
  if (!(next instanceof HTMLElement)) return null;
  return next.matches("button, a[href]")
    ? next
    : next.querySelector<HTMLElement>("button, a[href]") ?? next;
}
