/**
 * @module
 * The rail follows the open vault's pins (ADR-0465). The core keeps the layout in the vault and
 * answers it in the app's state (`vault.railLayout`); this puts it in the board store, where the
 * rail draws it from, whenever it differs from what the rail holds: when a vault opens, and when
 * a change another window or a reopened vault brings. The page's own change comes back equal and
 * does nothing, so there is no loop. The list is resolved as every stored layout is (unknown and
 * repeated ids dropped, Select first, at most 50), so a vault that names a tool this device does
 * not have draws without it.
 */
import { resolveLayout } from "./railLayout.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { RAIL_SLOTS, type RailSlot } from "./toolSlots.ts";

/**
 * The layout the rail should now hold, or null when it already holds the vault's or the vault
 * keeps none.
 */
export function vaultRailChange(
  vault: readonly string[] | null | undefined,
  current: readonly string[] | null,
  slotIds: readonly string[],
): readonly string[] | null {
  if (vault === null || vault === undefined) return null;
  const next = resolveLayout(vault, slotIds);
  const same = current !== null && current.length === next.length &&
    current.every((id, at) => id === next[at]);
  return same ? null : next;
}

/**
 * Applies the vault's layout to the board store once, now, and again whenever the app's state
 * brings a different one. Answers how to stop.
 */
export function watchVaultRail(slots: readonly RailSlot[] = RAIL_SLOTS): () => void {
  const slotIds = slots.map((slot) => slot.id);
  const apply = (vault: readonly string[] | null | undefined): void => {
    const board = useBoardStore.getState();
    const next = vaultRailChange(vault, board.railPinned, slotIds);
    if (next !== null) board.setRailPinned(next);
  };
  apply(useAppStore.getState().app?.vault?.railLayout);
  return useAppStore.subscribe((state, before) => {
    const now = state.app?.vault?.railLayout;
    if (now !== before.app?.vault?.railLayout) apply(now);
  });
}
