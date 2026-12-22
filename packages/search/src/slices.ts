/**
 * @module
 * Work done in short slices (ADR-0156): the search worker reads a large board, or loads its saved
 * entries, a few milliseconds at a time and lets the worker's queue run between, so a query sent
 * meanwhile is answered within a slice rather than after the whole board.
 *
 * The first slice runs at once. Work that fits in it, an edit's few blocks say, finishes before
 * the call returns, with no turn of the queue added to its time; only work that outlasts it goes
 * on in later slices.
 */
import { nextTimerTurn } from "@notorious/common";

/**
 * The longest a slice runs before the worker answers what waits: a query waits at most this long
 * for indexing, well within its 30 ms budget.
 */
export const SLICE_MS = 8;

/**
 * How many items run between looks at the clock, so reading the clock costs nothing that shows.
 */
const ITEMS_PER_LOOK = 16;

/**
 * Runs `each` over `items` in order, in slices of about `sliceMs`, each at least one item long.
 * Answers null when every item ran in the first slice, before it returns; otherwise a promise of
 * the rest, each later slice after the queue has had its turn. An item that throws stops the work
 * there: the first slice's throws, a later slice's rejects the promise.
 */
export function inSlices<Item>(
  items: readonly Item[],
  each: (item: Item) => void,
  sliceMs = SLICE_MS,
  clock: () => number = () => performance.now(),
): Promise<void> | null {
  // Runs items from `from` until the slice's time is up, answering where the next slice starts.
  const slice = (from: number): number => {
    const end = clock() + sliceMs;
    let at = from;
    do {
      const item = items[at];
      if (item !== undefined) each(item);
      at++;
    } while (at < items.length && ((at - from) % ITEMS_PER_LOOK !== 0 || clock() < end));
    return at;
  };
  let at = items.length === 0 ? 0 : slice(0);
  if (at >= items.length) return null;
  return (async () => {
    while (at < items.length) {
      // Lets every message waiting in the worker's queue run before the work goes on.
      await nextTimerTurn();
      at = slice(at);
    }
  })();
}

/**
 * Runs `next` once `work` is done: at once when there is no work left to wait for, so a call that
 * finished in its first slice stays synchronous.
 */
export function afterWork(work: Promise<void> | null, next: () => void): Promise<void> | null {
  if (work === null) {
    next();
    return null;
  }
  return work.then(next);
}
