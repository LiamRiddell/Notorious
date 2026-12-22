/**
 * @module
 * One request to a remote storage backend and its whole answer (#1447, ADR-0333), shared by the
 * S3-compatible and WebDAV adapters. It is the one place they call `fetch`, and it holds them to
 * what a fenced backend may do:
 *
 * - A redirect is never followed. The answer is refused, so a request and its credentials never
 *   reach a host the person did not add.
 * - The server has `timeoutMs` to answer, plus time for an upload's bytes at a slow line's pace,
 *   and a body that stalls for `timeoutMs` between two parts is given up on, so a slow or silent
 *   server never holds a sync pass forever.
 * - A body past `maxBodyBytes` is refused before it is read into memory, by its declared length
 *   where it gives one and by counting otherwise, and one that ends before its declared length
 *   (a dropped connection) is refused as broken off.
 *
 * Every failure leaves as a `StorageFailedError` in plain words, with what was thrown as its
 * cause, except a body past its limit, which the caller names (`tooLarge`).
 *
 * ```mermaid
 * flowchart LR
 *   Adapter["S3 or WebDAV adapter"] --> Send["sendRemote"]
 *   Send -->|"redirect: manual"| Server[("Backend")]
 *   Server -->|"3xx"| Refused["StorageFailedError<br/>never followed"]
 *   Server -->|"answer"| Body["read in parts<br/>counted, timed"]
 *   Body --> Answer["status, headers, bytes"]
 * ```
 */
import { ignoreExpected, type NotoriousError, TimeoutError } from "@notorious/validation/errors";
import { StorageFailedError } from "../storageErrors.ts";

/**
 * How a request reaches the network: `fetch`, or a fenced stand-in the sync worker hands over.
 */
export type Fetcher = (url: URL, options: RequestInit) => Promise<Response>;

/**
 * One request: its method, address, headers and, for an upload, its bytes.
 */
export interface RemoteRequest {
  readonly method: string;
  readonly url: URL;
  readonly headers: Headers;
  readonly body?: Uint8Array<ArrayBuffer>;
}

/**
 * A whole answer: its status, its headers and every byte of its body.
 */
export interface RemoteAnswer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array<ArrayBuffer>;
}

/**
 * The limits one request is held to.
 */
export interface RemoteLimits {
  /**
   * How long the server has to answer, and the longest a body may stall between two parts.
   */
  readonly timeoutMs: number;
  /**
   * The largest body read.
   */
  readonly maxBodyBytes: number;
  /**
   * The error for a body past `maxBodyBytes`, given its size as declared or as counted so far.
   */
  readonly tooLarge: (bytes: number) => NotoriousError;
}

/**
 * The largest body of an answer that is not a success (an S3 error, a WebDAV refusal) read, so a
 * server cannot hand over a file's worth of bytes as an error.
 */
export const MAX_ERROR_BODY_BYTES = 64 * 1024;

/**
 * How long a server has to answer unless an adapter is opened with another time, in milliseconds.
 */
export const REMOTE_TIMEOUT_MS = 30_000;

/**
 * The slowest pace an upload is given time for, in bytes a millisecond (16 KB a second), so a
 * blob of 1 GiB may take most of a day on a poor line but a stuck one still ends.
 */
export const SLOWEST_UPLOAD_BYTES_PER_MS = 16;

/**
 * A timer that aborts a request once its time is up, and can be wound again as bytes arrive.
 */
class Deadline {
  readonly #controller = new AbortController();
  readonly #timeoutMs: number;
  #timer: ReturnType<typeof setTimeout>;

  constructor(firstMs: number, timeoutMs: number) {
    this.#timeoutMs = timeoutMs;
    this.#timer = this.#start(firstMs);
  }

  /**
   * The signal the request and its body are aborted through.
   */
  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  /**
   * Gives the request `timeoutMs` again from now: a body still arriving is not stalled.
   */
  windAgain(): void {
    clearTimeout(this.#timer);
    this.#timer = this.#start(this.#timeoutMs);
  }

  /**
   * Stops the timer, once the answer is whole or the request has failed.
   */
  stop(): void {
    clearTimeout(this.#timer);
  }

  #start(ms: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      this.#controller.abort(
        new TimeoutError({ message: `the storage server did not answer within ${ms} ms` }),
      );
    }, ms);
  }
}

