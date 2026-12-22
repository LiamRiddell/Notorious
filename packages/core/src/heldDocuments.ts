/**
 * @module
 * The documents whose edits wait on this device for a plugin update (#3564, child of #2452). The
 * vault worker names them (`vault.held`, from the chunks it holds back from sync); the core keeps
 * the list on the attached vault beside the plugins below their floor, and the app snapshot tells
 * the page as `plugins.held`, so a board can say that some edits wait for the update. The page
 * never works them out from a path.
 *
 * ```mermaid
 * flowchart LR
 *   HELD["Held chunks on this device"] --> WORKER["Vault worker: vault.held, document ids"]
 *   WORKER --> CORE["readHeld: schema, kept on AttachedVault.heldDocuments"]
 *   CORE -->|"app snapshot: plugins.held"| PAGE["The page: the board's banner"]
 * ```
 */
import { logFailure } from "./failureLog.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * What keeps the held documents: a vault that holds the list.
 */
export interface HeldHolder {
  heldDocuments: readonly string[];
}

/**
 * Whether two lists name the same documents in the same order.
 */
export function sameHeld(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

/**
 * Reads `thread`'s held documents and keeps them on `vault`, calling `changed` when the list
 * changed so the page is told. A vault worker that cannot answer now is logged and leaves the list
 * as it was: the next read asks again, and the edits stay held whatever the page says. `current`
 * says whether the thread asked is still the vault's; an answer from one that is not is dropped.
 * Never throws.
 */
export async function readHeld(
  vault: HeldHolder,
  thread: Pick<VaultThread, "heldDocuments">,
  changed: () => void,
  current: () => boolean = () => true,
): Promise<void> {
  try {
    const next = await thread.heldDocuments();
    // An answer from a worker replaced meanwhile says nothing about the one running now.
    if (!current()) return;
    if (sameHeld(next, vault.heldDocuments)) return;
    vault.heldDocuments = [...next];
    changed();
  } catch (error) {
    logFailure(error);
  }
}
