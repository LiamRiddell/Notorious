/**
 * @module
 * Takes the webview's browser keys back on every screen (#1207, ADR-0314). The shell cannot turn
 * them off (ADR-0051), and the board's shortcut dispatcher only listens while a board is on
 * screen, so the page installs one guard before its first draw that holds for its whole life:
 *
 * - A key press that is one of the webview's own keys (`WEBVIEW_KEYS`: reload, print, find, page
 *   zoom, back and forward, the inspector, view source) has its default prevented. It listens on the document in the capture phase, after the dispatcher on the window,
 *   so a key the board binds (Ctrl+= zooms the board) still runs there first, and before any
 *   element that stops the press from going further.
 * - A Ctrl wheel never zooms the whole page.
 * - A right-click that nothing on the page answered shows no browser menu (Back, Reload, Print,
 *   Inspect), except in a text field or an editor, whose menu holds cut, copy, paste and spelling.
 *
 * A development page (`deno task dev`, `deno task page:dev`) keeps the reload keys and the
 * browser's menu. Still the webview's whatever the page does: the developer tools (F12,
 * Ctrl+Shift+I, Ctrl+Shift+J), caret browsing (F7) and closing the window (Alt+F4).
 *
 * ```mermaid
 * flowchart LR
 *   KEY["keydown"] --> BOARD["Board dispatcher, window capture"]
 *   BOARD --> GUARD{"A webview key?"}
 *   GUARD -->|"yes"| PREVENT["Default prevented"]
 *   GUARD -->|"no"| PAGE["Left to the page"]
 *   MENU["contextmenu, not answered"] --> FIELD{"A text field?"}
 *   FIELD -->|"yes"| NATIVE["Editing menu"]
 *   FIELD -->|"no"| PREVENT
 * ```
 */
import { PAGE_DEVELOPMENT_META } from "@notorious/protocol";
import { type KeyPress, pressChords, readPress } from "./keyPress.ts";
import { takesText } from "./shortcutDispatcher.ts";
import { WEBVIEW_KEYS } from "./webviewKeys.ts";

/**
 * The reload keys, which a development page keeps: Ctrl+R, F5, Ctrl+Shift+R, Ctrl+F5 and
 * Shift+F5, as `chordId` writes them.
 */
const RELOAD_KEY = /^(Ctrl\+)?(Shift\+)?(R|F5)$/;

/**
 * An event target the guard listens on: the window or the document, or a test's stand-in.
 */
export interface GuardTarget {
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: AddEventListenerOptions | boolean,
  ): void;
}

/**
 * Whether a press is a browser key the guard takes back: one of the webview's keys as any layout
 * types it, with Windows' Ctrl. None while an input method composes or AltGr is held, and a
 * development page keeps the reload keys.
 */
export function takesBack(press: KeyPress, development: boolean): boolean {
  return pressChords(press).some((chord) =>
    WEBVIEW_KEYS.has(chord) && !(development && RELOAD_KEY.test(chord))
  );
}

/**
 * Whether a right-click keeps the browser's menu: in a text field or an editor, where it holds
 * cut, copy, paste and spelling suggestions.
 */
export function keepsMenu(target: unknown): boolean {
  return typeof Element !== "undefined" && target instanceof Element && takesText(target);
}

/**
 * Whether a document is a development page: it carries the development `<meta>` element.
 */
export function developmentPage(
  page: { querySelector(selectors: string): object | null },
): boolean {
  return page.querySelector(`meta[name="${PAGE_DEVELOPMENT_META}"]`) !== null;
}

/**
 * A listener that prevents the default of every event `taken` says.
 */
function preventing(taken: (event: Event) => boolean): (event: Event) => void {
  return (event) => {
    if (taken(event)) event.preventDefault();
  };
}

/**
 * Takes the browser keys, the Ctrl wheel and the browser's menu back for the page's life:
 * `page` (the document) hears the keys after the window's own listeners, `window` the wheel
 * and the right-click. Nothing stops it, since every screen needs it.
 */
export function listenForBrowserKeys(
  development: boolean,
  page: GuardTarget,
  window: GuardTarget,
): void {
  page.addEventListener(
    "keydown",
    preventing((event) => takesBack(readPress(event), development)),
    true,
  );
  window.addEventListener("wheel", preventing((event) => Reflect.get(event, "ctrlKey") === true), {
    capture: true,
    passive: false,
  });
  window.addEventListener(
    "contextmenu",
    preventing((event) => !development && !keepsMenu(event.target)),
  );
}
