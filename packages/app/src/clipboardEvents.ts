/**
 * @module
 * The browser's clipboard events on the board's page (#126, ADR-0069): `copy`, `cut` and `paste`
 * on the document go to the board's clipboard when the board has the keyboard, and are left alone
 * when a text field, an inline editor, a menu or a dialog has it, so typing copies and pastes
 * text as it always does. A menu's Copy and Cut ask for their event while the menu still has the
 * keyboard, and the board takes those. A new board's name, offered ready to type over and not yet
 * chosen by a key or a press, does not have the keyboard for a paste (#3922). An event the board
 * takes is not passed on.
 */
import type { BoardClipboard } from "./boardClipboard.ts";
import type { ClipboardData } from "./clipboardFormats.ts";
import { eventOrigin, foreignEvent } from "./keyboard/eventOrigin.ts";
import { keyFocus } from "./keyboard/shortcutDispatcher.ts";
import { nameOffered } from "./offeredName.ts";

/**
 * The part of a clipboard event the listener reads.
 */
export interface ClipboardEventLike {
  readonly target: EventTarget | null;
  readonly clipboardData: ClipboardData | null;
  preventDefault(): void;
}

/**
 * Whether the board takes a clipboard event aimed at `target`: the board, a toolbar or a button
 * has the keyboard, not a text field, an editor, a menu or a dialog.
 */
export function boardTakes(target: EventTarget | null): boolean {
  const focus = keyFocus(target);
  return focus === "board" || focus === "toolbar" || focus === "control";
}

/**
 * Handles one clipboard event of `kind` for the board's clipboard.
 */
export function handleClipboardEvent(
  clipboard: BoardClipboard,
  kind: "copy" | "cut" | "paste",
  event: ClipboardEventLike,
): void {
  const data = event.clipboardData;
  if (data === null || foreignEvent(event)) return;
  const asked = kind !== "paste" && clipboard.asked(kind);
  const origin = eventOrigin(event);
  // A new board's name is only offered until the person chooses it: the first paste is the board's.
  const offered = kind === "paste" && nameOffered(origin);
  if (!asked && !offered && !boardTakes(origin)) return;
  const taken = kind === "copy"
    ? clipboard.copy(data)
    : kind === "cut"
    ? clipboard.cut(data)
    : clipboard.paste(data);
  if (taken) event.preventDefault();
}

/**
 * Listens to the clipboard events on `target` (the document) for as long as the board is on
 * screen, and answers the function that stops listening.
 */
export function listenToClipboard(
  clipboard: BoardClipboard,
  target: Pick<Document, "addEventListener" | "removeEventListener"> = document,
): () => void {
  const listeners = (["copy", "cut", "paste"] as const).map((kind) => {
    const listener = (event: ClipboardEvent) => handleClipboardEvent(clipboard, kind, event);
    target.addEventListener(kind, listener);
    return () => target.removeEventListener(kind, listener);
  });
  return () => listeners.forEach((stop) => stop());
}
