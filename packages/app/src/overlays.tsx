/**
 * @module
 * The two overlays the screens open, both the kit's own: a menu at a point (the kit's Menu,
 * given the app's rows and what each does) and a dialog (the kit's Dialog, given a title,
 * fields and the button that confirms).
 */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Nui, type NuiMenuItem, type NuiTone } from "@notorious/ui/kit";
import { focusBoard } from "./boardFocus.ts";
import { useMenuExit } from "./menuExit.ts";
import { rowButtons } from "./buttonRow.tsx";
import { translate, useTranslate } from "./language.ts";

/**
 * A row of a menu the app opens, with what it does.
 */
export interface MenuEntry {
  readonly label: string;
  readonly icon?: string;
  readonly kbd?: string;
  readonly hint?: string;
  /**
   * A second line under the label.
   */
  readonly description?: string;
  /**
   * Colors the icon.
   */
  readonly tone?: NuiTone;
  /**
   * A 24 px avatar in the icon column, in place of the icon: the person a row names (#151).
   */
  readonly avatar?: { readonly name: string; readonly icon?: string };
  readonly danger?: boolean;
  readonly disabled?: boolean;
  /**
   * What the row does. A switch row hears the state the kit's Switch has been flipped to, so a
   * second flip says the opposite of the first however the rows were drawn.
   */
  readonly run?: (checked?: boolean) => void;
  readonly separator?: boolean;
  /**
   * A submenu's rows: the row opens them, Right or Enter from the keyboard and Left to close.
   * With none, the kit draws the submenu disabled.
   */
  readonly items?: readonly MenuEntry[];
  /**
   * A checkbox or radio row's state; set alone, the row is a checkbox.
   */
  readonly checked?: boolean;
  /**
   * A checkbox, radio or switch row, or a dimmed label that names what follows ("Held by
   * Sam"). A switch row is a setting: the kit draws its Switch at the row's end in place of a
   * key, and turning it on or off does not close the menu, so several can be flipped in a row.
   */
  readonly type?: "checkbox" | "radio" | "switch" | "label";
}

/**
 * How deep submenus go: the kit draws four levels of submenu, and a row deeper than that is
 * shown dimmed rather than as a submenu that cannot open.
 */
export const MENU_DEPTH = 4;

/**
 * The kit's limits on rows: at most 100 in one menu and 400 in a menu and its submenus.
 */
export const MENU_ROWS = Object.freeze({ perMenu: 100, total: 400 });

/**
 * The kit's row for one entry at `path`, its submenu's rows made by `nested`.
 */
function menuRow(
  entry: MenuEntry,
  path: string,
  depth: number,
  nested: (items: readonly MenuEntry[]) => NuiMenuItem[],
): NuiMenuItem {
  const tooDeep = entry.items !== undefined && depth >= MENU_DEPTH;
  const items = entry.items !== undefined && !tooDeep
    ? { type: "submenu" as const, items: nested(entry.items) }
    : {};
  const checked = entry.checked === undefined ? {} : { checked: entry.checked };
  const type = entry.type === undefined ? {} : { type: entry.type };
  return {
    label: entry.label,
    value: path,
    icon: entry.icon ?? false,
    ...(entry.kbd === undefined ? {} : { kbd: entry.kbd }),
    ...(entry.hint === undefined || tooDeep ? {} : { hint: entry.hint }),
    // A row dimmed for its depth says why under its label, as every dimmed row does (#682).
    ...(tooDeep
      ? { description: translate("overlays.tooManyLevels") }
      : entry.description === undefined
      ? {}
      : { description: entry.description }),
    ...(entry.tone === undefined ? {} : { tone: entry.tone }),
    ...(entry.avatar === undefined ? {} : { avatar: { ...entry.avatar } }),
    danger: entry.danger === true,
    disabled: entry.disabled === true || tooDeep,
    ...type,
    ...checked,
    ...items,
  };
}

