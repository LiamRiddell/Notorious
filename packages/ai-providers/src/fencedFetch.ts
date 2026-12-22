/**
 * @module
 * The `fetch` the model worker hands the SDK (ADR-0530 decision 2, ADR-0213). It is bound to the
 * one host and port of the person's model entry: a request to any other host, port or scheme, a
 * request that carries a sign-in, and any redirect are refused before they leave, as the
 * runtime's own permission would refuse them after. It also holds what a provider package must
 * not decide for itself: the reply's size limit, the time to the first byte (a local model can
 * take minutes to load), the quiet allowed between chunks, and the honest names for what went
 * wrong (nothing listening, a page instead of a stream).
 *
 * ```mermaid
 * flowchart LR
 *   SDK[Provider package] --> Check{Same scheme, host, port?}
 *   Check -->|no| Refused[ModelFencedError, nothing sent]
 *   Check -->|yes| Send[fetch with redirect manual]
 *   Send -->|3xx| Refused
 *   Send -->|connection refused| Unreachable[ModelUnreachableError]
 *   Send -->|html| NotProtocol[ModelNotProtocolError]
 *   Send -->|body| Guard[Count bytes, watch the quiet]
 *   Guard -->|too long| TooLarge[ModelTooLargeError]
 *   Guard -->|silent| Stalled[ModelStalledError]
 * ```
 */
import { isNotoriousError } from "@notorious/validation/errors";
import type { CheckedAddress } from "./addressRule.ts";
import {
  ModelCanceledError,
  ModelFencedError,
  ModelNotProtocolError,
  ModelStalledError,
  ModelTooLargeError,
  ModelUnreachableError,
} from "./modelErrors.ts";

/**
 * The most bytes one reply may hold before it is cut: 8 MiB.
 */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * The limits of a hosted model: 90 seconds to the first byte, 60 seconds of quiet after.
 */
export const HOSTED_LIMITS = { firstByteMilliseconds: 90_000, quietMilliseconds: 60_000 } as const;

/**
 * The limits of a model on this computer or network, which may load for minutes before its first
 * token: five minutes to the first byte, 60 seconds of quiet after.
 */
export const LOCAL_LIMITS = { firstByteMilliseconds: 300_000, quietMilliseconds: 60_000 } as const;

/**
 * What the fenced `fetch` is built from.
 */
export interface FenceOptions {
  readonly address: CheckedAddress;
  /**
   * The platform's `fetch`; the tests pass a recording one.
   */
  readonly fetcher?: typeof fetch;
  readonly maxResponseBytes?: number;
  readonly firstByteMilliseconds?: number;
  readonly quietMilliseconds?: number;
}

/**
 * Throws unless `url` is the fence's own scheme, host and port with no sign-in.
 */
export function assertInsideFence(url: URL, address: CheckedAddress): void {
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  const same = url.protocol === (address.secure ? "https:" : "http:") &&
    url.hostname === address.host && port === address.port;
  if (!same) throw new ModelFencedError("the call is to a host or port outside the fence");
  if (url.username !== "" || url.password !== "") {
    throw new ModelFencedError("the call carries a sign-in in its address");
  }
}

/**
 * The address a `fetch` was given, whatever shape it came in.
 */
function urlOf(input: Request | URL | string): URL {
  const text = input instanceof Request ? input.url : String(input);
  const url = URL.parse(text);
  if (url === null) throw new ModelFencedError("the call is not to a web address");
  return url;
}

/**
 * The timers of one call: the first byte's, then the quiet's. Each, when it fires, aborts the
 * call with its own typed error, which the body or the `fetch` then throws.
 */
class CallTimers {
  readonly controller = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #quiet: number;
  readonly #releases: Array<() => void> = [];

  constructor(firstByte: number, quiet: number) {
    this.#quiet = quiet;
    this.#arm(firstByte, true);
  }

  /**
   * Called on each chunk: the quiet timer starts over.
   */
  touch(): void {
    this.#arm(this.#quiet, false);
  }

