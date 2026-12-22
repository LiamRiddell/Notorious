/**
 * @module
 * Fetching exchange rates for the core (ADR-0073). The core worker reaches no network beyond
 * this computer, so when it asks for the day's rates the shell host starts a rates worker for
 * that one fetch, fenced to the one rates host and nothing else, and hands back what it
 * answers. The core reads the answer as rates before using it, and asks only while the person
 * has exchange rates turned on.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Rates worker
 *   Core->>Host: rates.fetch
 *   Host->>Worker: start, fenced to the rates host
 *   Host->>Worker: rates.fetch
 *   Worker-->>Host: rates.fetched (the rates, or why not)
 *   Host->>Worker: close
 *   Host-->>Core: the rates, or why not
 * ```
 */
import { RATES_HOST, RATES_WORKER_URL } from "@notorious/solve-engine";
import {
  type ExchangeRatesSource,
  RATES_TIMEOUT_MS,
  type RunningThread,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * The rates worker, started for one fetch and never with the others: it may reach the rates
 * host and read nothing but its own code. It belongs to the shell host, the one thread that
 * may grant the network beyond this computer.
 */
export const RATES_THREAD: ThreadSpecification = {
  role: "rates",
  module: RATES_WORKER_URL,
  access: () => ({ read: [], write: [], net: [RATES_HOST] }),
};

/**
 * True when this process may reach the rates host, so it can start a rates worker that does.
 */
export function ratesAvailable(): boolean {
  return Deno.permissions.querySync({ name: "net", host: RATES_HOST }).state === "granted";
}

/**
 * Starts the rates worker; the tests pass their own.
 */
export type RatesStarter = () => Promise<RunningThread>;

/**
 * The exchange rates as the host fetches them: each fetch in its own fenced worker, one at a
 * time, a second request while one runs sharing its answer.
 */
export class RatesFetcher implements ExchangeRatesSource {
  readonly available: boolean;
  readonly #start: RatesStarter;
  #running: Promise<unknown> | null = null;

  constructor(available: boolean = ratesAvailable(), start?: RatesStarter) {
    this.available = available;
    this.#start = start ?? (() => startThread(RATES_THREAD, { vault: "", searchIndex: "" }));
  }

  /**
   * The latest rates as the rates worker answered them, for the core to read; rejects with
   * why when they could not be fetched.
   */
  latest(timeoutMs: number = RATES_TIMEOUT_MS): Promise<unknown> {
    if (!this.available) {
      return Promise.reject(
        new NotSupportedError({ message: "exchange rates can't be fetched here" }),
      );
    }
    this.#running ??= this.#fetch(timeoutMs).finally(() => this.#running = null);
    return this.#running;
  }

  async #fetch(timeoutMs: number): Promise<unknown> {
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start();
      const reply = await thread.channel.call({ type: "rates.fetch" }, [], timeoutMs);
      return reply["rates"];
    } finally {
      thread?.channel.close();
    }
  }
}
