/**
 * @module
 * The exchange rates the core keeps for Solve (ADR-0073, #408). Solve's workers have no
 * network, so the core keeps one dated set of rates in a file in the app data folder, hands it
 * to every worker, and fetches a newer set only while the person has exchange rates turned on.
 * With them off nothing is fetched, ever; rates fetched earlier keep converting, and a note
 * says which day they are from once they are more than a day old.
 *
 * ```mermaid
 * flowchart LR
 *   FILE[("exchangeRates.json<br/>app data folder")] -->|read at start, checked| KEEPER[Rates keeper, core]
 *   KEEPER -->|"only when turned on"| HOST[Shell host]
 *   HOST --> WORKER["Rates worker<br/>one host, nothing else"]
 *   WORKER -->|latest rates| KEEPER
 *   KEEPER -->|written, then| FILE
 *   KEEPER -->|rates| POOL["Solve pool: every worker"]
 * ```
 */
import type { PluginHost } from "@notorious/plugins";
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { checkJson, unknownValue } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";
import {
  MAX_RATES_BYTES,
  NO_RATES,
  type RatesState,
  readExchangeRates,
} from "@notorious/solve-engine";
import type { ExchangeRatesStatusView } from "@notorious/protocol";
import type { ExchangeRatesSource } from "./exchangeRatesPort.ts";

/**
 * The rates file's name in the app data folder.
 */
export const RATES_FILE = "exchangeRates.json";

/**
 * How old the rates may grow before the core fetches newer ones. The reference rates change
 * once a working day, so a few checks a day find each new set.
 */
export const REFRESH_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * How often the core looks at the rates' age while exchange rates are on.
 */
export const LOOK_EVERY_MS = 60 * 60 * 1000;

/**
 * What the keeper needs.
 */
export interface ExchangeRatesOptions {
  /**
   * The rates file, or null to keep the rates in memory only (tools and tests with no app
   * data folder).
   */
  readonly file: string | null;
  readonly source: ExchangeRatesSource;
  /**
   * Called with the rates every time they or the setting change.
   */
  readonly changed: (state: RatesState) => void;
  readonly now?: () => number;
}

/**
 * The rates kept in `file`, or null when there is none, or it is not a set of rates: too
 * large, not JSON, or any part of it not a real rate (a hostile file is refused, not read).
 */
export async function readRatesFile(file: string, now: number): Promise<RatesState["rates"]> {
  let text: string;
  try {
    const information = await Deno.stat(file);
    if (!information.isFile || information.size > MAX_RATES_BYTES) return null;
    text = await Deno.readTextFile(file);
  } catch (error) {
    // No file yet is the ordinary first start; a file that cannot be read is logged as well.
    if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
    return null;
  }
  if (text.length > MAX_RATES_BYTES) return null;
  const read = checkJson(unknownValue(), text);
  return read.ok ? readExchangeRates(read.value, now) : null;
}

/**
 * Writes the rates to `file` whole: to a file beside it first, then moved over it, so a quit
 * or a full disk mid-write leaves the last good set.
 */
async function writeRatesFile(file: string, rates: NonNullable<RatesState["rates"]>) {
  const beside = `${file}.writing`;
  await Deno.writeTextFile(beside, `${JSON.stringify(rates, null, 2)}\n`);
  await Deno.rename(beside, file);
}

/**
 * The core's exchange rates and the setting that lets it fetch them.
 */