  /**
   * Stops the timer for good.
   */
  stop(): void {
    clearTimeout(this.#timer);
    for (const release of this.#releases.splice(0)) release();
  }

  /**
   * Registers something to let go of when the call is over, such as a listener on the caller's signal.
   */
  onStop(release: () => void): void {
    this.#releases.push(release);
  }

  #arm(milliseconds: number, firstToken: boolean): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(
      () => this.controller.abort(new ModelStalledError(milliseconds, firstToken)),
      milliseconds,
    );
  }
}

/**
 * A transformer that also hears the reader cancel. The runtime supports `cancel`; the bundled
 * TypeScript library does not list it yet, so it is added here and the object is passed by name.
 */
interface CancelableTransformer extends Transformer<Uint8Array, Uint8Array> {
  /**
   * Called when the reader cancels the stream.
   */
  cancel?(reason: unknown): void;
}

/**
 * Passes the body through, counting bytes and starting the quiet timer on each chunk. A body that
 * runs past the limit is cut, the call aborted and the error thrown to whoever reads it.
 */
function guardedBody(body: ReadableStream<Uint8Array>, timers: CallTimers, limit: number) {
  let total = 0;
  const guard: CancelableTransformer = {
    transform(chunk, controller) {
      total += chunk.byteLength;
      timers.touch();
      if (total > limit) {
        const error = new ModelTooLargeError(limit);
        timers.stop();
        timers.controller.abort(error);
        controller.error(error);
        return;
      }
      controller.enqueue(chunk);
    },
    flush() {
      timers.stop();
    },
    cancel() {
      timers.stop();
    },
  };
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(guard));
}

/**
 * Joins the caller's stop signal to the call's own, so Stop ends the request.
 */
function followCaller(caller: AbortSignal | null | undefined, timers: CallTimers): void {
  if (caller === null || caller === undefined) return;
  const stop = () => timers.controller.abort(new ModelCanceledError());
  if (caller.aborted) {
    stop();
    return;
  }
  caller.addEventListener("abort", stop, { once: true });
  timers.onStop(() => caller.removeEventListener("abort", stop));
}

/**
 * Turns what a failed `fetch` threw into the typed error it stands for.
 */
function failureOf(error: unknown, timers: CallTimers): unknown {
  if (isNotoriousError(error)) return error;
  const reason = timers.controller.signal.reason;
  if (timers.controller.signal.aborted && reason instanceof Error) return reason;
  if (error instanceof Error && error.name === "NotCapable") {
    return new ModelFencedError("the runtime's permission refused the call");
  }
  return new ModelUnreachableError("the model server could not be reached", error);
}

/**
 * The `fetch` bound to one host and port, with the reply's limits and honest errors.
 */
export function createFencedFetch(options: FenceOptions): typeof fetch {
  const { address, fetcher = fetch } = options;
  const limit = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const defaults = address.private ? LOCAL_LIMITS : HOSTED_LIMITS;
  const first = options.firstByteMilliseconds ?? defaults.firstByteMilliseconds;
  const quiet = options.quietMilliseconds ?? defaults.quietMilliseconds;
  return async (input, settings) => {
    const url = urlOf(input);
    assertInsideFence(url, address);
    const timers = new CallTimers(first, quiet);
    followCaller(settings?.signal ?? (input instanceof Request ? input.signal : null), timers);
    try {
      const response = await fetcher(input, {
        ...settings,
        redirect: "manual",
        signal: timers.controller.signal,
      });
      return await checkedResponse(response, timers, limit);
    } catch (error) {
      timers.stop();
      throw failureOf(error, timers);
    }
  };
}

/**
 * Refuses a redirect and a page, and wraps the body in the guard.
 */
async function checkedResponse(
  response: Response,
  timers: CallTimers,
  limit: number,
): Promise<Response> {
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new ModelFencedError("the server answered with a redirect, which is never followed");
  }
  const type = response.headers.get("content-type") ?? "";
  if (response.ok && /text\/html|application\/xhtml/i.test(type)) {
    await response.body?.cancel();
    throw new ModelNotProtocolError("the server answered with a page, not the protocol");
  }
  if (response.body === null) {
    timers.stop();
    return response;
  }
  return new Response(guardedBody(response.body, timers, limit), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
