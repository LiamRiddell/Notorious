/**
 * @module
 * The one place dates, times, numbers, units, lists and sort order follow the language
 * (ADR-0272). Everything the person reads goes through `createFormats`; nothing else in the app
 * calls `toLocaleString` or builds a `Intl` formatter. Exports never use it: they write ISO dates
 * and `.` decimals whatever the language is (docs/architecture/vault-format.md), and no package
 * an export lives in may import this one.
 *
 * Every formatter takes any value and answers a stand-in dash for one it cannot write, rather
 * than throwing or printing `Invalid Date` or `NaN`.
 */
import { intlRefused, supported } from "./message.ts";

/**
 * What is written for a value that has no reading: an en dash.
 */
export const NO_VALUE: string = String.fromCodePoint(0x2013);

/**
 * How much of a date or time to write. `monthDay` is the month and the day alone, as "Oct 3", for
 * a date in the current year that is shown beside a relative time.
 */
export type DateStyle = "short" | "medium" | "long" | "full" | "monthDay";

/**
 * What a list of items is joined as.
 */
export type ListKind = "and" | "or";

/**
 * How a unit is written.
 */
export type UnitStyle = "short" | "long" | "narrow";

/**
 * Options for a number.
 */
export interface NumberStyle {
  readonly minimumFractionDigits?: number;
  readonly maximumFractionDigits?: number;
  /**
   * Whether to write the grouping separator (thousands); on by default.
   */
  readonly grouping?: boolean;
}

/**
 * Where a value is written for a time zone, mostly for tests: the system's by default.
 */
export interface FormatOptions {
  readonly timeZone?: string;
}

/**
 * The formatters of one language.
 */
export interface Formats {
  /**
   * The language they follow; English if the code given was not one Intl knows.
   */
  readonly language: string;
  date(value: Date | number, style?: DateStyle): string;
  time(value: Date | number, style?: "short" | "medium"): string;
  /**
   * A date and a time; `clock` is how much of the time to write (hours and minutes by default).
   */
  dateTime(value: Date | number, style?: DateStyle, clock?: "short" | "medium"): string;
  number(value: number, style?: NumberStyle): string;
  percent(fraction: number): string;
  /**
   * Money in an ISO 4217 code such as `GBP`; a code of another shape is written as a plain
   * number after the code.
   */
  currency(value: number, code: string): string;
  /**
   * A value with a unit Intl knows (`kilometer`, `megabyte`, `second`); one it does not is written
   * as the number and the unit's name.
   */
  unit(value: number, unit: string, style?: UnitStyle): string;
  list(items: readonly string[], kind?: ListKind): string;
  /**
   * Compares two texts in the language's order: accents and case ordered as readers expect, and
   * numbers inside text by value (`board 2` before `board 10`).
   */
  compare(left: string, right: string): number;
  /**
   * A copy of `items` in the language's order, by the text `key` gives for each.
   */
  sort<Item>(items: readonly Item[], key: (item: Item) => string): Item[];
}

const CURRENCY_CODE = /^[A-Z]{3}$/;
const UNIT_NAME = /^[a-z]{2,24}(?:-per-[a-z]{2,24})?$/;
const MAX_LIST = 1_000;

