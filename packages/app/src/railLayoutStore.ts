/**
 * @module
 * The rail's layout actions over the board store and the device state (#207, ADR-0256, ADR-0289): what
 * the board screen and the Storybook harness build their port's `railLayout` from. The layout
 * is read from storage the first time anything needs it and then lives in the board store, where
 * the rail draws it from.
 */
import { type DeviceStorage, deviceStorage } from "./deviceStorage.ts";
import { type RailLayoutActions, railLayoutActions } from "./railLayoutActions.ts";
import { pinnedSlots, readLayout } from "./railLayout.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { RAIL_SLOTS, type RailSlot } from "./toolSlots.ts";

/**
 * The actions over the board store, keeping the layout in `storage`.
 */
export function storeRailLayout(
  storage: DeviceStorage | null = deviceStorage(),
  slots: readonly RailSlot[] = RAIL_SLOTS,
): RailLayoutActions {
  const store = () => useBoardStore.getState();
  return railLayoutActions({
    slotIds: () => slots.map((slot) => slot.id),
    toolsOf: (id) => slots.find((slot) => slot.id === id)?.tools ?? [],
    storage,
    layout: () => store().railPinned,
    setLayout: (layout) => store().setRailPinned(layout),
    panelOpen: () => store().toolsPanelOpen,
    setPanelOpen: (open) => store().setToolsPanelOpen(open),
  });
}

/**
 * The slots the rail draws now: the pinned ones in the person's order. The layout is read from
 * `storage` into the store the first time, so the first draw is already the person's rail.
 */
export function railSlotsFor(
  slots: readonly RailSlot[],
  pinned: readonly string[] | null,
  storage: DeviceStorage | null = deviceStorage(),
): RailSlot[] {
  const layout = pinned ?? readLayout(storage, slots.map((slot) => slot.id)).layout;
  return pinnedSlots(slots, layout);
}
