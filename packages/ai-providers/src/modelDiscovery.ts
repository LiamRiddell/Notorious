/**
 * @module
 * Model discovery (ADR-0530 decision 6, item 4): where a server answers `GET /v1/models`, the
 * model field offers its list; where it does not, the name is free text and Test says whether it
 * worked. The request goes through the same fenced `fetch` as a turn, so it can reach nothing
 * else. A server may list thousands of models, or names that are not names, so the list is read
 * with limits and every entry is checked.
 */
import { ownField } from "@notorious/validation";
import { isNotoriousError } from "@notorious/validation/errors";
import type { CheckedAddress } from "./addressRule.ts";

/**
 * The most model names kept from one list.
 */
export const MAX_DISCOVERED_MODELS = 500;

/**
 * The longest model name kept.
 */
export const MAX_DISCOVERED_NAME = 100;

/**
 * Why there is no list: the server could not be reached or went quiet, offers no list, answered
 * with something that is not a list (or a redirect, a page or too much), or refused the key.
 */
export type DiscoveryReason = "unreachable" | "not-offered" | "not-protocol" | "key-refused";

/**
 * What discovery found: the names, whether the list was cut, or why there is no list.
 */
export type Discovery =
  | { readonly offered: true; readonly models: readonly string[]; readonly truncated: boolean }
  | { readonly offered: false; readonly reason: DiscoveryReason };

/**
 * The most time one discovery takes in all, in milliseconds: a server that answers a byte at a time
 * is stopped here whatever its quiet between bytes (a list is small and answers at once, unlike a
 * model that is loading).
 */
export const DISCOVERY_TOTAL_MILLISECONDS = 30_000;

/**
 * The limits of one discovery call, hosted or local: 15 seconds to the first byte and 10 seconds
 * of quiet after. A model on this computer may need minutes to answer a question; it does not to
 * list what it has.
 */
export const DISCOVERY_LIMITS = {
  firstByteMilliseconds: 15_000,
  quietMilliseconds: 10_000,
} as const;

/**
 * The most bytes of a list read, in bytes: 2 MiB, far more than 500 names need.
 */
export const MAX_DISCOVERY_BYTES = 2 * 1024 * 1024;

/**
 * True for a model name worth showing: plain, visible characters, not too long.
 */
function isModelName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_DISCOVERED_NAME &&
    /^[\x21-\x7e]+$/.test(value);
}

/**
 * True for a name an object would inherit: a model with it as its id is dropped, since it could
 * only be used to reach a prototype.
 */
function isPrototypeName(name: string): boolean {
  return name in Object.prototype || name === "__proto__";
}

/**
 * Reads the names out of a `/models` body, at most `MAX_DISCOVERED_MODELS`, without duplicates.
 */
export function modelNamesOf(
  body: unknown,
  exclude?: RegExp,
): { models: string[]; truncated: boolean } | null {
  const data = ownField(body, "data");
  if (!Array.isArray(data)) return null;
  const names = new Set<string>();
  let truncated = false;
  for (const entry of data) {
    const id = ownField(entry, "id");
    if (!isModelName(id) || isPrototypeName(id)) continue;
    if (exclude?.test(id) === true) continue;
    if (names.size >= MAX_DISCOVERED_MODELS && !names.has(id)) {
      truncated = true;
      break;
    }
    names.add(id);
  }
  return { models: [...names], truncated };
}

/**
 * Asks the server for its model list through the fenced `fetch`. Never throws: a server that has
 * no list, is not there, refuses the key, or answers with something that is not a list is a
 * reason, not a failure. The call has its own deadline on top of the fence's limits.
 */
export async function discoverModels(
  address: CheckedAddress,
  fenced: typeof fetch,
  key: string | null,
  shape: "openai-compatible" | "anthropic" = "openai-compatible",
  signal?: AbortSignal,
  exclude?: RegExp,
): Promise<Discovery> {
  const deadline = AbortSignal.timeout(DISCOVERY_TOTAL_MILLISECONDS);
  const stop = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
  // Ask the server, then read what came back: no list is a reason, not a failure.
  try {
    const response = await fenced(`${address.base}/models`, {
      method: "GET",
      headers: discoveryHeaders(key, shape),
      signal: stop,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { offered: false, reason: reasonOfStatus(response.status) };
    }
    const names = modelNamesOf(await readJson(response), exclude);
    return names === null
      ? { offered: false, reason: "not-protocol" }
      : { offered: true, ...names };
  } catch (error) {
    return reasonOfFailure(error);
  }
}

/**
 * The reason an error status stands for: the key was refused, the server is not working, or it
 * has no list.
 */
function reasonOfStatus(status: number): DiscoveryReason {
  if (status === 401 || status === 403) return "key-refused";
  // 501 is a server that does not do this, which is no list; the other 5xx are a server in trouble.
  if (status === 408 || status === 429 || (status >= 500 && status !== 501)) return "unreachable";
  return "not-offered";
}

/**
 * The reason a failed call stands for, or the failure itself when it is not one it expects: a
 * server that cannot be reached, went quiet or ran past the deadline is unreachable, and any other
 * typed refusal (a redirect, a page, a reply too long) is an answer that is not the protocol.
 */
function reasonOfFailure(error: unknown): Discovery {
  const timedOut = error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError");
  if (
    timedOut || isNotoriousError(error, "model.unreachable") ||
    isNotoriousError(error, "model.stalled") || isNotoriousError(error, "model.canceled")
  ) {
    return { offered: false, reason: "unreachable" };
  }
  if (isNotoriousError(error)) return { offered: false, reason: "not-protocol" };
  throw error;
}

/**
 * The headers of the list request: the key as the shape's own header (a bearer token, or Anthropic's
 * `x-api-key` with its version), and none when there is no key.
 */
function discoveryHeaders(key: string | null, shape: string): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (key === null) return headers;
  if (shape === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    headers["authorization"] = `Bearer ${key}`;
  }
  return headers;
}

/**
 * The response body as JSON, or a `null` for text that is not JSON.
 */
async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
