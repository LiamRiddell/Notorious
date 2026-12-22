/**
 * @module
 * The keys the webview acts on by itself (#156, ADR-0051). The shell cannot turn the webview's
 * browser keys off (`AreBrowserAcceleratorKeysEnabled` is not exposed by `deno desktop`), so
 * every one of them is on. Most are taken back when the page handles the key and calls
 * `preventDefault`, so the board may bind them, but then it must bind them in every scope, or the
 * webview acts in the scopes it does not: Ctrl+= zooming the whole page while a note is edited.
 * A few are never the page's: the developer tools, caret browsing and closing the window. The key
 * map refuses a binding on one of those, and a unit test holds every other binding to the rule.
 */

/**
 * Keys the webview or Windows acts on whatever the page does, as `chordId` writes them: the
 * developer tools (F12, Ctrl+Shift+I, Ctrl+Shift+J), caret browsing (F7) and closing the window
 * (Alt+F4). No binding may take one.
 */
export const RESERVED_WEBVIEW_KEYS: ReadonlySet<string> = new Set([
  "F12",
  "Ctrl+Shift+I",
  "Ctrl+Shift+J",
  "F7",
  "Alt+F4",
]);

/**
 * The webview's browser keys a page takes back by handling them: find (Ctrl+F, F3, Ctrl+G),
 * print (Ctrl+P), reload (Ctrl+R, F5, Ctrl+Shift+R, Ctrl+F5, Shift+F5), page zoom (Ctrl+=, Ctrl++, Ctrl+-, Ctrl+0),
 * back and forward (Alt+Left, Alt+Right), the inspector (Ctrl+Shift+C) and view source (Ctrl+U).
 * A binding on one of them applies in every scope.
 */
export const WEBVIEW_KEYS: ReadonlySet<string> = new Set([
  "Ctrl+F",
  "F3",
  "Ctrl+G",
  "Ctrl+P",
  "Ctrl+R",
  "F5",
  "Ctrl+Shift+R",
  "Ctrl+F5",
  "Shift+F5",
  "Ctrl+=",
  "Ctrl++",
  "Ctrl+-",
  "Ctrl+0",
  "Alt+ArrowLeft",
  "Alt+ArrowRight",
  "Ctrl+Shift+C",
  "Ctrl+U",
]);
