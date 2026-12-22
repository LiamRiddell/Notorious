/**
 * @module
 * Number helpers every package shares: holding a value inside a range, and rounding it. Each takes
 * numbers and answers a number, allocates nothing and is called with one shape of argument, so it
 * stays fast on the paths that pan, zoom, draw and type.
 */

/**
 * `value` held from `low` to `high`.
 *
 * A value that is not a number at all (NaN) reads as `low`, so a bad value never leaks past the
 * range; the infinities are held at the end they point to, and negative zero stays negative zero
 * when the range holds it. When `low` is above `high`, `low` wins, so the answer is never under
 * the floor.
 *
 * @param value The number to hold.
 * @param low The smallest number the answer may be.
 * @param high The largest number the answer may be, unless it is under `low`.
 * @returns `value` when it lies in the range, otherwise the end of the range nearest it.
 */
export function clamp(value: number, low: number, high: number): number {
  // NaN passes through Math.min and Math.max as NaN, so it is caught before them.
  if (Number.isNaN(value)) return low;
  return Math.max(low, Math.min(high, value));
}

/**
 * A number rounded to two decimal places, as a length on the board is kept: as exact as a person
 * can see, and the same on every replica.
 *
 * Halves round towards positive infinity, as `Math.round` does, and the rounding is of the float
 * a decimal is stored as (1.005 is a hair under, so it rounds to 1). Negative zero, and a negative
 * number that rounds to zero, stay negative zero. NaN and the infinities come back as they went
 * in, and so does a number too large to scale by 100, which holds no fraction anyway.
 *
 * @param value The number to round.
 * @returns The nearest multiple of 0.01 that a 64-bit float can hold.
 */
export function roundToHundredths(value: number): number {
  const scaled = value * 100;
  // Past about 1.8e306 the scaled value overflows to infinity; such a number is already whole.
  return Number.isFinite(scaled) ? Math.round(scaled) / 100 : value;
}
