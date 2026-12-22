/**
 * @module
 * What the core needs to fetch exchange rates (ADR-0073), and the source that has none. The
 * fetch reaches the network, which the core worker may not: the shell host starts a rates
 * worker fenced to the one rates host for each fetch (apps/desktop/ratesThread.ts), and the
 * core reaches it through the host (coreService.ts). A core with no host to ask uses
 * NO_EXCHANGE_RATES_SOURCE.
 */
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * How long the core waits for one fetch of the rates.
 */
export const RATES_TIMEOUT_MS = 30_000;

/**
 * Where the core's exchange rates come from: whether they can be fetched here, and one fetch
 * of the latest rates, answered as the rates worker sent them for the core to read.
 */
export interface ExchangeRatesSource {
  readonly available: boolean;
  /**
   * The latest rates, unread; rejects with why when they could not be fetched.
   */
  latest(timeoutMs?: number): Promise<unknown>;
}

/**
 * The source of a core with no host to fetch for it: never available, and every fetch refused
 * by name.
 */
export const NO_EXCHANGE_RATES_SOURCE: ExchangeRatesSource = {
  available: false,
  latest: () =>
    Promise.reject(new NotSupportedError({ message: "exchange rates can't be fetched here" })),
};