/**
 * The kit's rows for menu entries, each chosen by its path (`"3"`, or `"3.1"` in a submenu), so
 * two rows may share a label. Submenus past MENU_DEPTH levels are dimmed, and rows past the kit's
 * limits are left out.
 */
export function menuRows(entries: readonly MenuEntry[]): NuiMenuItem[] {
  let budget = MENU_ROWS.total;
  const level = (rows: readonly MenuEntry[], prefix: string, depth: number): NuiMenuItem[] => {
    const shown: NuiMenuItem[] = [];
    for (const [index, entry] of rows.entries()) {
      if (shown.length >= MENU_ROWS.perMenu || budget <= 0) break;
      budget--;
      const path = prefix === "" ? String(index) : `${prefix}.${index}`;
      if (entry.separator === true) shown.push({ type: "separator" });
      else shown.push(menuRow(entry, path, depth, (items) => level(items, path, depth + 1)));
    }
    return shown;
  };
  return level(entries, "", 0);
}

/**
 * The entry a row's value names: its position, or its path through submenus such as `3.1`.
 * A value that names no entry answers undefined.
 */
export function menuEntryAt(
  entries: readonly MenuEntry[],
  value: string,
): MenuEntry | undefined {
  // The menu's own rows and MENU_DEPTH levels of submenu: at most five steps.
  if (typeof value !== "string" || !/^\d{1,3}(\.\d{1,3}){0,4}$/.test(value)) return undefined;
  let rows: readonly MenuEntry[] | undefined = entries;
  let found: MenuEntry | undefined;
  for (const step of value.split(".")) {
    found = rows?.[Number(step)];
    rows = found?.items;
  }
  return found;
}

/**
 * A menu at a point, the kit's Menu placed by the kit itself (it flips and clamps to stay in
 * the window). A choice, Escape or a press outside it closes it, and so does losing every row:
 * the selection's menu, when someone else removes every selected block while it is open, closes
 * rather than stay on screen empty.
 */
