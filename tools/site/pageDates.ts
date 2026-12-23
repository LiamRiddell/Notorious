/**
 * @module
 * The dates a page names in its own metadata comments: `published` for a post or a page with a
 * date of its own, and `updated` for the day it last changed in a way a reader would notice. The
 * dates feed the shown date, the structured data, the sitemap's `lastmod` and the blog's feed.
 * Nothing here reads the clock, so a build gives the same files every time.
 */
import { ArgumentError } from "@notorious/validation/errors";

const ISO_DAY = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * The month names the site writes dates with.
 */
export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const WEEKDAY_ABBREVIATIONS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/**
 * The days a page was published and last updated, as `YYYY-MM-DD` text, or `null` for a day the
 * page does not name.
 */
export interface PageDates {
  readonly published: string | null;
  readonly updated: string | null;
}

/**
 * The year, month (1 to 12) and day of a real calendar day written `YYYY-MM-DD`, or `null` for
 * anything else (so `2026-02-30` and `2026-1-5` give `null`).
 */
function splitCalendarDay(value: string): { year: number; month: number; day: number } | null {
  const match = ISO_DAY.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
  return real ? { year, month, day } : null;
}

/**
 * Whether the text is a real calendar day written `YYYY-MM-DD`.
 */
export function isCalendarDay(value: string): boolean {
  return splitCalendarDay(value) !== null;
}

/**
 * A day in words: `2026-12-22` is "December 22, 2026".
 */
export function dateInWords(value: string): string {
  const day = splitCalendarDay(value);
  if (day === null) throw new ArgumentError({ message: "the day is not a calendar day" });
  return `${MONTH_NAMES[day.month - 1]} ${day.day}, ${day.year}`;
}

/**
 * A day as an RSS date (RFC 822) at midnight GMT: `2026-12-22` is "Tue, 22 Dec 2026 00:00:00 GMT".
 */
export function dateAsRssDate(value: string): string {
  const day = splitCalendarDay(value);
  if (day === null) throw new ArgumentError({ message: "the day is not a calendar day" });
  const weekday = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
  const month = (MONTH_NAMES[day.month - 1] ?? "").slice(0, 3);
  return `${WEEKDAY_ABBREVIATIONS[weekday]}, ${
    String(day.day).padStart(2, "0")
  } ${month} ${day.year} 00:00:00 GMT`;
}

/**
 * Reads `published` and `updated` from a page's metadata. A date that is not a real calendar day,
 * an `updated` with no `published`, and an `updated` before `published` are errors, so a typo never
 * ships as a wrong date.
 */
export function readPageDates(
  metadata: ReadonlyMap<string, string>,
  path: string,
): PageDates {
  const read = (key: string): string | null => {
    const value = metadata.get(key);
    if (value === undefined) return null;
    if (!isCalendarDay(value)) {
      throw new ArgumentError({ message: `${path} has "${key}" that is not a YYYY-MM-DD day` });
    }
    return value;
  };
  const published = read("published");
  const updated = read("updated");
  if (updated !== null && published === null) {
    throw new ArgumentError({ message: `${path} has "updated" but no "published"` });
  }
  // Days of the same length sort as text, so a plain comparison orders them.
  if (updated !== null && published !== null && updated < published) {
    throw new ArgumentError({ message: `${path} was updated before it was published` });
  }
  return { published, updated };
}

/**
 * The day a page last changed, for the sitemap: its `updated` day, else its `published` day, else
 * nothing.
 */
export function lastModifiedDay(dates: PageDates): string | null {
  return dates.updated ?? dates.published;
}
