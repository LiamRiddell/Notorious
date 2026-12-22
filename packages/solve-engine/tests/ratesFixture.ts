/**
 * @module
 * Exchange rates for the Solve package's tests: one clock, and a set fetched at a chosen age.
 */
import { type ExchangeRates, RATES_FORMAT } from "../module.ts";

/**
 * Noon on 7 October 2026, the clock every test reads.
 */
export const NOW = Date.parse("2026-10-07T12:00:00Z");

/**
 * A set of rates as the core keeps it, for `day`, fetched `ageMs` before NOW.
 */
export function ratesFetched(ageMs = 0, day = "2026-10-06"): ExchangeRates {
  return {
    format: RATES_FORMAT,
    base: "EUR",
    day,
    fetchedAt: NOW - ageMs,
    rates: { USD: 1.1, GBP: 0.85, JPY: 160 },
  };
}
