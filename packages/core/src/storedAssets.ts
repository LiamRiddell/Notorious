/**
 * @module
 * The assets the core stored lately in a vault (ADR-0486, #1985): a picture or a file a person
 * dropped, or an agent stored, that no block shows yet. An agent that stores a picture and then
 * places it names an asset no block of its scope shows, so the reach of `agentReach.ts` finds it
 * nowhere; the core remembers the last few it stored, in this run of the app, and vouches for
 * those, since an asset's id cannot be guessed and is known only to who stored it or read it.
 * Nothing here is kept on disk; the set is bounded, oldest out.
 */
import { registryIdOf } from "@notorious/model";

/**
 * How many assets are remembered for one vault.
 */
export const MAX_REMEMBERED_ASSETS = 256;

/**
 * The remembered assets of each vault's thread, in the order they were stored.
 */
const STORED = new WeakMap<object, Set<string>>();

/**
 * Remembers the asset a store answered for `thread`'s vault, and answers `stored` again. The answer
 * names its asset as `<id>.<extension>` or by its bare id (`vault.asset.store`).
 */
export function rememberStored<Answer extends { readonly asset: string }>(
  thread: object,
  stored: Answer,
): Answer {
  const id = registryIdOf(stored.asset) ?? stored.asset;
  const set = STORED.get(thread) ?? new Set<string>();
  set.delete(id);
  set.add(id);
  for (const old of set) {
    if (set.size <= MAX_REMEMBERED_ASSETS) break;
    set.delete(old);
  }
  STORED.set(thread, set);
  return stored;
}

/**
 * Whether the core stored `asset` (a bare registry id) lately for `thread`'s vault.
 */
export function wasStored(thread: object, asset: string): boolean {
  return STORED.get(thread)?.has(asset) === true;
}
