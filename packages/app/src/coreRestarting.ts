/**
 * @module
 * Whether the host's watchdog is restarting the core now (`CoreRecoveryState` "restarting"), as one
 * small shared flag the connection banner reads (connectionBanner.tsx). The page's bridge says it
 * (`Bridge.onRecovery`): "restarting" sets it; "recovered" and "stopped" clear it, the crash screen
 * being the stopped core's own.
 */
import { useSyncExternalStore } from "react";
import type { CoreRecoveryState } from "@notorious/protocol";

/**
 * The flag and the listeners it tells.
 */
const STATE: { restarting: boolean; readonly listeners: Set<() => void> } = {
  restarting: false,
  listeners: new Set(),
};

/**
 * Takes the watchdog's word on the core: restarting or not, telling the listeners on a change.
 */
export function hearRecovery(word: CoreRecoveryState): void {
  const restarting = word === "restarting";
  if (STATE.restarting === restarting) return;
  STATE.restarting = restarting;
  for (const listener of [...STATE.listeners]) listener();
}

/**
 * Whether the core is being restarted now.
 */
export function coreRestartingNow(): boolean {
  return STATE.restarting;
}

/**
 * Follows the flag; answers the function that stops following.
 */
export function followCoreRestarting(listener: () => void): () => void {
  STATE.listeners.add(listener);
  return () => STATE.listeners.delete(listener);
}

/**
 * The flag, in a component, drawn again when it changes.
 */
export function useCoreRestarting(): boolean {
  return useSyncExternalStore(followCoreRestarting, coreRestartingNow, () => false);
}
