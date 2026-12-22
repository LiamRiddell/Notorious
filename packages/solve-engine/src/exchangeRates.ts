/**
 * @module
 * The exchange rates Solve converts money with (ADR-0073). A Solve worker has no network
 * access, so the core keeps one dated set of rates in the app data folder and hands it to every
 * worker; this module is that set's shape, how it is read from the file and from the rates
 * service, and how old it is.
 *
 * The rates are the European Central Bank's reference rates, one figure a working day for
 * about thirty currencies against the euro, served without a key by Frankfurter, the service
 * Solve Engine itself uses. Nothing here reaches the network: the rates worker
 * (ratesWorker.ts) does, and only when the person has turned exchange rates on.
 */
import {
  check,
  dictionary,
  fieldsOf,
  type InferReadonly,
  literal,
  number,
  object,
  refine,
  text,
} from "@notorious/validation";

/**
 * The one host the rates worker may reach.
 */
export const RATES_HOST = "api.frankfurter.dev";

/**
 * Where the latest rates come from: every rate against the euro, for the last working day.
 */
export const RATES_URL = `https://${RATES_HOST}/v1/latest?base=EUR`;

/**
 * The name Solve records on every conversion through these rates, so a result can be told
 * apart from any other figure's source.
 */
export const RATES_PROVIDER = "Notorious exchange rates";

/**
 * The rates file's format; a file of any other format is not read.
 */
export const RATES_FORMAT = 1;

/**
 * The most currencies one set of rates holds. The reference rates hold about thirty.
 */
export const MAX_RATES = 400;

/**
 * The largest rates file the core reads, in bytes. A real one is about one kilobyte.
 */
export const MAX_RATES_BYTES = 64 * 1024;

/**
 * One day, in milliseconds: rates checked longer ago than this are said to be old.
 */
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A currency's three-letter code, in capitals, as ISO 4217 writes it.
 */
const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * A day, written `YYYY-MM-DD`.
 */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * True when `day` is a real calendar day: `2026-02-30` matches the pattern but is no day.
 */
function isCalendarDay(day: string): boolean {
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day);
}

/**
 * A day the rates describe.
 */
const DAY = refine(text({ max: 10, pattern: DAY_PATTERN }), isCalendarDay, "must be a real day");

/**
 * How many units of a currency one unit of the base buys: a positive, finite number.
 */
const RATE = number({ min: Number.MIN_VALUE, max: 1e9, refusal: "must be a positive rate" });

/**
 * Every currency's rate against the base, by code.
 */
const RATES = dictionary(RATE, { max: MAX_RATES, names: CURRENCY_CODE });

/**
 * One set of rates as the core keeps it and hands it to the Solve workers: the base currency,
 * the day the rates describe, when the core last fetched them, and every rate against the base.
 */
export const EXCHANGE_RATES = object({
  format: literal(RATES_FORMAT),
  base: text({ max: 3, pattern: CURRENCY_CODE }),
  day: DAY,
  fetchedAt: number({ min: 0, max: 8.64e15, whole: true }),
  rates: RATES,
});

/**
 * One set of rates.
 */
export type ExchangeRates = InferReadonly<typeof EXCHANGE_RATES>;

/**
 * The latest rates as Frankfurter answers them; any other fields are ignored.
 */
const FRANKFURTER_LATEST = fieldsOf({
  amount: literal(1),
  base: text({ max: 3, pattern: CURRENCY_CODE }),
  date: DAY,
  rates: RATES,
});

/**
 * What the Solve workers are told: the rates, or null when there are none yet, and whether
 * the person has turned exchange rates on, which decides what a conversion without rates says.
 * `unavailable` is true while this build holds Settings, Numbers back (`solve.numbers`), so there
 * is no switch to point at and no fetch: a conversion without rates says so plainly.
 */
export interface RatesState {
  readonly rates: ExchangeRates | null;
  readonly allowed: boolean;
  readonly unavailable?: boolean;
}

/**
 * No rates, and exchange rates turned off: how every worker starts.
 */
export const NO_RATES: RatesState = Object.freeze({ rates: null, allowed: false });

/**
 * A set of rates read from anywhere outside this module (the rates file, a worker message),
 * or null when it is not one. A set fetched more than a day in the future of `now` is refused
 * too: its age would never show, so it reads as a file someone made up.
 */
export function readExchangeRates(value: unknown, now: number): ExchangeRates | null {
  const read = check(EXCHANGE_RATES, value);
  if (!read.ok || read.value.fetchedAt > now + DAY_MS) return null;
  if (Date.parse(`${read.value.day}T00:00:00Z`) > now + DAY_MS) return null;
  return read.value;
}

/**
 * The rates in Frankfurter's answer, fetched at `now`, or null when the answer is not the
 * latest rates.
 */
export function ratesFromFrankfurter(body: unknown, now: number): ExchangeRates | null {
  const read = check(FRANKFURTER_LATEST, body);
  if (!read.ok) return null;
  const { base, date, rates } = read.value;
  return readExchangeRates({ format: RATES_FORMAT, base, day: date, fetchedAt: now, rates }, now);
}

/**
 * True when the rates were fetched more than a day before `now`, so an answer through them
 * says which day they are from.
 */
export function ratesAreOld(rates: ExchangeRates, now: number): boolean {
  return now - rates.fetchedAt > DAY_MS;
}

/**
 * The day the rates describe as a person reads it: `Oct 2`, with the year when it is not the
 * year of `now` (`Oct 2, 2025`).
 */
export function ratesDayLabel(rates: ExchangeRates, now: number): string {
  const day = new Date(`${rates.day}T00:00:00Z`);
  const sameYear = day.getUTCFullYear() === new Date(now).getUTCFullYear();
  return day.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