export class ExchangeRatesKeeper {
  readonly #options: ExchangeRatesOptions;
  readonly #now: () => number;
  #state: RatesState = NO_RATES;
  #problem: string | null = null;
  #fetching: Promise<boolean> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  private constructor(options: ExchangeRatesOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * The keeper, with the rates read from its file and the setting as kept. With exchange
   * rates on, old or missing rates are fetched at once, and the age looked at every hour.
   */
  static async open(options: ExchangeRatesOptions, allowed: boolean): Promise<ExchangeRatesKeeper> {
    const keeper = new ExchangeRatesKeeper(options);
    const rates = options.file === null ? null : await readRatesFile(options.file, keeper.#now());
    keeper.#state = { rates, allowed };
    options.changed(keeper.#state);
    if (allowed) keeper.#look();
    return keeper;
  }

  /**
   * The rates and the setting, as the Solve workers are given them.
   */
  get state(): RatesState {
    return this.#state;
  }

  /**
   * The rates as Settings shows them: the day they describe, when they were fetched, and why
   * the last fetch failed, if it did.
   */
  get status(): ExchangeRatesStatusView {
    const rates = this.#state.rates;
    return {
      day: rates?.day ?? null,
      checked: rates === null ? null : new Date(rates.fetchedAt).toISOString(),
      problem: this.#problem,
    };
  }

  /**
   * Turns fetching on or off. On, old or missing rates are fetched at once; off, nothing is
   * fetched again, and the rates already kept still convert.
   */
  allow(allowed: boolean): void {
    if (this.#closed || allowed === this.#state.allowed) return;
    this.#state = { ...this.#state, allowed };
    this.#options.changed(this.#state);
    this.#stopLooking();
    if (allowed) this.#look();
  }

  /**
   * Fetches the latest rates when exchange rates are on and the host can fetch, and keeps
   * them. Answers true when newer rates were kept. A fetch already running is shared, and a
   * failed one leaves the rates as they were, with the reason in `status`.
   */
  refresh(): Promise<boolean> {
    if (this.#closed || !this.#state.allowed || !this.#options.source.available) {
      return Promise.resolve(false);
    }
    this.#fetching ??= this.#fetch().finally(() => this.#fetching = null);
    return this.#fetching;
  }

  /**
   * One fetch: the answer read as rates, written to the file, then handed on.
   */
  async #fetch(): Promise<boolean> {
    try {
      const answer = await this.#options.source.latest();
      const rates = readExchangeRates(answer, this.#now());
      if (rates === null) {
        throw new FormatError({ message: "the rates service did not answer the latest rates" });
      }
      // Turned off or closed while the fetch ran: what came back is neither kept nor used.
      if (this.#closed || !this.#state.allowed) return false;
      if (this.#options.file !== null) await writeRatesFile(this.#options.file, rates);
      this.#problem = null;
      this.#state = { ...this.#state, rates };
      this.#options.changed(this.#state);
      return true;
    } catch (error) {
      this.#problem = error instanceof Error ? error.message.slice(0, 500) : "the rates failed";
      return false;
    }
  }

  /**
   * Fetches now if the rates are missing or old, then looks again in an hour, while on.
   */
  #look(): void {
    if (this.#closed || !this.#state.allowed) return;
    const rates = this.#state.rates;
    if (rates === null || this.#now() - rates.fetchedAt > REFRESH_AFTER_MS) void this.refresh();
    this.#timer = setTimeout(() => this.#look(), LOOK_EVERY_MS);
  }

  #stopLooking(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /**
   * Stops looking; a fetch still running is let finish but its rates are not used.
   */
  async close(): Promise<void> {
    this.#closed = true;
    this.#stopLooking();
    await this.#fetching?.catch((error) => loggedFallback(error, false, "core"));
  }
}

/**
 * Whether exchange rates may be fetched: the person's switch is on and Settings, Numbers, the only
 * place to turn it off, is not held back for the MVP (`solve.numbers`, ADR-0421). While it is held
 * nothing reaches the network, and the stored switch takes effect again when the feature's row is
 * deleted.
 */
export function ratesMayFetch(host: PluginHost, switchedOn: boolean): boolean {
  return switchedOn && !host.isFeatureHeld("solve.numbers");
}

/**
 * The state the Solve workers are told: while Settings, Numbers is held back the rates say they
 * are unavailable, so a conversion without rates does not point at a switch that is gone.
 */
export function ratesTold(host: PluginHost, state: RatesState): RatesState {
  return host.isFeatureHeld("solve.numbers") ? { ...state, unavailable: true } : state;
}
