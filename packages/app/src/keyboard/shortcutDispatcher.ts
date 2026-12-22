/**
 * @module
 * The shortcut dispatcher (#156, ADR-0051): one `keydown` listener on the window, in the capture
 * phase so it sees a key before an editor or a widget swallows it, that runs every board shortcut
 * through the command registry. It decides where the keyboard is first:
 *
 * - A menu, popover or dialog has focus (a layer): only its own keys apply, and the board's are
 *   paused. A webview key (Ctrl+=) is still kept from the webview, by the browser key guard
 *   (`browserKeys.ts`, ADR-0314), which hears every press after this.
 * - A toolbar has focus (the tool rail, the context toolbar): the arrows, Home, End, Enter, Space,
 *   Escape and Tab are the toolbar's; tool letters still pick tools.
 * - A button or another control has focus: Enter and Space press it.
 * - A text field or an inline editor has focus, or an edit is opening: the editing scope.
 *
 * Then `resolveKey` says what the press does, and the dispatcher calls `preventDefault` only for
 * a key it handles, never for the rest.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["keydown, capture"] --> WHERE{"Where is focus?"}
 *   WHERE -->|"menu, dialog"| PAUSED["Board keys paused"]
 *   WHERE -->|"toolbar: arrows, Enter"| WIDGET["The toolbar's"]
 *   WHERE -->|"text field, editor"| EDITING["Scope: editing"]
 *   WHERE -->|"board, a table's cell selected"| CELL["The cell's keys (#1409)"]
 *   WHERE -->|"board, rail letters"| BOARD["Scope: selection or canvas"]
 *   EDITING & BOARD --> RESOLVE["resolveKey"]
 *   RESOLVE -->|"command"| RUN["Page commands: run"]
 *   RESOLVE -->|"type"| TYPE["Type into the sticky"]
 * ```
 */
import type { KeyPlatform } from "@notorious/commands";
import type { KeyMap } from "./keyMap.ts";
import { type KeyPress, readPress, trackRightAlt } from "./keyPress.ts";
import { type KeyAction, type KeyContext, resolveKey } from "./resolveKey.ts";
import { BOARD_STOP } from "../boardFocus.ts";
import { drawingArea } from "../drawAreaSession.ts";
import { eventOrigin, foreignEvent } from "./eventOrigin.ts";

/**
 * What the dispatcher needs from the screen it serves.
 */
export interface ShortcutHost {
  readonly map: KeyMap;
  readonly platform: KeyPlatform;
  /**
   * The board's state for a press; `typing` says a text field outside the board has focus.
   */
  context(typing: boolean): KeyContext;
  /**
   * Runs what a press does.
   */
  run(action: Exclude<KeyAction, { kind: "held" | "native" }>): void;
  /**
   * Hears a browser clipboard key the dispatcher leaves to the page, before the browser makes
   * its clipboard event (#129).
   */
  native?(command: string): void;
  /**
   * Offers a press first to a part that holds the whole screen (a presentation, ADR-0396): its
   * answer, and no key reaches the board's own shortcuts; null while none holds it.
   */
  screenKey?(press: KeyPress): "handled" | "ignored" | null;
  /**
   * Offers a press on the board to a part of it that holds keys of its own (a table's selected
   * cell, #1409): true when that part took it, and the board's shortcuts never see it.
   */
  ownKey?(press: KeyPress): boolean;
  /**
   * Offers a press to the block header's keys (design specification §3.4): Tab from the board's
   * stop into the selected block's header buttons, and Tab, Shift+Tab and Escape on one.
   */
  headerKey?(press: KeyPress, target: EventTarget | null): boolean;
}

/**
 * Where the keyboard is.
 */
export type KeyFocus = "layer" | "toolbar" | "control" | "text" | "board";

/**
 * A menu, popover or dialog: while focus is in one, the board's keys are paused.
 */
const LAYER_SELECTOR = [
  "[role='menu']",
  "[role='menubar']",
  "[role='listbox']",
  "[role='dialog']",
  "[role='alertdialog']",
  "[aria-modal='true']",
  // The keyboard shortcuts sheet's keys are its own: its search, its tabs and Escape (#185).
  "[data-shortcuts-sheet]",
].join(", ");

/**
 * Controls that Enter and Space press.
 */
const CONTROL_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  "[role='button']",
  "[role='menuitem']",
  "[role='tab']",
  "[role='checkbox']",
  "[role='switch']",
  "[role='option']",
].join(", ");

/**
 * Input types that are pressed, not typed into.
 */
const PRESSED_INPUTS: ReadonlySet<string> = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/**
 * Elements that are text widgets by role: an ARIA textbox, search box or combobox.
 */
const TEXT_ROLE_SELECTOR = "[role='textbox'], [role='searchbox'], [role='combobox']";

