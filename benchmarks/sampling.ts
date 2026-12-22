/**
 * @module
 * Picking from a benchmark's lists and summing up its samples.
 */
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

/**
 * The value at a percentile of sorted samples, or NaN when there are none.
 */
export function percentile(sorted: readonly number[], percent: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.ceil((percent / 100) * sorted.length) - 1;
  const index = Math.min(sorted.length - 1, Math.max(0, rank));
  return sorted[index] ?? Number.NaN;
}

/**
 * The item at `index` of `list`, which a benchmark always has; one it lacks is refused by
 * `what` it is, rather than run on as undefined.
 */
export function itemAt<Item>(list: readonly Item[], index: number, what: string): Item {
  const item = list[index];
  if (item === undefined) {
    throw new ArgumentOutOfRangeError({ message: `there is no ${what} ${index}` });
  }
  return item;
}

/**
 * A random item of `list`, chosen with `random` (a number from 0 up to 1).
 */
export function pick<Item>(list: readonly Item[], random: () => number, what: string): Item {
  return itemAt(list, Math.floor(random() * list.length), what);
}

/**
 * Rounds to one decimal place.
 */
export function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}
