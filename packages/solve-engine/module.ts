/**
 * @module
 * @notorious/solve-engine: Solve Engine in our own pool of workers, working out every note.
 * See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/solve-engine";

/**
 * The module the core starts for a `solve` thread.
 */
export const SOLVE_WORKER_URL: URL = new URL("./src/worker.ts", import.meta.url);

/**
 * The module the shell host starts to fetch exchange rates, fenced to the rates host alone
 * (ADR-0073).
 */
export const RATES_WORKER_URL: URL = new URL("./src/ratesWorker.ts", import.meta.url);

export { poolSize, type SolveChannel, SolvePool, workerFor } from "./src/pool.ts";
export {
  type QueuedNote,
  SOLVE_PRIORITIES,
  type SolvePriority,
  SolveQueue,
} from "./src/solveQueue.ts";
export type { NoteLine, NoteWorkedOut } from "./src/evaluate.ts";
export {
  DAY_MS,
  EXCHANGE_RATES,
  type ExchangeRates,
  MAX_RATES,
  MAX_RATES_BYTES,
  NO_RATES,
  RATES_FORMAT,
  RATES_HOST,
  RATES_PROVIDER,
  RATES_URL,
  ratesAreOld,
  ratesDayLabel,
  ratesFromFrankfurter,
  type RatesState,
  readExchangeRates,
} from "./src/exchangeRates.ts";
export {
  fetchLatestRates,
  handleRatesMessage,
  RATES_FETCH_TIMEOUT_MS,
  type RatesFetch,
  type RatesReply,
} from "./src/ratesFetch.ts";