/**
 * The keys a focused toolbar keeps: moving between its controls and pressing them.
 */
const TOOLBAR_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "Enter",
  " ",
  "Escape",
  "Tab",
]);

/**
 * Whether an element takes typed text: a text field, a list box or an editor.
 */
export function takesText(element: Element): boolean {
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement) return !PRESSED_INPUTS.has(element.type);
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  // A custom text widget (role textbox) and anything drawn inside one is typed into, not pressed.
  return typeof element.closest === "function" && element.closest(TEXT_ROLE_SELECTOR) !== null;
}

/**
 * Where the keyboard is, from the element a key press is aimed at.
 */
export function keyFocus(target: EventTarget | null): KeyFocus {
  if (typeof Element === "undefined" || !(target instanceof Element)) return "board";
  if (target.closest(LAYER_SELECTOR) !== null) return "layer";
  if (takesText(target)) return "text";
  if (target.closest("[role='toolbar']") !== null) return "toolbar";
  return target.closest(CONTROL_SELECTOR) !== null ? "control" : "board";
}

/**
 * Whether a press is a single-key board shortcut: a character, Delete or Backspace with no Ctrl,
 * Cmd or Alt. None runs from a focused toolbar (#64), while Ctrl+Z, the other chords and the
 * function keys (F6, #186) still do.
 */
function singleKey(press: KeyPress): boolean {
  if (press.ctrlKey || press.metaKey || press.altKey) return false;
  return [...press.key].length === 1 || press.key === "Delete" || press.key === "Backspace";
}

/**
 * Whether a press is a tool's letter on the tool rail: the rail is a toolbar, but its letters are
 * the tools', so the first key after Escape closes a flyout and leaves the keyboard on a slot arms
 * its tool rather than being lost (parity pass 8). Delete and Backspace stay the toolbar's.
 */
export function railLetter(press: KeyPress, target: EventTarget | null): boolean {
  if ([...press.key].length !== 1 || press.ctrlKey || press.metaKey || press.altKey) return false;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest(".nui-tool-rail") !== null;
}

/**
 * Whether Tab or Shift+Tab is the page's: everywhere but the board's own stop (#190), Tab moves
 * the keyboard through the window as browsers do. On the board's stop it steps from block to
 * block, and F6 leaves the board.
 */
function pageTab(press: KeyPress, target: EventTarget | null): boolean {
  if (press.key !== "Tab" || press.ctrlKey || press.metaKey || press.altKey) return false;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return !target.hasAttribute(BOARD_STOP);
}

/**
 * Whether a press is left to what has focus: a toolbar keeps its navigation keys, a control
 * keeps Enter and Space.
 */
export function leftToFocus(focus: KeyFocus, press: KeyPress): boolean {
  if (focus === "toolbar") return TOOLBAR_KEYS.has(press.key);
  return focus === "control" && (press.key === "Enter" || press.key === " ");
}

/**
 * The navigation panel, docked or over the screen.
 */
const NAVIGATION_PANEL = ".nui-nav-panel";

/**
 * Whether a press with no Ctrl, Cmd or Alt is aimed inside the navigation panel while it lies over
 * the screen of a small window (#3924): the board behind it is out of reach, so Escape closes the
 * panel, and Delete or a tool's letter never changes a board nobody can see. The chords still run.
 */
export function ownsOverlayKey(press: KeyPress, target: EventTarget | null): boolean {
  if (press.ctrlKey || press.metaKey || press.altKey) return false;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest(`${NAVIGATION_PANEL}[data-mode='overlay']`) !== null;
}

/**
 * Whether a press is Escape aimed at a control inside a docked panel (the layers, frames,
 * inspector or navigation panel): Escape is the panel's, which closes and hands the keyboard back to its opener
 * (#2636), so the board's own Escape never takes it first and marks it handled.
 */
export function ownsPanelEscape(
  focus: KeyFocus,
  press: KeyPress,
  target: EventTarget | null,
): boolean {
  if (focus !== "control" || press.key !== "Escape") return false;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest("[data-docked-panel]") !== null ||
    target.closest(NAVIGATION_PANEL) !== null;
}

/**
 * Whether the element a press is aimed at opens its own menu on Shift+F10 or the menu key, as
 * its `aria-keyshortcuts` says (the title bar's path parts open the board menu, #148): the press
 * is that element's, not the board's context menu.
 */
export function ownsMenuKey(target: EventTarget | null, press: KeyPress): boolean {
  const menuKey = (press.key === "F10" && press.shiftKey) || press.key === "ContextMenu";
  if (!menuKey || typeof Element === "undefined" || !(target instanceof Element)) return false;
  const keys = target.closest("[aria-keyshortcuts]")?.getAttribute("aria-keyshortcuts") ?? "";
  return keys.split(/\s+/).some((key) => key === "Shift+F10" || key === "ContextMenu");
}

