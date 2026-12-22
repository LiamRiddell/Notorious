/**
 * @module
 * Reading a vault's tree settings again while it is open (#2290): another device may have
 * changed one, which the vault worker's health names by a signature of the settings. The thread
 * keeps the copies; this reads them again and says whether any differed.
 */
import type { VaultThread } from "./vaultThread.ts";
import { readSettings } from "./vaultStart.ts";

/**
 * The settings signature each thread holds, as the worker's health last named it. A thread that
 * has not been refreshed has none.
 */
const HELD = new WeakMap<object, string>();

/**
 * The signature of the settings `thread` holds, or null before its first refresh.
 */
export function heldSignature(thread: object): string | null {
  return HELD.get(thread) ?? null;
}

/**
 * Records the signature `thread` holds from its start, so the first health check does not read
 * the tree again.
 */
export function holdSignature(thread: object, signature: string | null): void {
  if (signature !== null) HELD.set(thread, signature);
}

/**
 * Reads the tree's settings and entries from the worker again, since its health named a signature
 * `thread` does not hold: another device synced a change in. Answers whether any of them differs
 * from the copy held, so a refresh that finds the same (a merge that changed nothing) tells the
 * page nothing. A damaged answer throws and leaves the copies as they were.
 *
 * A change made here while the answer was on its way is newer than the answer: each copy that was
 * replaced meanwhile is kept, and the signature is not recorded, so the next health check reads
 * again and the other device's change is not lost.
 *
 * The copies are compared one setting at a time and entry by entry, stopping at the first
 * difference, never by writing both whole trees out as text (#3168): a tree of 100,000 entries
 * that grew by one answers at once, since the lengths differ.
 */
export async function refreshSettings(
  thread: Pick<VaultThread, "assetRequest"> & HeldSettings,
  signature: string,
): Promise<boolean> {
  const asked = { ...heldCopy(thread) };
  const fresh = readSettings(await thread.assetRequest({ type: "vault.settings" }));
  let raced = false;
  let changed = false;
  for (const key of SETTING_KEYS) {
    if (thread[key] !== asked[key]) {
      raced = true;
      continue;
    }
    changed = changed || !sameData(thread[key], fresh[key]);
    Object.assign(thread, { [key]: fresh[key] });
  }
  if (!raced) HELD.set(thread, signature);
  return changed;
}

/**
 * Whether two plain values (text, numbers, booleans, null, lists and plain records) hold the same
 * data. It stops at the first difference and visits nothing twice, so two equal copies cost one
 * walk and two copies that differ early cost almost nothing. A key is read only when it is the
 * record's own, so a prototype name is a name like any other.
 */
export function sameData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, at) => sameData(item, right[at]));
  }
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) =>
    Object.hasOwn(right, key) && sameData(Reflect.get(left, key), Reflect.get(right, key))
  );
}

/**
 * The copies a refresh replaces.
 */
const SETTING_KEYS = [
  "entries",
  "retention",
  "railLayout",
  "brandColors",
  "templates",
  "stylePresets",
] as const;

/**
 * What a thread holds of the tree that a refresh replaces.
 */
type HeldSettings = Pick<
  VaultThread,
  "entries" | "retention" | "railLayout" | "brandColors" | "templates" | "stylePresets"
>;

/**
 * The settings `thread` holds, for comparing before and after.
 */
function heldCopy(thread: HeldSettings): HeldSettings {
  const { entries, retention, railLayout, brandColors, templates, stylePresets } = thread;
  return { entries, retention, railLayout, brandColors, templates, stylePresets };
}
