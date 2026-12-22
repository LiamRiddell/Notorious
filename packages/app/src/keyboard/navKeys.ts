/**
 * @module
 * The navigation keys on the screens that have no board (ADR-0278): Ctrl+O opens the Go to panel,
 * Ctrl+1 goes to Home, Ctrl+T makes a board, Ctrl+Shift+P a project and Ctrl+Shift+N a new window
 * (#1380), from Home and Settings as they do from a board. On a board the same keys run through
 * the shortcut dispatcher (the commands `app.nav.open`, `app.nav.go`, `app.nav.new_board`,
 * `app.nav.new_project`, `app.nav.new_window`). A key is read as the dispatcher reads it
 * (`pressChords`): a letter by its place on a keyboard that types another script, a digit by its
 * key, so Ctrl+Shift+N is the N key on a Cyrillic or Greek layout and Ctrl+1 is the 1 key on AZERTY;
 * this listens on the window in the bubble phase, so it sees only what the dispatcher left, and it
 * never takes a press from a menu, popover or dialog, or one already handled. A text field does not
 * keep these keys (titlebar.md section 6): an empty board's prompt has the keyboard when the board
 * opens, and its Ctrl+O must still open the panel (ADR-0279).
 */
import { eventOrigin, foreignEvent } from "./eventOrigin.ts";
import { type KeyFocus, keyFocus } from "./shortcutDispatcher.ts";
import { pressChords } from "./keyPress.ts";
import type { NavActions } from "../navigation.ts";

/**
 * The parts of a key press these keys read.
 */
export interface NavPress {
  readonly key: string;
  /**
   * The physical key (`KeyN`, `Digit1`), which a layout of another script is read by.
   */
  readonly code?: string;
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
 * What a navigation key asks for.
 */
export type NavKey = "open" | "panel" | "home" | "new-board" | "new-project" | "new-window";

/**
 * Each navigation key's chord, as `chordId` writes it.
 */
const NAV_CHORDS: ReadonlyMap<string, NavKey> = new Map<string, NavKey>([
  ["Ctrl+O", "open"],
  ["Ctrl+Shift+B", "panel"],
  ["Ctrl+1", "home"],
  ["Ctrl+T", "new-board"],
  ["Ctrl+Shift+P", "new-project"],
  ["Ctrl+Shift+N", "new-window"],
]);

/**
 * Which navigation key a press is, or null: Ctrl (Cmd on a Mac) with O, 1 or T and no Alt or Shift,
 * or with Shift and P or N, not yet handled, while focus is not in a menu, popover or dialog.
 */
export function navKeyFor(press: NavPress, focus: KeyFocus): NavKey | null {
  if (press.defaultPrevented || press.isComposing) return null;
  // A text field does not keep these: Ctrl with O, 1 or T is nothing to a field (ADR-0279).
  if (focus === "layer") return null;
  if (!(press.ctrlKey || press.metaKey) || press.altKey) return null;
  if (typeof press.key !== "string") return null;
  // Cmd on a Mac reads as Ctrl does on Windows.
  const platform = press.metaKey && !press.ctrlKey ? "macos" : "windows";
  for (const chord of pressChords(press, platform)) {
    const key = NAV_CHORDS.get(chord);
    if (key !== undefined) return key;
  }
  return null;
}

/**
 * Runs the navigation for a key.
 */
export function runNavKey(key: NavKey, actions: NavActions): void {
  if (key === "open") actions.open();
  else if (key === "panel") actions.panel();
  else if (key === "home") actions.go("vault");
  else if (key === "new-board") void actions.newBoard();
  else if (key === "new-window") void actions.newWindow();
  else actions.newProject();
}

/**
 * Listens for the navigation keys, keeping the webview's own use of them (Open, New tab) from
 * them. Answers a function that stops listening.
 */
export function listenForNavKeys(actions: NavActions): () => void {
  const onKey = (event: KeyboardEvent) => {
    // A press out of a tool's shadow root is never the board's (ADR-0566 addendum).
    if (foreignEvent(event)) return;
    const key = navKeyFor(event, keyFocus(eventOrigin(event)));
    if (key === null) return;
    event.preventDefault();
    runNavKey(key, actions);
  };
  addEventListener("keydown", onKey);
  return () => removeEventListener("keydown", onKey);
}
