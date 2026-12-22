/**
 * @module
 * How many of a board's comment pins are mounted at a time (#2983, ADR-0550): the first few at
 * once, then a few more each frame, so the load of thousands of comments is many small tasks and
 * not one long one.
 */
import { useEffect, useRef, useState } from "react";
import type { CommentThread } from "@notorious/protocol";

/**
 * How many pins are mounted at once on a board's first draw: a board with this many threads or
 * fewer draws every pin in one render, as it always did.
 */
export const FIRST_PINS = 200;

/**
 * How many more pins are mounted in each frame after the first, past `FIRST_PINS`: about 10
 * milliseconds of drawing a frame, so a board of 10,000 comments never holds the page for one long
 * task (#2983), and is whole in under a second.
 */
export const PINS_PER_FRAME = 150;

/**
 * How many of `total` pins to have mounted one frame on, from `mounted` now: `PINS_PER_FRAME` more,
 * never more than there are and never fewer than `FIRST_PINS` or than before. A count that is not
 * a number above zero is none.
 */
export function pinsMounted(mounted: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const before = Number.isFinite(mounted) ? Math.floor(mounted) : 0;
  return Math.min(Math.floor(total), Math.max(before, FIRST_PINS) + PINS_PER_FRAME);
}

/**
 * The pins to draw of the `threads` shown, with `count` of them mounted: the first `count` in their
 * order, and the pin held in a slot (the open thread that was beyond them when it opened) last, in
 * a place that never changes. A pin given a slot is left out of the first `count`, so mounting more
 * pins never moves it in the page, which would drop the keyboard from its reply box.
 */
export function mountedPins(
  threads: readonly CommentThread[],
  count: number,
  slot: string | null,
): readonly CommentThread[] {
  const held = slot === null ? undefined : threads.find((thread) => thread.id === slot);
  if (held === undefined) return count >= threads.length ? threads : threads.slice(0, count);
  const rest = threads.slice(0, count).filter((thread) => thread !== held);
  return [...rest, held];
}

/**
 * The pins to mount now of the `threads` drawn: the first few at once, then more each frame until
 * every pin is mounted, so the load of thousands of comments is many small tasks and not one long
 * one. `scope` is whatever the pins belong to (the board's comments): a new one starts again from
 * the first few, so a board switched to is not drawn at the count the last one reached. The open
 * thread is always among them, and when it was beyond the pins mounted as it opened it keeps a slot
 * of its own until it closes, so the pins mounted around it never move it.
 */
export function usePinsMounted(
  threads: readonly CommentThread[],
  open: string | null,
  scope: object,
): readonly CommentThread[] {
  const [state, setState] = useState({ scope, mounted: FIRST_PINS });
  const mounted = state.scope === scope ? state.mounted : FIRST_PINS;
  const count = Math.min(threads.length, Math.max(mounted, FIRST_PINS));
  // The open thread's slot: decided once, as the thread opens, and kept while it stays open. A
  // later reset that lowers `count` below its place must not give it a slot, which would move its
  // pin to the end of the page and drop the keyboard from its reply box.
  const slot = useRef<string | null>(null);
  const decided = useRef<string | null>(null);
  if (open !== decided.current) {
    decided.current = open;
    slot.current = null;
    if (open !== null && threads.findIndex((thread) => thread.id === open) >= count) {
      slot.current = open;
    }
  }
  useEffect(() => {
    // Comments hidden or filtered away start the next draw from the first few again, not from all.
    if (state.scope !== scope || threads.length < mounted) {
      const next = Math.max(Math.min(threads.length, mounted), FIRST_PINS);
      // A board of the first few pins or fewer is at its count already: no state to set.
      if (state.scope !== scope || next !== state.mounted) setState({ scope, mounted: next });
      if (state.scope !== scope || next !== state.mounted) return undefined;
    }
    if (count >= threads.length) return undefined;
    const frame = requestAnimationFrame(() =>
      setState({ scope, mounted: pinsMounted(count, threads.length) })
    );
    return () => cancelAnimationFrame(frame);
  }, [scope, state.scope, state.mounted, count, mounted, threads.length]);
  return mountedPins(threads, count, slot.current);
}
