/**
 * @module
 * The edits a plugin's handler makes to the person's selection (ADR-0376), as the arranging
 * plugin's arrange, flip, align and distribute do: the selection split into the blocks that may
 * change and the locked ones (#136), the ones an action may change after the status line says why
 * it leaves some out, one change run on the board, and the words that say how to unlock blocks
 * with this platform's key. The board's controller makes them in the app and the story harness
 * over its fake board, so a story edits the selection exactly as the app does.
 *
 * ```mermaid
 * flowchart LR
 *   HANDLER["A plugin's handler"] -->|"unlocked(), changeable()"| SELECTION["The selection, locks read"]
 *   HANDLER -->|"write(calls)"| BOARD["The board, one change"]
 *   BOARD -->|"changed, or null when refused"| HANDLER
 * ```
 */
import type { CommandCall } from "../edits.ts";

/**
 * What a plugin's handler may do to the selection.
 */
export interface SelectionEdits {
  /**
   * The selected blocks that are not locked in place, and how many were; an id with no block
   * counts as not locked, so the board names it.
   */
  unlocked(): { readonly free: readonly string[]; readonly locked: number };
  /**
   * The selected blocks an action may change, after saying "Locked items were skipped" when it
   * leaves some out, or how to unlock them when it may change none.
   */
  changeable(): readonly string[];
  /**
   * Runs `calls` as one change: whether it changed the board, or null when the board refused it,
   * which the status line has said.
   */
  write(calls: readonly CommandCall[]): Promise<{ readonly changed: boolean } | null>;
  /**
   * What the status line says when an action finds only locked blocks: how to unlock them, with
   * the key as this platform writes it.
   */
  lockedHint(): string;
}
