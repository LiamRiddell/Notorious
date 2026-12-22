/**
 * @module
 * Whether the minimap shows is this device's `minimap` preference (#133), kept by the core like
 * the theme, so the next start and every board open with it as the person left it. The board
 * store holds it for the chrome; this keeps the two in step both ways without echoing a change
 * back to where it came from.
 */
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The preference's values.
 */
export type MinimapPreference = "shown" | "hidden";

/**
 * The preference for a minimap shown or hidden.
 */
export function minimapPreference(visible: boolean): MinimapPreference {
  return visible ? "shown" : "hidden";
}

/**
 * Whether a kept preference shows the minimap: only `shown` does. The minimap is hidden until asked
 * for, as the reference whiteboard's is (ADR-0462), so a core that keeps no such preference yet, or
 * a kept value that is not a choice, leaves it hidden.
 */
export function minimapKeptVisible(kept: unknown): boolean {
  return kept === "shown";
}

/**
 * Writes the preference with `write` each time the person shows or hides the minimap in a wide
 * window, unless the change came from the preference itself (`kept` already says so). Returns
 * the function that stops following.
 */
export function followMinimap(
  kept: () => unknown,
  write: (value: MinimapPreference) => void,
): () => void {
  return useBoardStore.subscribe((state, before) => {
    if (state.minimapVisible === before.minimapVisible) return;
    if (minimapKeptVisible(kept()) === state.minimapVisible) return;
    write(minimapPreference(state.minimapVisible));
  });
}

/**
 * Shows the kept preference in the board store: on start, and when another window changes it.
 */
export function applyMinimapPreference(kept: unknown): void {
  if (kept === undefined) return;
  useBoardStore.getState().setMinimapVisible(minimapKeptVisible(kept));
}
