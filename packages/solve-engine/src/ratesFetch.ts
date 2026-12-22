/**
 * @module
 * Fetching the latest exchange rates (ADR-0073), for the rates worker the shell host starts
 * when the core asks: one request to the rates host, its answer read within a size and time
 * limit and checked, and the rates answered, or an error that says what went wrong. Only the
 * rates worker runs this, fenced to the one host; every other thread has no network.
 */
import { errorReply } from "@notorious/protocol";
import { check, literal, number, object, ownField } from "@notorious/validation";
import {
  type ExchangeRates,
  MAX_RATES_BYTES,
  RATES_URL,
  ratesFromFrankfurter,
} from "./exchangeRates.ts";
import {
  FormatError,
  IOError,
  isNotoriousError,
  LimitExceededError,
  TimeoutError,
} from "@notorious/validation/errors";

/**
 * How long one fetch of the rates may take, the answer read in full.
 */
export const RATES_FETCH_TIMEOUT_MS = 15_000;

/**
 * The part of `fetch` the rates worker uses; the tests pass one of their own.
 */
export type RatesFetch = (url: string, options: RequestInit) => Promise<Response>;

/**
 * The text of an answer, read until it ends or passes `limit` bytes; past the limit the rest
 * is let go and the answer refused, so a huge answer is never held in memory.
 */
async function boundedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new LimitExceededError({
        message: "the rates service answered more than a set of rates",
        context: { limit },
      });
    }
    pieces.push(read.value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(whole);
}

/**
 * Fetches the latest rates from the rates host with `fetcher`, stamped with `now`. Throws an
 * error that says why when the service cannot be reached, answers an error status, takes longer
 * than `timeoutMs`, or answers anything but the latest rates.
 */
export async function fetchLatestRates(
  fetcher: RatesFetch = fetch,
  now: () => number = Date.now,
  timeoutMs: number = RATES_FETCH_TIMEOUT_MS,
): Promise<ExchangeRates> {
  const signal = AbortSignal.timeout(timeoutMs);
  let text: string;
  try {
    text = await answerText(fetcher, signal);
  } catch (error) {
    // The time limit ends the request and the reading alike, with an error of its own kind.
    if (signal.aborted) {
      throw new TimeoutError({
        message: "the rates service did not answer in time",
        context: { timeoutMs },
        cause: error,
      });
    }
    // An answer refused is already a NotoriousError; anything else never arrived.
    if (isNotoriousError(error)) throw error;
    throw new IOError({ message: "the rates service could not be reached", cause: error });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new FormatError({
      message: "the rates service's answer could not be read",
      cause: error,
    });
  }
  const rates = ratesFromFrankfurter(body, now());
  if (rates === null) {
    throw new FormatError({ message: "the rates service did not answer the latest rates" });
  }
  return rates;
}

/**
 * The text of the rates service's answer, within the size limit.
 */
async function answerText(fetcher: RatesFetch, signal: AbortSignal): Promise<string> {
  // A redirect could lead anywhere; the rates live at the one address.
  const response = await fetcher(RATES_URL, { signal, redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel();
    throw new IOError({
      message: `the rates service answered ${response.status}`,
      context: { status: response.status },
    });
  }
  try {
    return await boundedText(response, MAX_RATES_BYTES);
  } catch (error) {
    if (isNotoriousError(error) || signal.aborted) throw error;
    throw new FormatError({
      message: "the rates service's answer could not be read",
      cause: error,
    });
  }
}

/**
 * The rates worker's one message: fetch the latest rates.
 */
const RATES_FETCH = object({
  type: literal("rates.fetch"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * What the rates worker answers: the rates, or an error.
 */
export type RatesReply =
  | { readonly type: "rates.fetched"; readonly id: number; readonly rates: ExchangeRates }
  | ReturnType<typeof errorReply>;

/**
 * Offers a message to the rates worker: answers false when it is not one of its own, and
 * otherwise fetches the rates and posts them, or why they could not be fetched.
 */
export function handleRatesMessage(
  data: unknown,
  post: (reply: RatesReply) => void,
  fetcher: RatesFetch = fetch,
): boolean {
  if (ownField(data, "type") !== "rates.fetch") return false;
  const message = check(RATES_FETCH, data, "rates.fetch");
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(null, "invalid_message", `${path}: ${problem}`));
    return true;
  }
  const { id } = message.value;
  fetchLatestRates(fetcher).then(
    (rates) => post({ type: "rates.fetched", id, rates }),
    (error: unknown) => {
      const why = error instanceof Error ? error.message : "the rates could not be fetched";
      post(errorReply(id, "handler_failed", why.slice(0, 500)));
    },
  );
  return true;
}
