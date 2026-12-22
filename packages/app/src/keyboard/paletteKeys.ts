/**
 * @module
 * Ctrl+/ on the screens that have no board (#493): the command palette opens from Home, Settings
 * and the launcher as it does from a board. The board's own Ctrl+/ runs through the shortcut
 * dispatcher (the command `app.command_bar.open`); this listens on the window, in the bubble
 * phase, so it sees only what the dispatcher left. It follows the same scope rules (ADR-0051):
 * it never takes a press from a text field or an inline editor, where Ctrl+K is the editor's link
 * key, nor from a menu, popover or dialog that has focus, nor one already handled.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["keydown on the window"] --> HANDLED{"Already handled?"}
 *   HANDLED -->|"yes"| LEFT["Left alone"]
 *   HANDLED -->|"no"| WHERE{"Where is focus?"}
 *   WHERE -->|"text field, editor, layer"| LEFT
 *   WHERE -->|"anywhere else"| OPEN["Open the command palette"]
 * ```
 */
import { eventOrigin, foreignEvent } from "./eventOrigin.ts";
import { type KeyFocus, keyFocus } from "./shortcutDispatcher.ts";

/**
 * The parts of a key press this key reads.
 */
export interface PalettePress {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented: boolean;
  /**
   * True while an input method is composing.
   */
  readonly isComposing: boolean;
}

/**
 * Whether a press opens the palette: Ctrl+/ (Cmd+/ on a Mac) with no Alt, not yet handled, while
 * focus is outside any text field, editor, menu or dialog. `/` is read as the character the press
 * makes, Shift allowed, so a layout where `/` is a shifted key (German Shift+7, French Shift+:) opens
 * it too (ADR-0445).
 */
export function opensPalette(press: PalettePress, focus: KeyFocus): boolean {
  if (press.defaultPrevented || press.isComposing) return false;
  if (focus === "text" || focus === "layer") return false;
  if (!(press.ctrlKey || press.metaKey) || press.altKey) return false;
  // Ctrl+/ (ADR-0445): Ctrl+K is the link key, as in the reference whiteboard.
  return press.key === "/";
}

/**
 * Ctrl+/ runs `open`, and the webview's own use of the key is kept from it. Answers a function
 * that stops listening.
 */
export function listenForPaletteKey(open: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    // A press out of a tool's shadow root is never the board's (ADR-0566 addendum).
    if (foreignEvent(event)) return;
    if (!opensPalette(event, keyFocus(eventOrigin(event)))) return;
    event.preventDefault();
    open();
  };
  addEventListener("keydown", onKey);
  return () => removeEventListener("keydown", onKey);
}