/**
 * Whether a press is Alt with Up or Down aimed at a sidebar row that moves itself with that chord,
 * as its `aria-keyshortcuts` says (a row in Layers or Frames, #3436): the press is the row's, not the
 * board's, which would duplicate the selected blocks or go back. The title bar's Back button names
 * Alt+ArrowUp too but is not a sidebar row, so the board keeps it.
 */
export function ownsRowMove(target: EventTarget | null, press: KeyPress): boolean {
  if (!press.altKey || press.ctrlKey || press.metaKey || press.shiftKey) return false;
  if (press.key !== "ArrowUp" && press.key !== "ArrowDown") return false;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  // The chord is on the row's own button, inside the row's slot (a row with a menu is a div).
  const holder = target.closest("[aria-keyshortcuts]");
  if (holder === null || holder.closest("[data-slot='sidebar-item']") === null) return false;
  const keys = holder.getAttribute("aria-keyshortcuts") ?? "";
  return keys.split(/\s+/).some((key) => key === `Alt+${press.key}`);
}

/**
 * The keys a focused separator moves itself with (WAI-ARIA window splitter): the arrows, Home and End.
 */
const SEPARATOR_KEYS: ReadonlySet<string> = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
]);

/**
 * Whether a press is a plain arrow, Home or End aimed at a focused separator (the docked chat's resize
 * edge): the press is the separator's, which resizes its column, never the board's pan, which would move
 * the board under the new room as well (#3175).
 */
export function ownsSeparatorKey(target: EventTarget | null, press: KeyPress): boolean {
  if (press.altKey || press.ctrlKey || press.metaKey || press.shiftKey) return false;
  if (!SEPARATOR_KEYS.has(press.key)) return false;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.getAttribute("role") === "separator" && target.hasAttribute("tabindex");
}

/**
 * Handles one key press: answers whether the board took it.
 */
export function dispatchKey(
  press: KeyPress,
  target: EventTarget | null,
  host: ShortcutHost,
): "handled" | "ignored" {
  // While the person draws an area for the export, the board behind the dim is out of reach:
  // none of its shortcuts (undo, Delete, a tool's letter, zoom) runs. The overlay keeps its own.
  if (drawingArea()) return "ignored";
  const held = host.screenKey?.(press) ?? null;
  if (held !== null) return held;
  const focus = keyFocus(target);
  // A layer's keys are its own; the browser key guard keeps the webview's from it.
  if (focus === "layer") return "ignored";
  if (host.headerKey?.(press, target) === true) return "handled";
  if (leftToFocus(focus, press) || ownsMenuKey(target, press) || ownsRowMove(target, press)) {
    return "ignored";
  }
  if (ownsSeparatorKey(target, press)) {
    return "ignored";
  }
  if (ownsPanelEscape(focus, press, target) || ownsOverlayKey(press, target)) return "ignored";
  if (focus === "toolbar" && singleKey(press) && !railLetter(press, target)) return "ignored";
  // Tab off the board's own stop moves through the window, a cell held or not (#1410).
  if (pageTab(press, target)) return "ignored";
  // A table's selected cell takes its own keys on the board: arrows, Tab, Enter and typing.
  if (focus === "board" && host.ownKey?.(press) === true) return "handled";
  const action = resolveKey(press, host.map, host.context(focus === "text"), host.platform);
  if (action === undefined) return "ignored";
  // The browser's clipboard key is the page's: heard, never prevented.
  if (action.kind === "native") {
    host.native?.(action.command);
    return "ignored";
  }
  if (action.kind !== "held") host.run(action);
  return "handled";
}

/**
 * Listens to every key on `target` (the window) for as long as the board is on screen, and
 * answers the function that stops listening.
 */
export function listenForShortcuts(
  host: ShortcutHost,
  target: Pick<Window, "addEventListener" | "removeEventListener"> = globalThis,
): () => void {
  const onKey = (event: KeyboardEvent) => {
    trackRightAlt(event);
    if (event.defaultPrevented) return;
    // A press that came out of a shadow root (a tool's panel) is never the board's, and its target
    // at the window is the shadow host, which would read as the board.
    if (foreignEvent(event)) return;
    const result = dispatchKey(readPress(event), eventOrigin(event), host);
    if (result === "handled") event.preventDefault();
  };
  target.addEventListener("keydown", onKey, { capture: true });
  target.addEventListener("keyup", trackRightAlt, { capture: true });
  target.addEventListener("blur", trackRightAlt, { capture: true });
  return () => {
    target.removeEventListener("keydown", onKey, { capture: true });
    target.removeEventListener("keyup", trackRightAlt, { capture: true });
    target.removeEventListener("blur", trackRightAlt, { capture: true });
  };
}
