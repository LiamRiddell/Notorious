/**
 * @module
 * A Solve worker's exchange rates (ADR-0073): the set the core last sent, put where Solve
 * Engine's own conversion reads it. The engine keeps one table of rates for the whole thread
 * and serves a table only for fifteen minutes after it was put there, so the book puts the
 * rates there again well inside that window, before a note is worked out.
 */
import { currencyExchangeService } from "solve-engine/uom";
import { NO_RATES, RATES_PROVIDER, type RatesState } from "./exchangeRates.ts";

/**
 * How often the rates are put back into the engine's table: well inside its fifteen minutes.
 */
export const PRIME_EVERY_MS = 5 * 60 * 1000;

/**
 * The exchange rates of one Solve worker.
 */
export class RateBook {
  #state: RatesState = NO_RATES;
  #primedAt = Number.NEGATIVE_INFINITY;

  /**
   * The rates the core last sent, and whether exchange rates are turned on.
   */
  get state(): RatesState {
    return this.#state;
  }

  /**
   * Takes the set the core sent; the next note is worked out with it.
   */
  set(state: RatesState): void {
    this.#state = state;
    this.#primedAt = Number.NEGATIVE_INFINITY;
  }

  /**
   * Puts the rates where the engine reads them, when they changed or the engine's window is
   * closing; with no rates, empties the engine's table, so nothing converts through an old set.
   */
  prime(now: number = Date.now()): void {
    if (now - this.#primedAt < PRIME_EVERY_MS && now >= this.#primedAt) return;
    this.#primedAt = now;
    // The engine reaches no network here, so its table holds nothing but what the book put.
    currencyExchangeService.clearRates();
    const rates = this.#state.rates;
    if (rates === null) return;
    currencyExchangeService.primeRates(rates.base, { ...rates.rates }, {
      provider: RATES_PROVIDER,
      publishedAt: Date.parse(`${rates.day}T00:00:00Z`),
    });
  }
}
