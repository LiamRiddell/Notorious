/**
 * @module
 * Who may talk to the feedback server (ADR-0562): a request must come from a loopback origin, name
 * a loopback host, and carry the session's token. Anything else is refused before a body is read.
 * The checks are plain functions so each is tested alone.
 */
import { join } from "@std/path";
import { check, checkJson, fieldsOf, text } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { FEEDBACK_MARKER } from "./marker.ts";
import { type FeedbackSession, sessionSchema } from "./schema.ts";

/**
 * The name of the file in the store that records where the server listens.
 */
export const SESSION_FILE = "session.json";

/**
 * The header a page sends its token in.
 */
export const TOKEN_HEADER = "x-feedback-token";

/**
 * The server's answer to a health check.
 */
const sessionHealth = fieldsOf({ marker: text({ max: 100 }) });

/**
 * An origin the overlay may be served from: plain http on a loopback name and a port.
 */
const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]{2,5}$/;

/**
 * A host header naming the server: a loopback name and its port.
 */
function loopbackHost(host: string | null, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

/**
 * Makes a token: 32 random bytes as 64 lowercase hex digits.
 */
export function makeToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

/**
 * True when two strings are equal, taking the same time whatever they hold when they are as long.
 */
export function sameToken(expected: string, given: string | null): boolean {
  if (given === null || given.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ given.charCodeAt(index);
  }
  return difference === 0;
}

/**
 * Why a request is refused, or null when it may go on.
 */
export type Refusal = "host" | "origin" | "token" | null;

/**
 * Judges a request: its `Host` must be this server on a loopback name, its `Origin` must be a
 * loopback origin (a request with none is refused, since a page always sends one), and its token
 * must be the session's.
 */
export function judgeRequest(
  request: Request,
  session: Pick<FeedbackSession, "port" | "token">,
  token: string | null,
): Refusal {
  if (!loopbackHost(request.headers.get("host"), session.port)) return "host";
  const origin = request.headers.get("origin");
  if (origin === null || !LOOPBACK_ORIGIN.test(origin)) return "origin";
  return sameToken(session.token, token) ? null : "token";
}

/**
 * The origin to answer a page with, or null when the request names none that is allowed.
 */
export function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get("origin");
  return origin !== null && LOOPBACK_ORIGIN.test(origin) ? origin : null;
}

/**
 * Reads the session file of a store, or null when there is none or it does not read.
 */
export async function readSession(root: string): Promise<FeedbackSession | null> {
  try {
    const read = checkJson(
      sessionSchema,
      await Deno.readTextFile(join(root, SESSION_FILE)),
      SESSION_FILE,
    );
    return read.ok ? read.value : null;
  } catch (error) {
    return loggedFallback(error, null, "process", Deno.errors.NotFound);
  }
}

/**
 * Whether a server answers on the session's port with the tool's marker.
 */
export async function serverIsUp(session: FeedbackSession): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${session.port}/health`, {
      signal: AbortSignal.timeout(1_000),
    });
    const body = check(sessionHealth, await response.json());
    return body.ok && body.value.marker === FEEDBACK_MARKER;
  } catch (error) {
    // A server that is not there refuses the connection, times out or answers with other text.
    return loggedFallback(error, false, "process", TypeError, DOMException, SyntaxError);
  }
}
