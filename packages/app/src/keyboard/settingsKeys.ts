/**
 * @module
 * The two keys that open and leave Settings (docs/product/app-flows.md, section 11): Ctrl+, opens
 * it from anywhere a vault is open, and Escape returns to where Home was. Both listen on the
 * window, outside the board's shortcut dispatcher, so they follow its scope rules here
 * (ADR-0051): neither takes a press from a text field or an inline editor, nor from a menu,
 * popover or dialog that has focus, and Escape is left to whatever on the page already handled it.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["keydown on the window"] --> WHERE{"Where is focus?"}
 *   WHERE -->|"text field, editor, layer"| LEFT["Left alone"]
 *   WHERE -->|"anywhere else"| WHICH{"Which key?"}
 *   WHICH -->|"Ctrl+,"| OPEN["Open Settings, General"]
 *   WHICH -->|"Escape, not yet handled"| BACK["Back to where Home was"]
 * ```
 */
import { eventOrigin, foreignEvent } from "./eventOrigin.ts";
import { type KeyFocus, keyFocus } from "./shortcutDispatcher.ts";

/**
 * The parts of a key press these keys read.
 */
export interface SettingsPress {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly defaultPrevented: boolean;
  /**
   * True while an input method is composing, when Escape drops the composition instead.
   */
  readonly isComposing: boolean;
}

/**
 * Whether a press opens Settings: Ctrl+, (Cmd+, on a Mac), with no Alt, while focus is outside
 * any menu or dialog. A text field, the empty board's prompt box included, keeps the chord: it
 * means nothing to a field, as the navigation chords do not (ADR-0279).
 */
export function opensSettings(press: SettingsPress, focus: KeyFocus): boolean {
  if (focus === "layer") return false;
  return (press.ctrlKey || press.metaKey) && !press.altKey && press.key === ",";
}

/**
 * Whether a press leaves Settings: a plain Escape that nothing on the page has taken (a menu, a
 * dialog, the narrow window's navigation panel overlay and the shortcut search each prevent the default
 * when the Escape is theirs), outside a layer, and not one that ends an input method's
 * composition.
 */
export function leavesSettings(press: SettingsPress, focus: KeyFocus): boolean {
  if (press.defaultPrevented || press.isComposing || focus === "layer") return false;
  if (press.ctrlKey || press.metaKey || press.altKey) return false;
  // "Esc" is what older WebView2 builds report for the same key.
  return press.key === "Escape" || press.key === "Esc";
}

/**
 * Listens on the window for presses that `decides` takes, prevents their default and runs
 * `then`. Answers a function that stops listening.
 */
function listenFor(
  decides: (press: SettingsPress, focus: KeyFocus) => boolean,
  then: () => void,
): () => void {
  const onKey = (event: KeyboardEvent) => {
    // A press out of a tool's shadow root is never the board's (ADR-0566 addendum).
    if (foreignEvent(event)) return;
    if (!decides(event, keyFocus(eventOrigin(event)))) return;
    event.preventDefault();
    then();
  };
  addEventListener("keydown", onKey);
  return () => removeEventListener("keydown", onKey);
}

/**
 * Ctrl+, runs `open`. Answers a function that stops listening.
 */
export function listenForSettingsKey(open: () => void): () => void {
  return listenFor(opensSettings, open);
}

/**
 * Escape runs `back`, once the page has had its turn at the press. Answers a function that stops
 * listening.
 */
export function listenForSettingsEscape(back: () => void): () => void {
  return listenFor(leavesSettings, back);
}
