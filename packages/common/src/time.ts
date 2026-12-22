/**
 * @module
 * Time helpers every package shares: a stored time, in milliseconds since 1970, as text. They read
 * no clock; the caller passes the time.
 */

/**
 * A time as ISO 8601 text in UTC (`2026-11-18T09:30:00.000Z`), as a `time` element and an export
 * write it.
 *
 * @param time Milliseconds since the start of 1970, UTC.
 * @returns The text, or undefined for a time that is no date: NaN, an infinity, or one more than
 *   100,000,000 days either side of 1970, past which a date cannot be written.
 */
export function isoTimeOf(time: number): string | undefined {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
