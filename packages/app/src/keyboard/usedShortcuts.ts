/**
 * @module
 * The shortcuts this person has run by key on this device (#185), which the shortcuts sheet draws
 * with filled key caps, as a design tool's does. They are kept with the core (ADR-0289), in the app
 * data folder; nothing leaves the device and no agent reads them. What is read back is checked: a list of at most 500 row ids, each a short
 * text, anything else read as none.
 */
import { create } from "zustand";
import { check, list, text } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import { type DeviceStorage, deviceStorage } from "../deviceStorage.ts";

/**
 * The storage key the used shortcuts are kept under.
 */
export const USED_SHORTCUTS_KEY = "shortcuts.used";

/**
 * The most rows kept, more than the sheet holds.
 */
const MAX_USED = 500;

/**
 * What is kept: the ids of the rows run by key.
 */
const KEPT = list(text({ max: 200 }), { max: MAX_USED });

/**
 * Where the used shortcuts are kept: the device state, or a stand-in in tests.
 */
export type UsedShortcutsStorage = DeviceStorage;

/**
 * The used rows kept in `storage`, none for anything unreadable.
 */
export function readUsed(storage: UsedShortcutsStorage | null = deviceStorage()): Set<string> {
  try {
    const raw = storage?.getItem(USED_SHORTCUTS_KEY) ?? null;
    if (raw === null) return new Set();
    const read = check(KEPT, JSON.parse(raw));
    return read.ok ? new Set(read.value) : new Set();
  } catch (error) {
    // Storage that refuses (a DOMException), or text that is not JSON (a SyntaxError): none used
    // yet.
    ignoreExpected(error, DOMException, SyntaxError);
    return new Set();
  }
}

/**
 * The used rows with `id` added, kept in `storage`; a full or refusing storage keeps them for
 * this session only.
 */
export function markUsed(
  used: ReadonlySet<string>,
  id: string,
  storage: UsedShortcutsStorage | null = deviceStorage(),
): Set<string> {
  if (used.has(id) || used.size >= MAX_USED || id.length > 200) return new Set(used);
  const next = new Set(used).add(id);
  try {
    storage?.setItem(USED_SHORTCUTS_KEY, JSON.stringify([...next]));
  } catch (error) {
    // A full disk or a refusing page: the sheet still shows it until the window closes.
    ignoreExpected(error, DOMException);
  }
  return next;
}

/**
 * The used shortcuts, for the sheet to draw.
 */
export const useUsedShortcuts = create<{
  readonly used: ReadonlySet<string>;
  use(id: string): void;
}>()((set) => ({
  used: readUsed(),
  use: (id) => set((state) => state.used.has(id) ? state : { used: markUsed(state.used, id) }),
}));