export function PopupMenu(
  props: {
    readonly at: { x: number; y: number };
    readonly entries: readonly MenuEntry[];
    readonly label: string;
    /**
     * The menu closed: a choice, Escape, a press outside it, or the keyboard leaving it, named
     * as the kit's Menu names it (`select`, `escape`, `outside`, `blur`, `tab`).
     */
    readonly onClose: (reason?: string) => void;
    readonly glass?: boolean;
    /**
     * Width in pixels; the kit's menu width unless given.
     */
    readonly width?: number;
    /**
     * The element the menu opens against, in place of `at` (kit drop 3): the menu flips and
     * stays inside the window by itself.
     */
    readonly anchor?: HTMLElement;
    readonly placement?: "bottom-start" | "bottom-end" | "top-start" | "top-end";
    /**
     * Draws the rows as they were when the menu opened, whatever the page draws after: a switch
     * keeps its own state in the kit's menu, and a page that redraws the rows with the answer would
     * close the submenu the person is flipping switches in (the kit restarts an open menu when a
     * switch's state changes in the rows it is given).
     */
    readonly hold?: boolean;
  },
): ReactNode {
  const [opened] = useState(props.entries);
  const rows = props.hold === true ? opened : props.entries;
  const items = menuRows(rows);
  const empty = items.length === 0;
  const { onClose } = props;
  // What had the keyboard when the menu opened, which Escape gives it back to (#186).
  const opener = useRef(typeof document === "undefined" ? null : document.activeElement);
  // Every close leaves over one beat first (menuExit.ts); the kit's Menu is found by its id.
  const menuId = `popup-menu-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const holdExit = useMenuExit();
  useEffect(() => {
    if (empty) onClose();
  }, [empty, onClose]);
  if (empty) return null;
  return (
    <Nui.Menu
      {...(props.anchor === undefined
        ? { at: props.at }
        : { anchor: props.anchor, placement: props.placement ?? "bottom-start" })}
      {...(props.width === undefined ? {} : { width: props.width })}
      id={menuId}
      items={items}
      label={props.label}
      variant={props.glass === true ? "glass" : "popover"}
      autoFocus
      onSelect={(value, detail) => menuEntryAt(rows, value)?.run?.(detail.checked)}
      onClose={(reason) => {
        // The keyboard goes back at once; the menu itself leaves over one beat.
        if (reason === "escape") giveBack(opener.current);
        holdExit(document.getElementById(menuId), () => props.onClose(reason));
      }}
    />
  );
}

/**
 * Gives the keyboard back to what had it when a menu opened, or to the board when that is gone.
 */
function giveBack(opener: Element | null): void {
  if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
    opener.focus({ preventScroll: true });
    return;
  }
  focusBoard();
}

/**
 * A dialog over the workspace, the kit's Dialog: a title, a line saying what it is for, its
 * fields, and at the foot Cancel and then the button that confirms, the primary on the right
 * (#1281). Escape or the scrim closes it.
 */
export function Dialog(
  props: {
    /**
     * Whether the dialog is drawn: false steps it aside (it leaves as a closed dialog does) while its
     * owner stays mounted with its state, as the Export dialog does for Draw an area. Default true.
     */
    readonly open?: boolean;
    readonly title: string;
    readonly description?: string;
    /**
     * The label of the button that confirms.
     */
    readonly submit: string;
    /**
     * The confirm button cannot be pressed yet (a field is empty, the action is running).
     */
    readonly disabled?: boolean;
    /**
     * The action is running: the confirm button turns its loader and cannot be pressed again.
     */
    readonly busy?: boolean;
    readonly onClose: () => void;
    /**
     * What Cancel does where it is not closing the dialog: stopping the action that is running
     * (the Export dialog's Cancel while it paints). Escape and the close button still close.
     */
    readonly onCancel?: () => void;
    readonly onSubmit: () => void;
    /**
     * Fields that keep to the dialog's fixed foot, above Cancel and the confirm button, so they
     * are on screen however far the body is scrolled and nothing scrolls under them. They are
     * inside the dialog's form, so Enter in one confirms as it does in the body.
     */
    readonly foot?: ReactNode;
    readonly children: ReactNode;
  },
): ReactNode {
  const say = useTranslate();
  const held = props.disabled === true || props.busy === true;
  return (
    <Nui.Dialog
      open={props.open ?? true}
      title={props.title}
      {...(props.description === undefined ? {} : { description: props.description })}
      actions={rowButtons([
        // Busy is the button's loader, which holds its press without taking it out of the keyboard
        // order; only a form that is not ready is disabled.
        {
          label: props.submit,
          value: "submit",
          disabled: props.disabled === true,
          loading: props.busy === true,
        },
        { label: say("overlays.cancel"), value: "cancel", variant: "ghost" },
      ], {
        submit: true,
        onAction: (value) => {
          if (value === "cancel") (props.onCancel ?? props.onClose)();
        },
      })}
      {...(props.foot === undefined ? {} : { footerStart: props.foot })}
      autoFocus
      onSubmit={(event) => {
        event.preventDefault();
        if (!held) props.onSubmit();
      }}
      onClose={() => props.onClose()}
    >
      {props.children}
    </Nui.Dialog>
  );
}

/**
 * Where the pointer last went down, for a menu a kit part asks for without saying where (a
 * sidebar row's or a board card's More button).
 */
let pressedAt = { x: 0, y: 0 };
if (typeof addEventListener === "function") {
  // Typed by hand: a page that also loads Deno's own types reads the listener's event as Event.
  addEventListener("pointerdown", (event: Event) => {
    const x: unknown = Reflect.get(event, "clientX");
    const y: unknown = Reflect.get(event, "clientY");
    if (typeof x === "number" && typeof y === "number") pressedAt = { x, y };
  }, true);
}

/**
 * Where the pointer last went down.
 */
export function lastPress(): { x: number; y: number } {
  return pressedAt;
}
