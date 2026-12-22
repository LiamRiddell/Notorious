/**
 * @module
 * The words refusals are written with.
 */

/**
 * A count with its noun, singular for exactly one: `1 item`, `2 items`, `0 items`.
 */
export function countOf(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}
