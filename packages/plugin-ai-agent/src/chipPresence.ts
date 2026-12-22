/**
 * @module
 * Keeps a chip drawn for the beat its exit takes (agent chat step 5, motion section 7.5): a list
 * that loses an item answers the list with the item still in its old place, marked leaving, until
 * `retain` milliseconds are over, so the row's own motion can fade it out. Under reduced motion
 * `retain` is 0 and an item goes at once.
 */
import { useEffect, useRef, useState } from "react";

/**
 * An item as drawn: whether it is on its way out.
 */
export interface Present<T> {
  readonly item: T;
  readonly leaving: boolean;
}

/**
 * Items that are gone and still drawn, with the place each had.
 */
interface Gone<T> {
  readonly item: T;
  readonly index: number;
}

/**
 * `items` as drawn: the items now, and each one that left in the last `retain` milliseconds at the
 * place it had.
 */
export function mergeLeaving<T extends { readonly id: string }>(
  items: readonly T[],
  gone: readonly Gone<T>[],
): readonly Present<T>[] {
  const present: Present<T>[] = items.map((item) => ({ item, leaving: false }));
  const live = new Set(items.map((item) => item.id));
  for (const each of [...gone].sort((one, other) => one.index - other.index)) {
    if (!live.has(each.item.id)) {
      present.splice(Math.min(each.index, present.length), 0, { item: each.item, leaving: true });
    }
  }
  return present;
}

/**
 * The hook: `items` with the ones that just left still in place for `retain` milliseconds.
 */
export function useLeaving<T extends { readonly id: string }>(
  items: readonly T[],
  retain: number,
): readonly Present<T>[] {
  const [gone, setGone] = useState<readonly Gone<T>[]>([]);
  const last = useRef<readonly T[]>(items);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // A timer still waiting when the row goes is canceled, so nothing is set on a gone row.
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    const before = last.current;
    last.current = items;
    if (retain <= 0) return;
    const now = new Set(items.map((item) => item.id));
    const left = before.flatMap((item, index) => now.has(item.id) ? [] : [{ item, index }]);
    if (left.length === 0) return;
    setGone((each) => [...each, ...left]);
    timers.current.push(
      setTimeout(() => setGone((each) => each.filter((one) => !left.includes(one))), retain),
    );
  }, [items, retain]);
  return mergeLeaving(items, gone);
}