function instant(value: Date | number): Date | undefined {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

const DATE_OPTIONS: Readonly<Record<DateStyle, Intl.DateTimeFormatOptions>> = {
  short: { year: "numeric", month: "numeric", day: "numeric" },
  medium: { year: "numeric", month: "short", day: "numeric" },
  long: { year: "numeric", month: "long", day: "numeric" },
  full: { year: "numeric", month: "long", day: "numeric", weekday: "long" },
  monthDay: { month: "short", day: "numeric" },
};

function dateOptions(style: DateStyle, zone: string | undefined): Intl.DateTimeFormatOptions {
  const base = DATE_OPTIONS[style];
  return zone === undefined ? base : { ...base, timeZone: zone };
}

function timeOptions(style: "short" | "medium", zone: string | undefined) {
  const base: Intl.DateTimeFormatOptions = style === "short"
    ? { hour: "numeric", minute: "2-digit" }
    : { hour: "numeric", minute: "2-digit", second: "2-digit" };
  return zone === undefined ? base : { ...base, timeZone: zone };
}

/**
 * Writes with an Intl formatter, or the stand-in when the formatter cannot be made or refuses.
 */
function attempt(write: () => string): string {
  try {
    return write();
  } catch (error) {
    intlRefused(error);
    return NO_VALUE;
  }
}

type Writer = Pick<Formats, "date" | "time" | "dateTime">;

/**
 * The date and time formatters of a language. Each style's Intl formatter is made once, the first
 * time it is asked for, and kept by its style's name: making one costs some 30 microseconds, so a
 * list of 10,000 times written with a new one each (the Activity log, #1446) took a second.
 */
function dateFormats(language: string, zone: string | undefined): Writer {
  // One formatter for each style asked for, made the first time and written with after that.
  const kept = new Map<string, Intl.DateTimeFormat>();
  const write = (
    value: Date | number,
    key: string,
    options: () => Intl.DateTimeFormatOptions,
  ): string =>
    attempt(() => {
      const date = instant(value);
      if (date === undefined) return NO_VALUE;
      const formatter = kept.get(key) ?? new Intl.DateTimeFormat(language, options());
      kept.set(key, formatter);
      return formatter.format(date);
    });
  return {
    date: (value, style = "medium") =>
      write(value, `date ${style}`, () => dateOptions(style, zone)),
    time: (value, style = "short") => write(value, `time ${style}`, () => timeOptions(style, zone)),
    dateTime: (value, style = "medium", clock = "short") =>
      write(
        value,
        `both ${style} ${clock}`,
        () => ({ ...dateOptions(style, zone), ...timeOptions(clock, zone) }),
      ),
  };
}

type NumberWriter = Pick<Formats, "number" | "percent" | "currency" | "unit">;

/**
 * The number, percent, money and unit formatters of a language.
 */
function numberFormats(language: string): NumberWriter {
  const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
  return {
    number: (value, style = {}) =>
      attempt(() =>
        finite(value)
          ? new Intl.NumberFormat(language, {
            minimumFractionDigits: style.minimumFractionDigits,
            maximumFractionDigits: style.maximumFractionDigits,
            useGrouping: style.grouping ?? true,
          }).format(value)
          : NO_VALUE
      ),
    percent: (fraction) =>
      attempt(() =>
        finite(fraction)
          ? new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 })
            .format(fraction)
          : NO_VALUE
      ),
    currency: (value, currencyCode) =>
      attempt(() =>
        finite(value) && CURRENCY_CODE.test(currencyCode)
          ? new Intl.NumberFormat(language, { style: "currency", currency: currencyCode })
            .format(value)
          : NO_VALUE
      ),
    unit: (value, unit, style = "short") => {
      if (!finite(value)) return NO_VALUE;
      const plain = new Intl.NumberFormat(language).format(value);
      if (!UNIT_NAME.test(unit)) return plain;
      const written = attempt(() =>
        new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: style }).format(value)
      );
      // Intl does not know the unit: the number and the unit's own name are the honest reading.
      return written === NO_VALUE ? `${plain} ${unit}` : written;
    },
  };
}

/**
 * The formatters for a language. The date and time formatters keep one Intl object for each style
 * they were asked for, since a long list writes thousands of times; the others make theirs each
 * time, which is cheap enough for what a screen shows. The app keeps one `Formats` per language.
 */
export function createFormats(code: string, options: FormatOptions = {}): Formats {
  const language = supported(code);
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: "variant" });
  const compare = (left: string, right: string) => collator.compare(left, right);
  return {
    language,
    ...dateFormats(language, options.timeZone),
    ...numberFormats(language),
    list: (items, kind = "and") =>
      attempt(() =>
        new Intl.ListFormat(language, {
          style: "long",
          type: kind === "and" ? "conjunction" : "disjunction",
        }).format(items.slice(0, MAX_LIST).filter((item) => typeof item === "string"))
      ),
    compare,
    sort: (items, key) => [...items].sort((left, right) => compare(key(left), key(right))),
  };
}