/**
 * Cancels a body that will not be read. A body already broken refuses to be canceled with the
 * failure that broke it, which is the answer here.
 */
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch (error) {
    ignoreExpected(error, TypeError, DOMException, TimeoutError);
  }
}

/**
 * The failure a request ended in, in plain words: its deadline passed, or the server could not
 * be reached or broke off. Anything else is a fault and goes on.
 */
function failureOf(error: unknown, deadline: Deadline, what: string): StorageFailedError {
  // An abort rejects with the deadline's own reason, or with an AbortError naming none.
  const reason: unknown = deadline.signal.aborted ? deadline.signal.reason : error;
  if (reason instanceof TimeoutError) {
    return new StorageFailedError("failed", reason.message, { cause: reason });
  }
  ignoreExpected(error, TypeError, DOMException);
  return new StorageFailedError("failed", `the storage server ${what}`, { cause: error });
}

/**
 * The body's length as the server declared it, or null when it did not. A compressed answer
 * declares the length of its compressed bytes, while `fetch` hands over the bytes decompressed,
 * so its declared length says nothing about the body read and is not taken.
 */
function declaredLength(headers: Headers): number | null {
  const encoding = headers.get("content-encoding")?.trim().toLowerCase() ?? "";
  if (encoding !== "" && encoding !== "identity") return null;
  const header = headers.get("content-length");
  if (header === null || !/^\d{1,16}$/.test(header)) return null;
  return Number(header);
}

/**
 * Joins the parts read into one run of bytes.
 */
function joined(parts: readonly Uint8Array[], total: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

/**
 * Reads a body in parts, refusing it past its limit and winding the deadline as parts arrive.
 */
async function readBody(
  response: Response,
  limits: RemoteLimits,
  deadline: Deadline,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = declaredLength(response.headers);
  const limit = response.ok ? limits.maxBodyBytes : MAX_ERROR_BODY_BYTES;
  const tooLarge = (bytes: number) =>
    response.ok ? limits.tooLarge(bytes) : new StorageFailedError(
      "failed",
      `the storage server answered ${response.status} with ${bytes} bytes, past ${limit} for a refusal`,
    );
  if (declared !== null && declared > limit) {
    await discardBody(response);
    throw tooLarge(declared);
  }
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try {
      next = await reader.read();
    } catch (error) {
      throw failureOf(error, deadline, "broke off partway through its answer");
    }
    const { done, value } = next;
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw tooLarge(total);
    }
    parts.push(value);
    deadline.windAgain();
  }
  // A connection dropped partway can end the body quietly; its declared length tells.
  if (declared !== null && total !== declared) {
    throw new StorageFailedError(
      "failed",
      `the storage server's answer broke off after ${total} of ${declared} bytes`,
    );
  }
  return joined(parts, total);
}

/**
 * Sends one request and reads its whole answer, never following a redirect. See the module.
 */
export async function sendRemote(
  fetcher: Fetcher,
  request: RemoteRequest,
  limits: RemoteLimits,
): Promise<RemoteAnswer> {
  const upload = request.body?.byteLength ?? 0;
  const deadline = new Deadline(
    limits.timeoutMs + Math.ceil(upload / SLOWEST_UPLOAD_BYTES_PER_MS),
    limits.timeoutMs,
  );
  try {
    let response: Response;
    try {
      response = await fetcher(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body ?? null,
        // A redirect would carry the request, and what signs it, to a host never added.
        redirect: "manual",
        signal: deadline.signal,
      });
    } catch (error) {
      throw failureOf(error, deadline, "could not be reached");
    }
    if ((response.status >= 300 && response.status < 400) || response.type === "opaqueredirect") {
      await discardBody(response);
      throw new StorageFailedError(
        "failed",
        `the storage server answered ${request.method} with a redirect (${response.status}), ` +
          "which Notorious never follows",
      );
    }
    if (request.method === "HEAD") {
      await discardBody(response);
      return { status: response.status, headers: response.headers, body: new Uint8Array() };
    }
    const body = await readBody(response, limits, deadline);
    return { status: response.status, headers: response.headers, body };
  } finally {
    deadline.stop();
  }
}
