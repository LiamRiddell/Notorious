/**
 * @module
 * The plugins this build runs below the floor of the vault a window shows (ADR-0408 §2). The vault
 * worker already reads the floors from the vault's signed ledger for every board it opens
 * (`VaultThread.floors`); the core works the plugins below them out with `pluginsBelowFloor` and
 * keeps them on the attached vault, and the app snapshot tells the page, which draws every block
 * of those plugins as the placeholder that asks for the update. The page never works them out
 * from a block, and a floor the ledger names for no plugin of this build is left out.
 *
 * ```mermaid
 * flowchart LR
 *   LEDGER["Vault ledger: floors"] --> WORKER["Vault worker: vault.floors"]
 *   WORKER --> CORE["outdatedOf: below the floor, sorted"]
 *   CORE --> KEPT["AttachedVault.outdatedPlugins"]
 *   KEPT -->|"app snapshot: plugins.outdated"| PAGE["The page: Update placeholder"]
 * ```
 */
import { pluginsBelowFloor } from "@notorious/commands";
import { pluginOf } from "@notorious/plugins";
import { logFailure } from "./failureLog.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * The plugins of this build that run below their floor in `floors`, sorted by id so two reads of
 * the same ledger answer the same list. A name that is no plugin's id is dropped, so only a
 * plugin of the table ever reaches the page.
 */
export function outdatedOf(floors: ReadonlyMap<string, number>): readonly string[] {
  return pluginsBelowFloor(floors).filter((plugin) => pluginOf(plugin) !== undefined).sort();
}

/**
 * Whether two lists name the same plugins in the same order.
 */
export function sameOutdated(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((plugin, index) => plugin === second[index]);
}

/**
 * What keeps the plugins below the floor: a vault that holds the list.
 */
export interface OutdatedHolder {
  outdatedPlugins: readonly string[];
}

/**
 * Keeps on `vault` the plugins `floors` puts this build below, and calls `changed` when the list
 * changed, so the page is told. Answers whether it changed.
 */
export function keepOutdated(
  vault: OutdatedHolder,
  floors: ReadonlyMap<string, number>,
  changed: () => void,
): boolean {
  const next = outdatedOf(floors);
  if (sameOutdated(next, vault.outdatedPlugins)) return false;
  vault.outdatedPlugins = next;
  changed();
  return true;
}

/**
 * Reads `thread`'s floors and keeps the plugins below them on `vault`. A vault worker that cannot
 * answer now is logged and leaves the list as it was: the board's open reads the floors again, and
 * the board's gate refuses the edits whatever the page draws. Never throws.
 */
export async function readOutdated(
  vault: OutdatedHolder,
  thread: Pick<VaultThread, "floors">,
  changed: () => void,
): Promise<void> {
  try {
    keepOutdated(vault, await thread.floors(), changed);
  } catch (error) {
    logFailure(error);
  }
}
