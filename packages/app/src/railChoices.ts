/**
 * @module
 * Each rail slot's last flyout choice, kept on this device across restarts (#145): the outline the
 * Shapes slot last placed, the Frame slot's preset; and each slot's choices used last, its
 * library's Recent (#131). They belong to the person, not to a board, and
 * they are the chrome's, so they are kept with the core as device state (ADR-0289), not in its
 * preferences, whose choices are fixed lists the core knows; nothing kept leaves the device and no agent reads them.
 * What is read back is checked twice: here as at most 64 short slot names, each with one short
 * choice, anything else read as none, and by the slot, which keeps only a choice it offers.
 */
import { check, dictionary, list, text } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import { type DeviceStorage, deviceStorage } from "./deviceStorage.ts";
import { RECENT_KEPT, useBoardStore } from "./store/boardStore.ts";
import type { RailSlot } from "./toolSlots.ts";

/**
 * The storage key the choices are kept under.
 */
export const RAIL_CHOICES_KEY = "rail.choices";

/**
 * The most slots kept, more than the rail holds.
 */
const MAX_SLOTS = 64;

/**
 * What is kept: each slot's id with its last choice's id.
 */
const KEPT = dictionary(text({ max: 64 }), { max: MAX_SLOTS, names: /^[a-z][a-z0-9_-]{0,63}$/ });

/**
 * The storage key each slot's Recent is kept under.
 */
export const RAIL_RECENT_KEY = "rail.recent";

/**
 * What is kept of Recent: each slot's id with its choices used last, newest first.
 */
const KEPT_RECENT = dictionary(list(text({ max: 64 }), { max: RECENT_KEPT }), {
  max: MAX_SLOTS,
  names: /^[a-z][a-z0-9_-]{0,63}$/,
});

/**
 * Each slot's Recent kept in `storage`, keeping only choices the slot still offers, once each;
 * none for anything unreadable.
 */
export function readRailRecent(
  slots: readonly RailSlot[],
  storage: DeviceStorage | null = deviceStorage(),
): Readonly<Record<string, readonly string[]>> {
  try {
    const raw = storage?.getItem(RAIL_RECENT_KEY) ?? null;
    if (raw === null) return Object.freeze({});
    const read = check(KEPT_RECENT, JSON.parse(raw));
    if (!read.ok) return Object.freeze({});
    const kept: Record<string, readonly string[]> = {};
    for (const slot of slots) {
      if (!Object.hasOwn(read.value, slot.id)) continue;
      const offered = new Set(slot.variants.map((variant) => variant.id));
      const choices = [...new Set(read.value[slot.id] ?? [])].filter((id) => offered.has(id));
      if (choices.length > 0) kept[slot.id] = Object.freeze(choices);
    }
    return Object.freeze(kept);
  } catch (error) {
    // Storage that refuses (a DOMException), or text that is not JSON (a SyntaxError): no Recent
    // kept.
    ignoreExpected(error, DOMException, SyntaxError);
    return Object.freeze({});
  }
}

/**
 * The choices kept in `storage` that a slot in `slots` still offers, none for anything
 * unreadable: a choice from a newer build or a slot since taken away is left out.
 */
export function readRailChoices(
  slots: readonly RailSlot[],
  storage: DeviceStorage | null = deviceStorage(),
): Readonly<Record<string, string>> {
  try {
    const raw = storage?.getItem(RAIL_CHOICES_KEY) ?? null;
    if (raw === null) return Object.freeze({});
    const read = check(KEPT, JSON.parse(raw));
    if (!read.ok) return Object.freeze({});
    const kept: Record<string, string> = {};
    for (const slot of slots) {
      if (!Object.hasOwn(read.value, slot.id)) continue;
      const choice = read.value[slot.id];
      // A listed choice, or one the slot takes unlisted (a sticky's brand color, #1708).
      const taken = choice !== undefined &&
        (slot.variants.some((variant) => variant.id === choice) || slot.accepts?.(choice) === true);
      if (choice !== undefined && taken) {
        kept[slot.id] = choice;
      }
    }
    return Object.freeze(kept);
  } catch (error) {
    // Storage that refuses (a DOMException), or text that is not JSON (a SyntaxError): no choices
    // kept.
    ignoreExpected(error, DOMException, SyntaxError);
    return Object.freeze({});
  }
}

/**
 * Keeps `choices` in `storage`; a full or refusing storage keeps them for this session only.
 */
export function keepRailChoices(
  choices: Readonly<Record<string, string>>,
  storage: DeviceStorage | null = deviceStorage(),
): void {
  try {
    storage?.setItem(RAIL_CHOICES_KEY, JSON.stringify(choices));
  } catch (error) {
    // A full disk or a refusing page: the rail still shows them until the window closes.
    ignoreExpected(error, DOMException);
  }
}

/**
 * Keeps each slot's Recent in `storage`; a full or refusing storage keeps it for this session.
 */
export function keepRailRecent(
  recent: Readonly<Record<string, readonly string[]>>,
  storage: DeviceStorage | null = deviceStorage(),
): void {
  try {
    storage?.setItem(RAIL_RECENT_KEY, JSON.stringify(recent));
  } catch (error) {
    // As the choices: shown until the window closes.
    ignoreExpected(error, DOMException);
  }
}

/**
 * Puts the choices kept in `storage` on the rail and keeps each one the person makes from now on.
 * Returns the function that stops following.
 */
export function followRailChoices(
  slots: readonly RailSlot[],
  storage: DeviceStorage | null = deviceStorage(),
): () => void {
  const kept = readRailChoices(slots, storage);
  const recent = readRailRecent(slots, storage);
  const store = useBoardStore.getState();
  for (const [slot, choice] of Object.entries(kept)) {
    if (!Object.hasOwn(store.railChoices, slot)) store.chooseVariant(slot, choice);
  }
  // Recent as kept, after the choices put back, which each count as used.
  if (Object.keys(recent).length > 0) {
    store.keepRecent({ ...useBoardStore.getState().railRecent, ...recent });
  }
  return useBoardStore.subscribe((state, before) => {
    if (state.railChoices !== before.railChoices) keepRailChoices(state.railChoices, storage);
    if (state.railRecent !== before.railRecent) keepRailRecent(state.railRecent, storage);
  });
}
