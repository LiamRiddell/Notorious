/**
 * @module
 * Keys typed while a block is being made (pass 10, rule T4 of ADR-0417): from the click that adds
 * a block until the board answers with it, the block is not on the board yet, so nothing is
 * selected for the keys to type into and they would reach the board and be lost. The board
 * keeps every key a field answers, in order, and hands them to the new block's edit: the edit it
 * opens on create, or for a kind that waits selected, the edit typing opens, so R, a click and
 * "ab" typed at once leave a rectangle holding "ab", as the reference whiteboard's hidden editor
 * does.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["Click adds a block"] -->|"holdCreationKeys"| HELD["Keys kept, in order"]
 *   HELD -->|"the board answers"| OPEN["The new block's edit"]
 *   OPEN -->|"PendingKeys.playInto"| FIELD["Its field, every key"]
 * ```
 */
import { foreignEvent } from "../keyboard/eventOrigin.ts";
import { keptKey, PendingKeys } from "./pendingKeys.ts";

/**
 * Keys kept while a block is made, and how to stop keeping them.
 */
export interface CreationKeys {
  readonly keys: PendingKeys;
  /**
   * Stops keeping keys: the block arrived, or the add was refused.
   */
  stop(): void;
}

/**
 * Keeps, in the capture phase of the page, every key a field answers until `stop`: text, Enter,
 * Backspace and chords such as Ctrl+A, taken from the board so none runs a shortcut meanwhile.
 * Escape, the function keys and a lone modifier are left to the page, as are keys composed by
 * an input method. With `keep` false (a kind that takes no text), and on a page with no window,
 * it keeps nothing and every key goes on to the board.
 */
export function holdCreationKeys(keep = true): CreationKeys {
  const keys = new PendingKeys();
  if (!keep || typeof addEventListener !== "function") return { keys, stop: () => {} };
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || foreignEvent(event) || !keptKey(event) || !keys.add(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  addEventListener("keydown", onKey, true);
  return { keys, stop: () => removeEventListener("keydown", onKey, true) };
}
