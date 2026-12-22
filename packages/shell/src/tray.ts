/**
 * @module
 * The tray icon (ADR-0033): while Notorious keeps running with no window, its tray icon says
 * how agents are getting on, opens the window, and has Quit. The shell interface owns it, so
 * only the adapter knows `deno desktop`'s `Deno.Tray`, and tests use a headless one.
 *
 * ```mermaid
 * flowchart LR
 *   APP["App"] -->|"menu, tooltip"| TRAY["ShellTray"]
 *   TRAY -->|"Deno.Tray"| WINDOWS["The notification area"]
 *   WINDOWS -->|"a click, a menu item"| TRAY --> APP
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * One row of the tray's menu: an item with an id, or a separator.
 */
export type TrayMenuItem =
  | { readonly id: string; readonly label: string; readonly enabled: boolean }
  | "separator";

/**
 * The most rows the tray's menu takes.
 */
export const MAX_TRAY_ITEMS = 20;

/**
 * The longest label or tooltip the tray shows.
 */
export const MAX_TRAY_TEXT = 120;

/**
 * The tray icon as the app uses it.
 */
export interface ShellTray {
  setTooltip(text: string): void;
  setMenu(items: readonly TrayMenuItem[]): void;
  /**
   * Tells `listener` the id of each menu item chosen.
   */
  onMenu(listener: (id: string) => void): void;
  /**
   * Tells `listener` when the icon itself is clicked.
   */
  onClick(listener: () => void): void;
  close(): void;
}

/**
 * A tray menu as the shell takes it: at most MAX_TRAY_ITEMS rows, each label one line of at
 * most MAX_TRAY_TEXT characters, ids plain words, no separator first, last or twice in a row.
 */
export function cleanMenu(items: readonly TrayMenuItem[]): TrayMenuItem[] {
  const rows: TrayMenuItem[] = [];
  for (const item of items.slice(0, MAX_TRAY_ITEMS)) {
    if (item === "separator") {
      if (rows.length > 0 && rows.at(-1) !== "separator") rows.push(item);
      continue;
    }
    if (!isMenuId(item.id)) continue;
    rows.push({ id: item.id, label: cleanText(item.label), enabled: item.enabled === true });
  }
  while (rows.at(-1) === "separator") rows.pop();
  return rows;
}

/**
 * A menu item's id: a plain lowercase word, and never a name every object has.
 */
export function isMenuId(id: unknown): id is string {
  return typeof id === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(id) && !(id in {}) &&
    id !== "prototype";
}

/**
 * One line of tray text: control characters out, at most MAX_TRAY_TEXT characters.
 */
export function cleanText(text: string): string {
  return [...String(text)].filter((character) => character.charCodeAt(0) >= 0x20).join("")
    .slice(0, MAX_TRAY_TEXT);
}

/**
 * The id a tray event names, read defensively from the shapes `deno desktop` may send.
 */
export function menuIdOf(event: unknown): string | null {
  const detail = eventField(event, "detail");
  const values = [
    eventField(detail, "id"),
    eventField(event, "id"),
    eventField(event, "menuId"),
    eventField(event, "itemId"),
    detail,
  ];
  for (const value of values) {
    if (typeof value === "string" && isMenuId(value)) return value;
  }
  return null;
}

/**
 * A tray that shows nothing, for tests and for running with no display: it keeps what it was
 * given, and the test chooses its items.
 */
export class HeadlessTray implements ShellTray {
  tooltip = "";
  menu: readonly TrayMenuItem[] = [];
  closed = false;
  readonly #menuListeners = new Set<(id: string) => void>();
  readonly #clickListeners = new Set<() => void>();

  setTooltip(text: string): void {
    this.tooltip = cleanText(text);
  }

  setMenu(items: readonly TrayMenuItem[]): void {
    this.menu = cleanMenu(items);
  }

  onMenu(listener: (id: string) => void): void {
    this.#menuListeners.add(listener);
  }

  onClick(listener: () => void): void {
    this.#clickListeners.add(listener);
  }

  /**
   * Chooses a menu item, as a person would; only an enabled item of the menu does anything.
   */
  choose(id: string): void {
    const item = this.menu.find((row) => row !== "separator" && row.id === id);
    if (item === undefined || item === "separator" || !item.enabled) return;
    for (const listener of this.#menuListeners) listener(id);
  }

  /**
   * Clicks the icon, as a person would.
   */
  click(): void {
    for (const listener of this.#clickListeners) listener();
  }

  close(): void {
    this.closed = true;
  }
}

/**
 * One field of an event `deno desktop` sends, or undefined. An event's fields are getters on its
 * class (a `CustomEvent`'s `detail`), so they are read as any property is; a field that throws
 * when read reads as undefined.
 */
function eventField(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  try {
    const field: unknown = Reflect.get(value, key);
    return field;
  } catch (error) {
    // The runtime's events never throw when read, so one that does is logged, and the field
    // reads as missing, which every caller already refuses.
    logError(UnexpectedError.from(error, "shell"));
    return undefined;
  }
}
